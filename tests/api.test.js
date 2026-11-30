const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { createDatabase } = require('../src/db');
const { handleApiRequest } = require('../src/routes');

function invokeApi({ db, uploadsDir, method, url, body = null, cookie = '' }) {
  return new Promise((resolve, reject) => {
    const req = new PassThrough();
    req.method = method;
    req.url = url;
    req.headers = {};
    if (cookie) req.headers.cookie = cookie;

    const chunks = [];
    let statusCode = 200;
    let headers = {};

    const res = {
      writeHead(code, hdrs = {}) {
        statusCode = code;
        headers = Object.fromEntries(
          Object.entries(hdrs).map(([k, v]) => [k.toLowerCase(), v])
        );
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        const raw = Buffer.concat(chunks);
        const contentType = headers['content-type'] || '';
        const json = contentType.includes('application/json') ? JSON.parse(raw.toString('utf8')) : null;
        resolve({ status: statusCode, headers, body: raw, json });
      },
    };

    handleApiRequest(req, res, { db, uploadsDir }).catch(reject);

    if (body !== null) {
      req.end(typeof body === 'string' ? body : JSON.stringify(body));
    } else {
      req.end();
    }
  });
}

function extractCookie(headers) {
  const raw = headers['set-cookie'];
  if (!raw) return '';
  return String(raw).split(';')[0];
}

test('CarePulse multi-tenant SaaS API end-to-end & tenant isolation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'carepulse-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const uploadsDir = path.join(tmpDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = createDatabase(dbPath);

  try {
    // 1. Health check
    const health = await invokeApi({ db, uploadsDir, method: 'GET', url: '/api/health' });
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);

    // 2. Unauthenticated access rejected
    const unauth = await invokeApi({ db, uploadsDir, method: 'GET', url: '/api/patients' });
    assert.equal(unauth.status, 401);

    // 3. Register Clinic A
    const regA = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/register',
      body: {
        clinicName: 'Clinic Alpha',
        type: 'Clinic',
        doctorName: 'Dr. Alpha',
        email: 'alpha@clinic.test',
        password: 'password123',
        plan: 'Pro',
      },
    });
    assert.equal(regA.status, 201);
    const cookieA = extractCookie(regA.headers);
    assert.ok(cookieA.startsWith('carepulse_session='));

    // 4. Create patient in Clinic A
    const patRes = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patients',
      cookie: cookieA,
      body: {
        fullName: 'Ramesh Nair',
        age: 45,
        gender: 'Male',
        phone: '+91 90000 11111',
        bloodGroup: 'O+',
        allergies: 'Aspirin',
      },
    });
    assert.equal(patRes.status, 201);
    const patientId = patRes.json.patient.id;

    // 5. Upload a PNG prescription file in Clinic A
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const uploadRes = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/uploads',
      cookie: cookieA,
      body: {
        name: 'rx-scan.png',
        type: 'image/png',
        dataUrl: `data:image/png;base64,${pngBase64}`,
      },
    });
    assert.equal(uploadRes.status, 201);
    const fileId = uploadRes.json.file.id;
    assert.equal(uploadRes.json.file.url, `/api/uploads/${fileId}`);

    // 6. Create consultation with disease, uploaded Rx, tests, and medicines
    const visitRes = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/visits',
      cookie: cookieA,
      body: {
        patientId,
        disease: 'Acute Bronchitis',
        symptoms: 'Dry cough, mild fever',
        vitals: { bp: '122/80', temp: '100.2°F', pulse: '88 bpm', spo2: '97%' },
        notes: 'Steam inhalation twice daily',
        uploadedRxId: fileId,
        tests: [{ name: 'Chest X-Ray', instructions: 'PA view', status: 'Ordered' }],
        medicines: [
          {
            name: 'Azithromycin 500mg',
            dosage: '1 Tablet',
            frequency: '1-0-0 (Morning Only)',
            howToTake: 'Before Food',
            duration: '3 days',
            notes: 'Complete full course',
          },
        ],
      },
    });
    assert.equal(visitRes.status, 201);
    const visit = visitRes.json.visit;
    assert.equal(visit.disease, 'Acute Bronchitis');
    assert.equal(visit.uploadedRx.id, fileId);
    assert.equal(visit.tests.length, 1);
    assert.equal(visit.medicines.length, 1);
    assert.equal(visit.medicines[0].howToTake, 'Before Food');

    // 7. Toggle lab test status
    const testId = visit.tests[0].id;
    const toggleRes = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/visits/${visit.id}/tests/${testId}`,
      cookie: cookieA,
    });
    assert.equal(toggleRes.status, 200);
    assert.equal(toggleRes.json.status, 'Completed');

    // 8. Clinic A can fetch its uploaded prescription binary
    const fileFetchA = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: `/api/uploads/${fileId}`,
      cookie: cookieA,
    });
    assert.equal(fileFetchA.status, 200);
    assert.equal(fileFetchA.headers['content-type'], 'image/png');

    // 9. Register Clinic B and verify strict tenant isolation
    const regB = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/register',
      body: {
        clinicName: 'Clinic Beta',
        type: 'Hospital',
        doctorName: 'Dr. Beta',
        email: 'beta@clinic.test',
        password: 'password123',
      },
    });
    assert.equal(regB.status, 201);
    const cookieB = extractCookie(regB.headers);

    const listPatientsB = await invokeApi({ db, uploadsDir, method: 'GET', url: '/api/patients', cookie: cookieB });
    assert.equal(listPatientsB.status, 200);
    assert.equal(listPatientsB.json.patients.length, 0);

    const listVisitsB = await invokeApi({ db, uploadsDir, method: 'GET', url: '/api/visits', cookie: cookieB });
    assert.equal(listVisitsB.status, 200);
    assert.equal(listVisitsB.json.visits.length, 0);

    // Clinic B MUST NOT access Clinic A's uploaded prescription file
    const fileFetchB = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: `/api/uploads/${fileId}`,
      cookie: cookieB,
    });
    assert.equal(fileFetchB.status, 404);

    // 10. Demo seeded login works
    const demoLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'aarav@citycare.demo', password: 'demo1234' },
    });
    assert.equal(demoLogin.status, 200);
    assert.equal(demoLogin.json.clinic.name, 'CityCare Multispecialty Clinic');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
