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

function extractCookie(headers, name) {
  const raw = headers['set-cookie'];
  if (!raw) return '';
  const list = Array.isArray(raw) ? raw : [raw];
  const match = list.find((item) => String(item).startsWith(`${name}=`));
  return match ? String(match).split(';')[0] : '';
}

test('CarePulse multi-tenant SaaS API & Patient Portal end-to-end', async () => {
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

    // 2. Unauthenticated clinic & patient access rejected
    const unauth = await invokeApi({ db, uploadsDir, method: 'GET', url: '/api/patients' });
    assert.equal(unauth.status, 401);
    const unauthPat = await invokeApi({ db, uploadsDir, method: 'GET', url: '/api/patient/dashboard' });
    assert.equal(unauthPat.status, 401);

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
        specialization: 'Pulmonology',
        email: 'alpha@clinic.test',
        password: 'password123',
        plan: 'Pro',
      },
    });
    assert.equal(regA.status, 201);
    const cookieA = extractCookie(regA.headers, 'carepulse_session');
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
        email: 'ramesh@patient.test',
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

    // 6. Create consultation with disease, uploaded Rx, tests, medicines, and next appointment
    const nextApptIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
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
        nextAppointmentAt: nextApptIso,
        nextAppointmentNotes: 'Review Chest X-Ray report',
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
    assert.equal(visit.nextAppointmentAt, nextApptIso);
    assert.equal(visit.doctor.name, 'Dr. Alpha');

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

    // 8. Register Clinic B and verify strict tenant isolation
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
    const cookieB = extractCookie(regB.headers, 'carepulse_session');

    const listPatientsB = await invokeApi({ db, uploadsDir, method: 'GET', url: '/api/patients', cookie: cookieB });
    assert.equal(listPatientsB.json.patients.length, 0);

    const fileFetchB = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: `/api/uploads/${fileId}`,
      cookie: cookieB,
    });
    assert.equal(fileFetchB.status, 404);

    // 9. Patient signs up with email & password -> automatically links to Clinic A's Ramesh record
    const patReg = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/auth/register',
      body: {
        fullName: 'Ramesh Nair',
        email: 'ramesh@patient.test',
        password: 'patientpass123',
        phone: '+91 90000 11111',
        age: 45,
        gender: 'Male',
      },
    });
    assert.equal(patReg.status, 201);
    const patCookie = extractCookie(patReg.headers, 'carepulse_patient_session');
    assert.ok(patCookie.startsWith('carepulse_patient_session='));

    // 10. Patient dashboard shows doctor met, disease, tests, medicines, uploaded Rx & next appointment
    const patDash = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patient/dashboard',
      cookie: patCookie,
    });
    assert.equal(patDash.status, 200);
    assert.equal(patDash.json.doctorsMet.length, 1);
    assert.equal(patDash.json.doctorsMet[0].name, 'Dr. Alpha');
    assert.equal(patDash.json.doctorsMet[0].specialization, 'Pulmonology');
    assert.equal(patDash.json.visits.length, 1);
    assert.equal(patDash.json.visits[0].disease, 'Acute Bronchitis');
    assert.equal(patDash.json.visits[0].tests[0].status, 'Completed');
    assert.equal(patDash.json.visits[0].medicines[0].howToTake, 'Before Food');
    assert.equal(patDash.json.upcomingAppointments.length, 1);
    assert.equal(patDash.json.upcomingAppointments[0].appointmentAt, nextApptIso);

    // 11. Patient can fetch their own uploaded prescription, but another patient cannot
    const patFileOk = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: `/api/patient/uploads/${fileId}`,
      cookie: patCookie,
    });
    assert.equal(patFileOk.status, 200);
    assert.equal(patFileOk.headers['content-type'], 'image/png');

    const otherPatLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/auth/login',
      body: { email: 'rohan@patient.demo', password: 'demo1234' },
    });
    assert.equal(otherPatLogin.status, 200);
    const rohanCookie = extractCookie(otherPatLogin.headers, 'carepulse_patient_session');

    const patFileForbidden = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: `/api/patient/uploads/${fileId}`,
      cookie: rohanCookie,
    });
    assert.equal(patFileForbidden.status, 404);

    // Demo patient Rohan dashboard has his seeded visit & next appointment
    const rohanDash = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patient/dashboard',
      cookie: rohanCookie,
    });
    assert.equal(rohanDash.status, 200);
    assert.equal(rohanDash.json.visits[0].disease, 'Viral Fever & Throat Irritation');
    assert.ok(rohanDash.json.upcomingAppointments.length >= 1);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Edit Patients (re-link Patient Portal), Reschedule/Edit Visits & Delete with tenant isolation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'carepulse-edit-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const uploadsDir = path.join(tmpDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = createDatabase(dbPath);

  try {
    // Clinic A & Clinic B
    const regA = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/register',
      body: {
        clinicName: 'Edit Test Clinic A',
        doctorName: 'Dr. One',
        email: 'one@clinic.test',
        password: 'password123',
      },
    });
    assert.equal(regA.status, 201);
    const cookieA = extractCookie(regA.headers, 'carepulse_session');

    const regB = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/register',
      body: {
        clinicName: 'Edit Test Clinic B',
        doctorName: 'Dr. Two',
        email: 'two@clinic.test',
        password: 'password123',
      },
    });
    assert.equal(regB.status, 201);
    const cookieB = extractCookie(regB.headers, 'carepulse_session');

    // Patient registers on Patient Portal
    const patReg = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/auth/register',
      body: {
        fullName: 'Meera Nair',
        email: 'meera@patient.test',
        password: 'patientpass123',
        phone: '+91 98123 45678',
      },
    });
    assert.equal(patReg.status, 201);
    const patCookie = extractCookie(patReg.headers, 'carepulse_patient_session');

    // Doctor creates patient with WRONG phone and empty email -> not linked initially
    const createPat = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patients',
      cookie: cookieA,
      body: {
        fullName: 'Meera N.',
        age: 29,
        gender: 'Female',
        phone: '+91 90000 00000',
        email: '',
        bloodGroup: 'A+',
        allergies: 'None known',
      },
    });
    assert.equal(createPat.status, 201);
    assert.equal(createPat.json.patient.patientAccountId, null);
    const patientId = createPat.json.patient.id;

    // Doctor creates a visit for that patient
    const initialAppt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    const createVis = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/visits',
      cookie: cookieA,
      body: {
        patientId,
        disease: 'Seasonal Flu',
        symptoms: 'Fever and cough',
        vitals: { bp: '110/70', temp: '100.8°F', pulse: '90 bpm', spo2: '98%' },
        notes: 'Rest and hydration',
        nextAppointmentAt: initialAppt,
        nextAppointmentNotes: 'Initial follow-up',
        tests: [{ name: 'CBC', instructions: 'Morning', status: 'Ordered' }],
        medicines: [
          {
            name: 'Paracetamol 500mg',
            dosage: '1 Tablet',
            frequency: '1-0-1 (Morning & Night)',
            howToTake: 'After Food',
            duration: '3 days',
            notes: '',
          },
        ],
      },
    });
    assert.equal(createVis.status, 201);
    const visitId = createVis.json.visit.id;

    // Patient dashboard has 0 visits before phone/email is fixed
    const dashBefore = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patient/dashboard',
      cookie: patCookie,
    });
    assert.equal(dashBefore.status, 200);
    assert.equal(dashBefore.json.visits.length, 0);

    // Clinic B cannot PATCH or DELETE Clinic A's patient or visit
    const forbiddenPatPatch = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/patients/${patientId}`,
      cookie: cookieB,
      body: { fullName: 'Hacked' },
    });
    assert.equal(forbiddenPatPatch.status, 404);

    const forbiddenVisPatch = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/visits/${visitId}`,
      cookie: cookieB,
      body: { disease: 'Hacked' },
    });
    assert.equal(forbiddenVisPatch.status, 404);

    // Clinic A fixes patient's phone & email -> links to Meera's Patient Portal
    const patchPat = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/patients/${patientId}`,
      cookie: cookieA,
      body: {
        fullName: 'Meera Nair',
        phone: '+91 98123 45678',
        email: 'meera@patient.test',
        allergies: 'Ibuprofen',
      },
    });
    assert.equal(patchPat.status, 200);
    assert.equal(patchPat.json.patient.fullName, 'Meera Nair');
    assert.equal(patchPat.json.patient.allergies, 'Ibuprofen');
    assert.ok(patchPat.json.patient.patientAccountId);

    // Clinic A reschedules ONLY nextAppointmentAt & notes -> preserves disease, tests & medicines
    const rescheduledAppt = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
    const rescheduleVis = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/visits/${visitId}`,
      cookie: cookieA,
      body: {
        nextAppointmentAt: rescheduledAppt,
        nextAppointmentNotes: 'Rescheduled due to travel',
      },
    });
    assert.equal(rescheduleVis.status, 200);
    assert.equal(rescheduleVis.json.visit.disease, 'Seasonal Flu');
    assert.equal(rescheduleVis.json.visit.nextAppointmentAt, rescheduledAppt);
    assert.equal(rescheduleVis.json.visit.tests.length, 1);
    assert.equal(rescheduleVis.json.visit.medicines.length, 1);

    // Clinic A updates vitals, disease & medicines
    const editVis = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/visits/${visitId}`,
      cookie: cookieA,
      body: {
        disease: 'Viral Upper Respiratory Infection',
        vitals: { bp: '116/76', temp: '99.1°F', pulse: '82 bpm', spo2: '99%' },
        medicines: [
          {
            name: 'Cetirizine 10mg',
            dosage: '1 Tablet',
            frequency: '0-0-1 (Night Only)',
            howToTake: 'At Bedtime',
            duration: '5 days',
            notes: 'Updated Rx',
          },
        ],
      },
    });
    assert.equal(editVis.status, 200);
    assert.equal(editVis.json.visit.disease, 'Viral Upper Respiratory Infection');
    assert.equal(editVis.json.visit.vitals.temp, '99.1°F');
    assert.equal(editVis.json.visit.medicines.length, 1);
    assert.equal(editVis.json.visit.medicines[0].name, 'Cetirizine 10mg');
    assert.equal(editVis.json.visit.tests.length, 1);

    // Patient dashboard now reflects linked record, updated diagnosis/medicines & rescheduled appointment
    const dashAfter = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patient/dashboard',
      cookie: patCookie,
    });
    assert.equal(dashAfter.status, 200);
    assert.equal(dashAfter.json.visits.length, 1);
    assert.equal(dashAfter.json.visits[0].disease, 'Viral Upper Respiratory Infection');
    assert.equal(dashAfter.json.visits[0].medicines[0].name, 'Cetirizine 10mg');
    assert.equal(dashAfter.json.upcomingAppointments[0].appointmentAt, rescheduledAppt);
    assert.equal(dashAfter.json.upcomingAppointments[0].notes, 'Rescheduled due to travel');

    // Delete visit and patient
    const delVis = await invokeApi({
      db,
      uploadsDir,
      method: 'DELETE',
      url: `/api/visits/${visitId}`,
      cookie: cookieA,
    });
    assert.equal(delVis.status, 200);

    const delPat = await invokeApi({
      db,
      uploadsDir,
      method: 'DELETE',
      url: `/api/patients/${patientId}`,
      cookie: cookieA,
    });
    assert.equal(delPat.status, 200);

    const listAfterDel = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patients',
      cookie: cookieA,
    });
    assert.equal(listAfterDel.json.patients.length, 0);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
