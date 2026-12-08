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

test('Medicine adherence persistence (Patient + Doctor) and Allergy conflict detection', async () => {
  const utils = await import('../public/js/utils.js');

  // 1. Allergy analysis tests (none vs direct vs clinical class conflict)
  const noAllergy = utils.analyzePatientAllergies('None known', [{ name: 'Amoxicillin + Clavulanate 625mg' }]);
  assert.equal(noAllergy.hasAllergies, false);
  assert.equal(noAllergy.conflicts.length, 0);

  const penConflict = utils.analyzePatientAllergies('Penicillin, Dust', [
    { name: 'Paracetamol 500mg' },
    { name: 'Amoxicillin + Clavulanate 625mg' },
  ]);
  assert.equal(penConflict.hasAllergies, true);
  assert.equal(penConflict.conflicts.length, 1);
  assert.equal(penConflict.conflicts[0].index, 1);
  assert.equal(penConflict.conflicts[0].matchedAllergy, 'Penicillin');

  // 2. Adherence API end-to-end with SQLite persistence
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'carepulse-adh-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const uploadsDir = path.join(tmpDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = createDatabase(dbPath);

  try {
    const docLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'aarav@citycare.demo', password: 'demo1234' },
    });
    assert.equal(docLogin.status, 200);
    const docCookie = extractCookie(docLogin.headers, 'carepulse_session');

    const patLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/auth/login',
      body: { email: 'rohan@patient.demo', password: 'demo1234' },
    });
    assert.equal(patLogin.status, 200);
    const rohanCookie = extractCookie(patLogin.headers, 'carepulse_patient_session');

    const otherPatLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/auth/login',
      body: { email: 'ananya@patient.demo', password: 'demo1234' },
    });
    assert.equal(otherPatLogin.status, 200);
    const ananyaCookie = extractCookie(otherPatLogin.headers, 'carepulse_patient_session');

    const dash0 = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patient/dashboard',
      cookie: rohanCookie,
    });
    assert.equal(dash0.status, 200);
    const rohanVisit = dash0.json.visits[0];
    const med1 = rohanVisit.medicines[0];
    const scheduleDays = utils.buildMedicineSchedule(rohanVisit);
    const firstDate = scheduleDays[0].dateKey;

    // Validation error for bad date format
    const badReq = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: `/api/patient/visits/${rohanVisit.id}/adherence`,
      cookie: rohanCookie,
      body: { medicineId: med1.id, doseDate: 'invalid-date', doseSlot: 'Morning', taken: true },
    });
    assert.equal(badReq.status, 400);

    // Another patient cannot update Rohan's adherence
    const crossPat = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: `/api/patient/visits/${rohanVisit.id}/adherence`,
      cookie: ananyaCookie,
      body: { medicineId: med1.id, doseDate: firstDate, doseSlot: 'Morning', taken: true },
    });
    assert.equal(crossPat.status, 404);

    // Rohan checks off Morning and Night doses
    const markMorning = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: `/api/patient/visits/${rohanVisit.id}/adherence`,
      cookie: rohanCookie,
      body: { medicineId: med1.id, doseDate: firstDate, doseSlot: 'Morning', taken: true },
    });
    assert.equal(markMorning.status, 200);
    assert.equal(markMorning.json.taken, true);
    assert.equal(markMorning.json.adherence.length, 1);

    const markNight = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: `/api/patient/visits/${rohanVisit.id}/adherence`,
      cookie: rohanCookie,
      body: { medicineId: med1.id, doseDate: firstDate, doseSlot: 'Night', taken: true },
    });
    assert.equal(markNight.status, 200);
    assert.equal(markNight.json.adherence.length, 2);

    // Doctor edits visit notes & keeps existing medicine ID -> adherence is preserved
    const docEdit = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/visits/${rohanVisit.id}`,
      cookie: docCookie,
      body: {
        notes: 'Updated hydration note',
        medicines: rohanVisit.medicines,
      },
    });
    assert.equal(docEdit.status, 200);
    assert.equal(docEdit.json.visit.adherence.length, 2);

    // Doctor GET /api/visits sees Rohan's adherence and computeVisitAdherence computes exact counts
    const docVisits = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/visits',
      cookie: docCookie,
    });
    assert.equal(docVisits.status, 200);
    const updatedRohanVisit = docVisits.json.visits.find((v) => v.id === rohanVisit.id);
    assert.equal(updatedRohanVisit.adherence.length, 2);
    const adhSummary = utils.computeVisitAdherence(updatedRohanVisit);
    assert.equal(adhSummary.takenCount, 2);
    assert.ok(adhSummary.totalCount >= 2);

    // Unchecking Night persists taken = false
    const unmarkNight = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: `/api/patient/visits/${rohanVisit.id}/adherence`,
      cookie: rohanCookie,
      body: { medicineId: med1.id, doseDate: firstDate, doseSlot: 'Night', taken: false },
    });
    assert.equal(unmarkNight.status, 200);
    assert.equal(unmarkNight.json.taken, false);
    assert.equal(unmarkNight.json.adherence.length, 1);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Appointment Booking, Reschedule Requests & Today Queue Check-in', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'carepulse-queue-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const uploadsDir = path.join(tmpDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = createDatabase(dbPath);

  try {
    // 1. Register a brand-new clinic & a brand-new patient account
    const regClinic = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/register',
      body: {
        clinicName: 'Queue Care Clinic',
        doctorName: 'Dr. Kavita',
        specialization: 'General Medicine',
        email: 'kavita@queueclinic.test',
        password: 'password123',
      },
    });
    assert.equal(regClinic.status, 201);
    const clinicCookie = extractCookie(regClinic.headers, 'carepulse_session');
    const clinicId = regClinic.json.clinic.id;

    const regPatient = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/auth/register',
      body: {
        fullName: 'Arjun Kapoor',
        email: 'arjun@patient.test',
        password: 'patientpass123',
        phone: '+91 97777 66666',
        age: 31,
        gender: 'Male',
      },
    });
    assert.equal(regPatient.status, 201);
    const patCookie = extractCookie(regPatient.headers, 'carepulse_patient_session');

    // 2. Patient sees Queue Care Clinic in availableClinics and books an appointment
    const patDash0 = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patient/dashboard',
      cookie: patCookie,
    });
    assert.equal(patDash0.status, 200);
    assert.ok(patDash0.json.availableClinics.some((c) => c.id === clinicId));

    const slotToday = new Date().toISOString();
    const bookRes = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/appointments',
      cookie: patCookie,
      body: {
        clinicId,
        requestedAt: slotToday,
        reason: 'Sore throat and fever',
        requestType: 'Booking',
      },
    });
    assert.equal(bookRes.status, 201);
    assert.equal(bookRes.json.appointment.status, 'Requested');
    const apptId = bookRes.json.appointment.id;

    // Booking automatically registered Arjun in Queue Care Clinic's patients list
    const clinicPatients = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patients',
      cookie: clinicCookie,
    });
    assert.equal(clinicPatients.status, 200);
    assert.equal(clinicPatients.json.patients.length, 1);
    const arjunPatientId = clinicPatients.json.patients[0].id;

    // 3. Doctor/Staff checks Arjun in -> gets Queue Token #1
    const checkInRes = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/appointments/${apptId}`,
      cookie: clinicCookie,
      body: { status: 'Checked In', clinicNotes: 'Desk check-in done' },
    });
    assert.equal(checkInRes.status, 200);
    assert.equal(checkInRes.json.appointment.status, 'Checked In');
    assert.equal(checkInRes.json.appointment.queueNumber, 1);

    // 4. Doctor/Staff creates a Walk-in Check-in -> gets Queue Token #2
    const walkinRes = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/appointments',
      cookie: clinicCookie,
      body: {
        patientId: arjunPatientId,
        requestedAt: slotToday,
        requestType: 'Walk-in',
        status: 'Checked In',
        reason: 'Follow-up BP check',
      },
    });
    assert.equal(walkinRes.status, 201);
    assert.equal(walkinRes.json.appointment.queueNumber, 2);

    // 5. Patient sees Checked In + Queue Token #1 in Patient Portal
    const patDash1 = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patient/dashboard',
      cookie: patCookie,
    });
    assert.equal(patDash1.status, 200);
    const patAppt = patDash1.json.appointments.find((a) => a.id === apptId);
    assert.equal(patAppt.status, 'Checked In');
    assert.equal(patAppt.queueNumber, 1);

    // 6. Doctor creates a visit with a follow-up appointment, patient requests reschedule, doctor confirms -> syncs visit.nextAppointmentAt
    const originalNext = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString();
    const visitRes = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/visits',
      cookie: clinicCookie,
      body: {
        patientId: arjunPatientId,
        disease: 'Pharyngitis',
        nextAppointmentAt: originalNext,
        nextAppointmentNotes: 'Original follow-up',
      },
    });
    assert.equal(visitRes.status, 201);
    const visitId = visitRes.json.visit.id;

    const newPreferred = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000).toISOString();
    const reschedReq = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/appointments',
      cookie: patCookie,
      body: {
        clinicId,
        visitId,
        requestedAt: newPreferred,
        reason: 'Work travel on original date',
        requestType: 'Reschedule',
      },
    });
    assert.equal(reschedReq.status, 201);
    assert.equal(reschedReq.json.appointment.requestType, 'Reschedule');
    const reschedId = reschedReq.json.appointment.id;

    const confirmResched = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/appointments/${reschedId}`,
      cookie: clinicCookie,
      body: { status: 'Confirmed', clinicNotes: 'Approved for new slot' },
    });
    assert.equal(confirmResched.status, 200);
    assert.equal(confirmResched.json.appointment.status, 'Confirmed');

    // Visit's nextAppointmentAt is now updated to newPreferred in Patient Dashboard!
    const patDash2 = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patient/dashboard',
      cookie: patCookie,
    });
    assert.equal(patDash2.status, 200);
    assert.equal(patDash2.json.upcomingAppointments[0].appointmentAt, newPreferred);
    assert.equal(patDash2.json.upcomingAppointments[0].notes, 'Approved for new slot');

    // 7. Patient can cancel a booking request, and another patient cannot cancel Arjun's
    const extraBook = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/appointments',
      cookie: patCookie,
      body: {
        clinicId,
        requestedAt: newPreferred,
        reason: 'Extra check',
        requestType: 'Booking',
      },
    });
    assert.equal(extraBook.status, 201);
    const extraId = extraBook.json.appointment.id;

    const rohanLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/auth/login',
      body: { email: 'rohan@patient.demo', password: 'demo1234' },
    });
    const rohanCookie = extractCookie(rohanLogin.headers, 'carepulse_patient_session');

    const forbiddenCancel = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: `/api/patient/appointments/${extraId}/cancel`,
      cookie: rohanCookie,
    });
    assert.equal(forbiddenCancel.status, 404);

    const cancelOk = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: `/api/patient/appointments/${extraId}/cancel`,
      cookie: patCookie,
    });
    assert.equal(cancelOk.status, 200);
    assert.equal(cancelOk.json.appointment.status, 'Cancelled');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Patient-Uploaded Past Reports: upload, doctor access, tenant isolation, and delete', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'carepulse-reports-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const uploadsDir = path.join(tmpDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = createDatabase(dbPath);

  try {
    const rohanLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/auth/login',
      body: { email: 'rohan@patient.demo', password: 'demo1234' },
    });
    assert.equal(rohanLogin.status, 200);
    const rohanCookie = extractCookie(rohanLogin.headers, 'carepulse_patient_session');

    const ananyaLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/auth/login',
      body: { email: 'ananya@patient.demo', password: 'demo1234' },
    });
    const ananyaCookie = extractCookie(ananyaLogin.headers, 'carepulse_patient_session');

    const aaravLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'aarav@citycare.demo', password: 'demo1234' },
    });
    const aaravCookie = extractCookie(aaravLogin.headers, 'carepulse_session');

    const priyaLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'priya@sunrise.demo', password: 'demo1234' },
    });
    const priyaCookie = extractCookie(priyaLogin.headers, 'carepulse_session');

    // 1. Rohan uploads a past lab report PNG
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const uploadRes = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/reports',
      cookie: rohanCookie,
      body: {
        title: 'Metropolis CBC Report',
        category: 'Lab Report',
        reportDate: '2026-12-01',
        notes: 'Fasting sample from last week',
        name: 'cbc-metropolis.png',
        type: 'image/png',
        dataUrl: `data:image/png;base64,${pngBase64}`,
      },
    });
    assert.equal(uploadRes.status, 201);
    const reportId = uploadRes.json.report.id;
    assert.equal(uploadRes.json.report.title, 'Metropolis CBC Report');
    assert.equal(uploadRes.json.report.url, `/api/patient/reports/${reportId}`);

    // 2. Rohan sees it in his dashboard & can download it; Ananya cannot
    const rohanDash = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patient/dashboard',
      cookie: rohanCookie,
    });
    assert.equal(rohanDash.status, 200);
    assert.equal(rohanDash.json.pastReports.length, 1);

    const patGetOk = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: `/api/patient/reports/${reportId}`,
      cookie: rohanCookie,
    });
    assert.equal(patGetOk.status, 200);
    assert.equal(patGetOk.headers['content-type'], 'image/png');

    const otherPatGet = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: `/api/patient/reports/${reportId}`,
      cookie: ananyaCookie,
    });
    assert.equal(otherPatGet.status, 404);

    // 3. Linked doctor (Dr. Aarav at CityCare) sees the report on Rohan's patient record and can fetch it
    const clinicPatients = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patients',
      cookie: aaravCookie,
    });
    assert.equal(clinicPatients.status, 200);
    const rohanRecord = clinicPatients.json.patients.find((p) => p.id === 'pat_rohan');
    assert.equal(rohanRecord.pastReports.length, 1);
    assert.equal(rohanRecord.pastReports[0].title, 'Metropolis CBC Report');

    const docReportsList = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patients/pat_rohan/reports',
      cookie: aaravCookie,
    });
    assert.equal(docReportsList.status, 200);
    assert.equal(docReportsList.json.reports.length, 1);

    const docGetFile = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: `/api/patient-reports/${reportId}`,
      cookie: aaravCookie,
    });
    assert.equal(docGetFile.status, 200);
    assert.equal(docGetFile.headers['content-type'], 'image/png');

    // 4. Unlinked clinic (Dr. Priya at Sunrise) cannot access Rohan's report
    const unlinkedDocGet = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: `/api/patient-reports/${reportId}`,
      cookie: priyaCookie,
    });
    assert.equal(unlinkedDocGet.status, 404);

    // 5. Ananya cannot delete Rohan's report; Rohan can delete his own report
    const otherPatDel = await invokeApi({
      db,
      uploadsDir,
      method: 'DELETE',
      url: `/api/patient/reports/${reportId}`,
      cookie: ananyaCookie,
    });
    assert.equal(otherPatDel.status, 404);

    const rohanDel = await invokeApi({
      db,
      uploadsDir,
      method: 'DELETE',
      url: `/api/patient/reports/${reportId}`,
      cookie: rohanCookie,
    });
    assert.equal(rohanDel.status, 200);

    const docReportsAfter = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patients/pat_rohan/reports',
      cookie: aaravCookie,
    });
    assert.equal(docReportsAfter.json.reports.length, 0);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function openMockSse({ db, uploadsDir, url, cookie = '' }) {
  const req = new PassThrough();
  req.method = 'GET';
  req.url = url;
  req.headers = cookie ? { cookie } : {};

  let statusCode = 0;
  let headers = {};
  const chunks = [];

  const res = new PassThrough();
  res.writeHead = (code, hdrs = {}) => {
    statusCode = code;
    headers = Object.fromEntries(
      Object.entries(hdrs).map(([k, v]) => [k.toLowerCase(), v])
    );
  };
  const origWrite = res.write.bind(res);
  res.write = (chunk) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    return origWrite(chunk);
  };

  handleApiRequest(req, res, { db, uploadsDir });

  return {
    get status() {
      return statusCode;
    },
    get headers() {
      return headers;
    },
    get text() {
      return chunks.join('');
    },
    close() {
      req.emit('close');
      req.destroy();
      res.destroy();
    },
  };
}

test('Follow-Up Q&A Chat per visit and SSE Live Sync events', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'carepulse-chat-sse-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const uploadsDir = path.join(tmpDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = createDatabase(dbPath);

  try {
    // 1. Unauthenticated SSE rejected
    const unauthPatSse = await invokeApi({ db, uploadsDir, method: 'GET', url: '/api/patient/events' });
    assert.equal(unauthPatSse.status, 401);
    const unauthDocSse = await invokeApi({ db, uploadsDir, method: 'GET', url: '/api/events' });
    assert.equal(unauthDocSse.status, 401);

    // 2. Sign in Rohan, Ananya, Dr. Aarav, Dr. Priya
    const rohanLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/auth/login',
      body: { email: 'rohan@patient.demo', password: 'demo1234' },
    });
    const rohanCookie = extractCookie(rohanLogin.headers, 'carepulse_patient_session');

    const ananyaLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/auth/login',
      body: { email: 'ananya@patient.demo', password: 'demo1234' },
    });
    const ananyaCookie = extractCookie(ananyaLogin.headers, 'carepulse_patient_session');

    const aaravLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'aarav@citycare.demo', password: 'demo1234' },
    });
    const aaravCookie = extractCookie(aaravLogin.headers, 'carepulse_session');

    const priyaLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'priya@sunrise.demo', password: 'demo1234' },
    });
    const priyaCookie = extractCookie(priyaLogin.headers, 'carepulse_session');

    // 3. Open SSE streams for Rohan (patient) and Dr. Aarav (doctor)
    const patSse = openMockSse({ db, uploadsDir, url: '/api/patient/events', cookie: rohanCookie });
    const docSse = openMockSse({ db, uploadsDir, url: '/api/events', cookie: aaravCookie });

    await new Promise((r) => setTimeout(r, 20));
    assert.equal(patSse.status, 200);
    assert.ok(patSse.headers['content-type'].includes('text/event-stream'));
    assert.ok(patSse.text.includes('event: connected'));
    assert.equal(docSse.status, 200);
    assert.ok(docSse.text.includes('event: connected'));

    // 4. Empty message rejected; cross-patient and cross-clinic chat rejected
    const emptyMsg = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/visits/vis_1/messages',
      cookie: rohanCookie,
      body: { message: '   ' },
    });
    assert.equal(emptyMsg.status, 400);

    const crossPatMsg = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/visits/vis_1/messages',
      cookie: ananyaCookie,
      body: { message: 'Hello?' },
    });
    assert.equal(crossPatMsg.status, 404);

    const crossDocMsg = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/visits/vis_1/messages',
      cookie: priyaCookie,
      body: { message: 'Hello?' },
    });
    assert.equal(crossDocMsg.status, 404);

    // 5. Rohan sends a follow-up question -> Dr. Aarav's SSE stream receives event: sync
    const patAsk = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/visits/vis_1/messages',
      cookie: rohanCookie,
      body: { message: 'Can I take Cetirizine with warm water before bed?' },
    });
    assert.equal(patAsk.status, 201);
    assert.equal(patAsk.json.message.senderRole, 'patient');
    assert.ok(patAsk.json.messages.length >= 3);
    assert.ok(docSse.text.includes('event: sync'));
    assert.ok(docSse.text.includes('"resource":"messages"'));

    // 6. Dr. Aarav replies -> Rohan's SSE stream receives event: sync
    const docReply = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/visits/vis_1/messages',
      cookie: aaravCookie,
      body: { message: 'Yes, warm water at bedtime is completely fine.' },
    });
    assert.equal(docReply.status, 201);
    assert.equal(docReply.json.message.senderRole, 'doctor');
    assert.ok(patSse.text.includes('event: sync'));
    assert.ok(patSse.text.includes('"resource":"messages"'));

    // 7. Dr. Aarav creates a new visit for Rohan -> Rohan's SSE stream receives visits sync and dashboard shows it
    const newVisit = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/visits',
      cookie: aaravCookie,
      body: {
        patientId: 'pat_rohan',
        disease: 'Recovery Follow-up',
        notes: 'All clear',
      },
    });
    assert.equal(newVisit.status, 201);
    assert.ok(patSse.text.includes('"resource":"visits"'));

    const rohanDash = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patient/dashboard',
      cookie: rohanCookie,
    });
    assert.equal(rohanDash.status, 200);
    const vis1 = rohanDash.json.visits.find((v) => v.id === 'vis_1');
    assert.ok(vis1.messages.some((m) => m.message.includes('warm water at bedtime')));
    assert.ok(rohanDash.json.visits.some((v) => v.disease === 'Recovery Follow-up'));

    patSse.close();
    docSse.close();
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Billing, Receipts & Invoices: fees, test charges, Paid/Pending sync & tenant isolation', async () => {
  const utils = await import('../public/js/utils.js');
  assert.ok(utils.formatCurrency(1450).includes('1,450'));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'carepulse-billing-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const uploadsDir = path.join(tmpDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = createDatabase(dbPath);

  try {
    const aaravLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'aarav@citycare.demo', password: 'demo1234' },
    });
    const aaravCookie = extractCookie(aaravLogin.headers, 'carepulse_session');

    const priyaLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'priya@sunrise.demo', password: 'demo1234' },
    });
    const priyaCookie = extractCookie(priyaLogin.headers, 'carepulse_session');

    const rohanLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patient/auth/login',
      body: { email: 'rohan@patient.demo', password: 'demo1234' },
    });
    const rohanCookie = extractCookie(rohanLogin.headers, 'carepulse_patient_session');

    // 1. Demo invoice on vis_1 visible to both doctor & patient
    const rohanDash0 = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patient/dashboard',
      cookie: rohanCookie,
    });
    assert.equal(rohanDash0.status, 200);
    const vis1Pat = rohanDash0.json.visits.find((v) => v.id === 'vis_1');
    assert.equal(vis1Pat.invoice.totalAmount, 1450);
    assert.equal(vis1Pat.invoice.paymentStatus, 'Pending');

    // Open SSE stream for Rohan
    const patSse = openMockSse({ db, uploadsDir, url: '/api/patient/events', cookie: rohanCookie });
    await new Promise((r) => setTimeout(r, 15));

    // 2. Doctor creates a new visit with itemized invoice
    const createVisitRes = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/visits',
      cookie: aaravCookie,
      body: {
        patientId: 'pat_rohan',
        disease: 'Allergic Bronchitis',
        tests: [{ name: 'Complete Blood Count (CBC)', instructions: 'Morning', status: 'Ordered' }],
        invoice: {
          consultationFee: 500,
          testCharges: [{ testName: 'Complete Blood Count (CBC)', amount: 300 }],
          otherCharges: 100,
          discount: 50,
          paymentStatus: 'Pending',
          paymentMethod: 'UPI',
          notes: 'Reception desk bill',
        },
      },
    });
    assert.equal(createVisitRes.status, 201);
    const newVisitId = createVisitRes.json.visit.id;
    assert.equal(createVisitRes.json.visit.invoice.totalAmount, 850);
    assert.equal(createVisitRes.json.visit.invoice.paymentStatus, 'Pending');
    assert.ok(createVisitRes.json.visit.invoice.invoiceNumber.startsWith('INV-'));

    // 3. Another clinic cannot edit CityCare's invoice
    const forbiddenPatch = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/visits/${newVisitId}/invoice`,
      cookie: priyaCookie,
      body: { paymentStatus: 'Paid' },
    });
    assert.equal(forbiddenPatch.status, 404);

    // 4. Doctor toggles payment status Pending -> Paid via PATCH
    const togglePaid = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/visits/${newVisitId}/invoice`,
      cookie: aaravCookie,
      body: {},
    });
    assert.equal(togglePaid.status, 200);
    assert.equal(togglePaid.json.invoice.paymentStatus, 'Paid');
    assert.equal(togglePaid.json.invoice.totalAmount, 850);
    assert.ok(togglePaid.json.invoice.paidAt);
    assert.ok(patSse.text.includes('"resource":"invoices"'));

    // 5. Doctor updates invoice charges via PUT
    const updateInv = await invokeApi({
      db,
      uploadsDir,
      method: 'PUT',
      url: `/api/visits/${newVisitId}/invoice`,
      cookie: aaravCookie,
      body: {
        consultationFee: 600,
        testCharges: [{ testName: 'Complete Blood Count (CBC)', amount: 400 }],
        otherCharges: 0,
        discount: 0,
        paymentStatus: 'Paid',
        paymentMethod: 'Card',
        notes: 'Settled by card',
      },
    });
    assert.equal(updateInv.status, 200);
    assert.equal(updateInv.json.invoice.totalAmount, 1000);
    assert.equal(updateInv.json.invoice.paymentMethod, 'Card');

    // 6. Patient Portal dashboard reflects updated invoice & receipt data
    const rohanDash1 = await invokeApi({
      db,
      uploadsDir,
      method: 'GET',
      url: '/api/patient/dashboard',
      cookie: rohanCookie,
    });
    assert.equal(rohanDash1.status, 200);
    const updatedPatVisit = rohanDash1.json.visits.find((v) => v.id === newVisitId);
    assert.equal(updatedPatVisit.invoice.totalAmount, 1000);
    assert.equal(updatedPatVisit.invoice.paymentStatus, 'Paid');
    assert.equal(updatedPatVisit.invoice.paymentMethod, 'Card');
    assert.equal(updatedPatVisit.invoice.testCharges[0].amount, 400);

    patSse.close();
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Vitals History Charts: extractVitalsHistory and renderVitalsChartsHtml parse & plot trends accurately', async () => {
  const { extractVitalsHistory, renderVitalsChartsHtml } = await import('../public/js/utils.js');

  // 1. Empty / missing vitals case
  const emptyHistory = extractVitalsHistory([{ visitDate: '2026-01-01T10:00:00Z', vitals: {} }]);
  assert.equal(emptyHistory.totalReadings, 0);
  const emptyHtml = renderVitalsChartsHtml([{ visitDate: '2026-01-01T10:00:00Z', vitals: {} }]);
  assert.match(emptyHtml, /No vitals/i);

  // 2. Single-reading edge case (renders reference dot without polyline)
  const singleHtml = renderVitalsChartsHtml([
    {
      visitDate: '2026-01-05T10:00:00Z',
      disease: 'Routine Checkup',
      vitals: { bp: '122/78 mmHg', temp: '98.6 F', pulse: '74 bpm', spo2: '99%' },
    },
  ]);
  assert.match(singleHtml, /<svg/);
  assert.match(singleHtml, /122\/78/);
  assert.match(singleHtml, /<circle/);

  // 3. Multi-visit out-of-order timestamps -> sorted chronologically & plots dual-line BP + temp/pulse/spo2
  const multiVisits = [
    {
      visitDate: '2026-02-15T11:30:00Z',
      disease: 'Follow-up Recovery',
      vitals: { bp: '118/76', temp: '98.4 °F', pulse: '72 bpm', spo2: '99%' },
    },
    {
      visitDate: '2026-02-01T09:00:00Z',
      disease: 'Acute Fever',
      vitals: { bp: '136/88 mmHg', temp: '101.8 °F', pulse: '96 bpm', spo2: '96%' },
    },
    {
      visitDate: '2026-02-08T14:15:00Z',
      disease: 'Mid-course Review',
      vitals: { bp: '126/82', temp: '99.5', pulse: '84', spo2: '98' },
    },
  ];

  const history = extractVitalsHistory(multiVisits);
  assert.equal(history.bp.length, 3);
  assert.equal(history.temp.length, 3);
  assert.equal(history.pulse.length, 3);
  assert.equal(history.spo2.length, 3);
  assert.equal(history.totalReadings, 12);

  // Chronological sorting check (oldest first -> newest last)
  assert.equal(history.bp[0].systolic, 136);
  assert.equal(history.bp[0].diastolic, 88);
  assert.equal(history.bp[1].systolic, 126);
  assert.equal(history.bp[2].systolic, 118);
  assert.equal(history.bp[2].diastolic, 76);

  assert.equal(history.temp[0].value, 101.8);
  assert.equal(history.temp[2].value, 98.4);
  assert.equal(history.pulse[0].value, 96);
  assert.equal(history.pulse[2].value, 72);
  assert.equal(history.spo2[0].value, 96);
  assert.equal(history.spo2[2].value, 99);

  const chartsHtml = renderVitalsChartsHtml(multiVisits);
  assert.match(chartsHtml, /class="vitals-chart-grid"/);
  assert.match(chartsHtml, /Blood Pressure/);
  assert.match(chartsHtml, /Temperature/);
  assert.match(chartsHtml, /Pulse Rate/);
  assert.match(chartsHtml, /SpO2/);
  assert.match(chartsHtml, /Systolic/);
  assert.match(chartsHtml, /Diastolic/);
  assert.match(chartsHtml, /<polyline/);
  assert.match(chartsHtml, /Latest: 118\/76/);
});

test('Real Role-Based Permissions (admin / doctor / staff): clinic settings, patients, consultations, vitals & billing', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'carepulse-rbac-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const uploadsDir = path.join(tmpDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = createDatabase(dbPath);

  try {
    // 1. Admin logs in (demo seeded admin for CityCare Clinic)
    const adminLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'aarav@citycare.demo', password: 'demo1234' },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.json.user.role, 'admin');
    const adminCookie = extractCookie(adminLogin.headers, 'carepulse_session');

    // 2. Admin creates a doctor member and a staff member
    const createDoctor = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/clinic/team',
      cookie: adminCookie,
      body: {
        name: 'Dr. Kavita Rao',
        email: 'kavita@citycare.demo',
        password: 'password123',
        role: 'doctor',
        specialization: 'Pediatrics',
      },
    });
    assert.equal(createDoctor.status, 201);
    assert.equal(createDoctor.json.member.role, 'doctor');

    const createStaff = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/clinic/team',
      cookie: adminCookie,
      body: {
        name: 'Nurse Neha Verma',
        email: 'neha@citycare.demo',
        password: 'password123',
        role: 'staff',
      },
    });
    assert.equal(createStaff.status, 201);
    assert.equal(createStaff.json.member.role, 'staff');

    const docLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'kavita@citycare.demo', password: 'password123' },
    });
    assert.equal(docLogin.status, 200);
    const docCookie = extractCookie(docLogin.headers, 'carepulse_session');

    const staffLogin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'neha@citycare.demo', password: 'password123' },
    });
    assert.equal(staffLogin.status, 200);
    const staffCookie = extractCookie(staffLogin.headers, 'carepulse_session');

    // 3. Only admin can PATCH /api/clinic or POST /api/clinic/team
    const docClinicPatch = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: '/api/clinic',
      cookie: docCookie,
      body: { name: 'Hacked Clinic Name' },
    });
    assert.equal(docClinicPatch.status, 403);

    const staffClinicPatch = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: '/api/clinic',
      cookie: staffCookie,
      body: { plan: 'Enterprise' },
    });
    assert.equal(staffClinicPatch.status, 403);

    const docTeamPost = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/clinic/team',
      cookie: docCookie,
      body: { name: 'X', email: 'x@citycare.demo', password: 'password123', role: 'staff' },
    });
    assert.equal(docTeamPost.status, 403);

    const adminClinicPatch = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: '/api/clinic',
      cookie: adminCookie,
      body: { phone: '+91 98201 99999' },
    });
    assert.equal(adminClinicPatch.status, 200);
    assert.equal(adminClinicPatch.json.clinic.phone, '+91 98201 99999');

    // 4. Staff CAN register & edit patients and check-in queue, CANNOT delete patients
    const staffCreatePat = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/patients',
      cookie: staffCookie,
      body: {
        fullName: 'Vikram Joshi',
        age: 41,
        gender: 'Male',
        phone: '+91 97000 12345',
        bloodGroup: 'A+',
        allergies: 'None known',
      },
    });
    assert.equal(staffCreatePat.status, 201);
    const vikramId = staffCreatePat.json.patient.id;

    const staffPatchPat = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/patients/${vikramId}`,
      cookie: staffCookie,
      body: { allergies: 'Aspirin' },
    });
    assert.equal(staffPatchPat.status, 200);
    assert.equal(staffPatchPat.json.patient.allergies, 'Aspirin');

    const staffWalkin = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/appointments',
      cookie: staffCookie,
      body: {
        patientId: vikramId,
        status: 'Checked In',
        requestType: 'Walk-in',
        reason: 'BP checkup',
      },
    });
    assert.equal(staffWalkin.status, 201);
    assert.ok(staffWalkin.json.appointment.queueNumber >= 1);

    const staffDeletePat = await invokeApi({
      db,
      uploadsDir,
      method: 'DELETE',
      url: `/api/patients/${vikramId}`,
      cookie: staffCookie,
    });
    assert.equal(staffDeletePat.status, 403);

    // 5. Staff CANNOT create consultations, upload Rx, reply as doctor, or delete visits
    const staffCreateVisit = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/visits',
      cookie: staffCookie,
      body: { patientId: vikramId, disease: 'Hypertension' },
    });
    assert.equal(staffCreateVisit.status, 403);

    const staffUploadRx = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/uploads',
      cookie: staffCookie,
      body: { name: 'rx.png', type: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
    });
    assert.equal(staffUploadRx.status, 403);

    // 6. Doctor CAN create consultations and reply to Q&A
    const docCreateVisit = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: '/api/visits',
      cookie: docCookie,
      body: {
        patientId: vikramId,
        disease: 'Essential Hypertension',
        symptoms: 'Mild headache',
        tests: [{ name: 'Lipid Profile', instructions: 'Fasting' }],
        medicines: [
          {
            name: 'Amlodipine 5mg',
            dosage: '1 Tablet',
            frequency: 'Once daily (Morning)',
            howToTake: 'After food',
            duration: '30 days',
          },
        ],
      },
    });
    assert.equal(docCreateVisit.status, 201);
    const visitId = docCreateVisit.json.visit.id;

    const docReply = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: `/api/visits/${visitId}/messages`,
      cookie: docCookie,
      body: { message: 'Check BP twice weekly.' },
    });
    assert.equal(docReply.status, 201);

    // 7. Staff CANNOT edit diagnosis/medicines or send Q&A reply or delete visit
    const staffEditDiagnosis = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/visits/${visitId}`,
      cookie: staffCookie,
      body: { disease: 'Changed by staff' },
    });
    assert.equal(staffEditDiagnosis.status, 403);

    const staffMsg = await invokeApi({
      db,
      uploadsDir,
      method: 'POST',
      url: `/api/visits/${visitId}/messages`,
      cookie: staffCookie,
      body: { message: 'Staff clinical reply' },
    });
    assert.equal(staffMsg.status, 403);

    const staffDelVisit = await invokeApi({
      db,
      uploadsDir,
      method: 'DELETE',
      url: `/api/visits/${visitId}`,
      cookie: staffCookie,
    });
    assert.equal(staffDelVisit.status, 403);

    // 8. Staff CAN enter/update vitals and billing/invoices
    const staffVitals = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/visits/${visitId}/vitals`,
      cookie: staffCookie,
      body: { vitals: { bp: '138/86', temp: '98.4°F', pulse: '76 bpm', spo2: '99%' } },
    });
    assert.equal(staffVitals.status, 200);
    assert.equal(staffVitals.json.visit.vitals.bp, '138/86');
    assert.equal(staffVitals.json.visit.vitals.spo2, '99%');

    const staffVitalsViaVisitPatch = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/visits/${visitId}`,
      cookie: staffCookie,
      body: { vitals: { bp: '132/84', temp: '98.6°F', pulse: '74 bpm', spo2: '99%' } },
    });
    assert.equal(staffVitalsViaVisitPatch.status, 200);
    assert.equal(staffVitalsViaVisitPatch.json.visit.vitals.bp, '132/84');

    const staffCreateBill = await invokeApi({
      db,
      uploadsDir,
      method: 'PUT',
      url: `/api/visits/${visitId}/invoice`,
      cookie: staffCookie,
      body: {
        consultationFee: 600,
        testCharges: [{ testName: 'Lipid Profile', amount: 450 }],
        paymentStatus: 'Pending',
        paymentMethod: 'UPI',
      },
    });
    assert.equal(staffCreateBill.status, 200);
    assert.equal(staffCreateBill.json.invoice.totalAmount, 1050);

    const staffMarkPaid = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/visits/${visitId}/invoice`,
      cookie: staffCookie,
      body: { paymentStatus: 'Paid', paymentMethod: 'UPI' },
    });
    assert.equal(staffMarkPaid.status, 200);
    assert.equal(staffMarkPaid.json.invoice.paymentStatus, 'Paid');

    // 9. Doctor CAN update clinical diagnosis and delete visit
    const docEditVisit = await invokeApi({
      db,
      uploadsDir,
      method: 'PATCH',
      url: `/api/visits/${visitId}`,
      cookie: docCookie,
      body: { notes: 'Continue Amlodipine and low-salt diet.' },
    });
    assert.equal(docEditVisit.status, 200);
    assert.equal(docEditVisit.json.visit.notes, 'Continue Amlodipine and low-salt diet.');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
