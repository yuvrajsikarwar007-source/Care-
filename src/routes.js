const fs = require('node:fs');
const path = require('node:path');
const {
  hashPassword,
  uid,
  linkPatientRecordsToAccount,
  findMatchingPatientAccount,
} = require('./db');
const {
  verifyPassword,
  createSession,
  deleteSession,
  getSessionContext,
  createPatientSession,
  deletePatientSession,
  getPatientSessionContext,
  sessionCookieHeader,
  clearSessionCookieHeader,
  patientCookieHeader,
  clearPatientCookieHeader,
} = require('./auth');

const ALLOWED_UPLOAD_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_JSON_BYTES = 12 * 1024 * 1024;

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_JSON_BYTES) {
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function normalizeVitals(raw) {
  const v = raw && typeof raw === 'object' ? raw : {};
  return {
    bp: String(v.bp || '').trim(),
    temp: String(v.temp || '').trim(),
    pulse: String(v.pulse || '').trim(),
    spo2: String(v.spo2 || '').trim(),
  };
}

function insertVisitTests(db, clinicId, visitId, tests) {
  const stmt = db.prepare(`
    INSERT INTO visit_tests (id, clinic_id, visit_id, test_name, instructions, status)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const t of tests) {
    const testName = String(t?.name || '').trim();
    if (!testName) continue;
    const status = t.status === 'Completed' ? 'Completed' : 'Ordered';
    stmt.run(uid('tst'), clinicId, visitId, testName, String(t.instructions || '').trim(), status);
  }
}

function insertVisitMedicines(db, clinicId, visitId, medicines) {
  const stmt = db.prepare(`
    INSERT INTO visit_medicines (id, clinic_id, visit_id, medicine_name, dosage, frequency, how_to_take, duration, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const m of medicines) {
    const medName = String(m?.name || '').trim();
    if (!medName) continue;
    stmt.run(
      uid('med'),
      clinicId,
      visitId,
      medName,
      String(m.dosage || '1 Dose').trim(),
      String(m.frequency || '').trim(),
      String(m.howToTake || '').trim(),
      String(m.duration || '').trim(),
      String(m.notes || '').trim()
    );
  }
}

function mapPatient(row) {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    fullName: row.full_name,
    age: row.age,
    gender: row.gender,
    phone: row.phone,
    email: row.email || '',
    bloodGroup: row.blood_group,
    allergies: row.allergies,
    patientAccountId: row.patient_account_id || null,
    createdAt: row.created_at,
  };
}

function hydrateVisits(db, clinicId, visitRows, uploadBasePath = '/api/uploads') {
  if (visitRows.length === 0) return [];
  const getTests = db.prepare(
    'SELECT id, test_name, instructions, status FROM visit_tests WHERE visit_id = ? AND clinic_id = ?'
  );
  const getMeds = db.prepare(
    'SELECT id, medicine_name, dosage, frequency, how_to_take, duration, notes FROM visit_medicines WHERE visit_id = ? AND clinic_id = ?'
  );
  const getFile = db.prepare(
    'SELECT id, original_name, mime_type, size_bytes FROM uploaded_files WHERE id = ? AND clinic_id = ?'
  );
  const getDoctor = db.prepare('SELECT id, name, specialization, role FROM users WHERE id = ?');
  const getClinic = db.prepare(
    'SELECT id, name, type, doctor_name, specialization, reg_no, phone, address FROM clinics WHERE id = ?'
  );

  return visitRows.map((row) => {
    const rowClinicId = row.clinic_id || clinicId;
    let vitals = {};
    try {
      vitals = JSON.parse(row.vitals_json || '{}');
    } catch {
      vitals = {};
    }

    const fileRow = row.uploaded_rx_id ? getFile.get(row.uploaded_rx_id, rowClinicId) : null;
    const uploadedRx = fileRow
      ? {
          id: fileRow.id,
          name: fileRow.original_name,
          type: fileRow.mime_type,
          size: fileRow.size_bytes,
          url: `${uploadBasePath}/${fileRow.id}`,
        }
      : null;

    const clinicRow = getClinic.get(rowClinicId);
    const doctorRow = row.doctor_user_id ? getDoctor.get(row.doctor_user_id) : null;

    return {
      id: row.id,
      clinicId: rowClinicId,
      patientId: row.patient_id,
      doctorUserId: row.doctor_user_id,
      visitDate: row.visit_date,
      disease: row.disease,
      symptoms: row.symptoms,
      vitals,
      notes: row.notes,
      nextAppointmentAt: row.next_appointment_at || '',
      nextAppointmentNotes: row.next_appointment_notes || '',
      doctor: {
        id: doctorRow?.id || null,
        name: doctorRow?.name || clinicRow?.doctor_name || 'Attending Doctor',
        specialization: doctorRow?.specialization || clinicRow?.specialization || 'General Practice',
        regNo: clinicRow?.reg_no || '',
        clinicName: clinicRow?.name || '',
        clinicType: clinicRow?.type || 'Clinic',
        clinicPhone: clinicRow?.phone || '',
        clinicAddress: clinicRow?.address || '',
      },
      uploadedRx,
      tests: getTests.all(row.id, rowClinicId).map((t) => ({
        id: t.id,
        name: t.test_name,
        instructions: t.instructions,
        status: t.status,
      })),
      medicines: getMeds.all(row.id, rowClinicId).map((m) => ({
        id: m.id,
        name: m.medicine_name,
        dosage: m.dosage,
        frequency: m.frequency,
        howToTake: m.how_to_take,
        duration: m.duration,
        notes: m.notes,
      })),
    };
  });
}

function serveFileFromDisk(res, fileRow, uploadsDir) {
  const absPath = path.resolve(uploadsDir, fileRow.storage_path);
  if (!absPath.startsWith(path.resolve(uploadsDir)) || !fs.existsSync(absPath)) {
    return sendJson(res, 404, { error: 'Stored file missing on disk.' });
  }
  const data = fs.readFileSync(absPath);
  res.writeHead(200, {
    'Content-Type': fileRow.mime_type,
    'Content-Length': data.length,
    'Content-Disposition': `inline; filename="${fileRow.original_name.replace(/"/g, '')}"`,
    'Cache-Control': 'private, no-store',
  });
  res.end(data);
}

async function handleApiRequest(req, res, { db, uploadsDir }) {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const pathname = url.pathname;
  const method = req.method || 'GET';

  try {
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, { ok: true, service: 'carepulse-api' });
    }

    // ================= PATIENT PORTAL AUTH & API =================
    if (pathname === '/api/patient/auth/register' && method === 'POST') {
      const body = await readJsonBody(req);
      const fullName = String(body.fullName || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const phone = String(body.phone || '').trim();
      const age = Math.max(0, Math.min(130, Number(body.age) || 0));
      const gender = ['Male', 'Female', 'Other'].includes(body.gender) ? body.gender : 'Other';
      const bloodGroup = String(body.bloodGroup || 'Unknown').trim();

      if (!fullName || !email || !phone || password.length < 6) {
        return sendJson(res, 400, {
          error: 'Full name, email, phone number, and a password (min 6 chars) are required.',
        });
      }

      const existing = db.prepare('SELECT id FROM patient_accounts WHERE email = ?').get(email);
      if (existing) {
        return sendJson(res, 409, { error: 'A patient account with this email already exists.' });
      }

      const accountId = uid('pacc');
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO patient_accounts (id, full_name, email, password_hash, phone, age, gender, blood_group, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(accountId, fullName, email, hashPassword(password), phone, age, gender, bloodGroup, now);

      const patientAccount = {
        id: accountId,
        fullName,
        email,
        phone,
        age,
        gender,
        bloodGroup,
        createdAt: now,
      };
      linkPatientRecordsToAccount(db, patientAccount);

      const session = createPatientSession(db, accountId);
      return sendJson(
        res,
        201,
        { patientAccount },
        { 'Set-Cookie': [patientCookieHeader(session.token), clearSessionCookieHeader()] }
      );
    }

    if (pathname === '/api/patient/auth/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      const acc = db.prepare('SELECT * FROM patient_accounts WHERE email = ?').get(email);
      if (!acc || !verifyPassword(password, acc.password_hash)) {
        return sendJson(res, 401, { error: 'Invalid patient email or password.' });
      }

      const patientAccount = {
        id: acc.id,
        fullName: acc.full_name,
        email: acc.email,
        phone: acc.phone,
        age: acc.age,
        gender: acc.gender,
        bloodGroup: acc.blood_group,
        createdAt: acc.created_at,
      };
      linkPatientRecordsToAccount(db, patientAccount);

      const session = createPatientSession(db, acc.id);
      return sendJson(
        res,
        200,
        { patientAccount },
        { 'Set-Cookie': [patientCookieHeader(session.token), clearSessionCookieHeader()] }
      );
    }

    if (pathname === '/api/patient/auth/logout' && method === 'POST') {
      deletePatientSession(db, req);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearPatientCookieHeader() });
    }

    if (pathname.startsWith('/api/patient/')) {
      const pCtx = getPatientSessionContext(db, req);
      if (!pCtx) {
        return sendJson(res, 401, { error: 'Patient sign in required.' });
      }
      const acc = pCtx.patientAccount;

      if (pathname === '/api/patient/me' && method === 'GET') {
        return sendJson(res, 200, { patientAccount: acc });
      }

      if (pathname === '/api/patient/dashboard' && method === 'GET') {
        linkPatientRecordsToAccount(db, acc);
        const linkedPatients = db
          .prepare('SELECT * FROM patients WHERE patient_account_id = ?')
          .all(acc.id);

        if (linkedPatients.length === 0) {
          return sendJson(res, 200, {
            patientAccount: acc,
            linkedClinics: [],
            visits: [],
            doctorsMet: [],
            upcomingAppointments: [],
          });
        }

        const placeholders = linkedPatients.map(() => '?').join(',');
        const patientIds = linkedPatients.map((p) => p.id);
        const visitRows = db
          .prepare(`SELECT * FROM visits WHERE patient_id IN (${placeholders}) ORDER BY visit_date DESC`)
          .all(...patientIds);

        const visits = hydrateVisits(db, null, visitRows, '/api/patient/uploads');

        // Deduplicate doctors met across visits
        const doctorMap = new Map();
        for (const v of visits) {
          const docKey = `${v.doctor.name}::${v.clinicId}`;
          const existing = doctorMap.get(docKey);
          if (!existing) {
            doctorMap.set(docKey, {
              ...v.doctor,
              clinicId: v.clinicId,
              visitCount: 1,
              lastVisitDate: v.visitDate,
              lastDisease: v.disease,
            });
          } else {
            existing.visitCount += 1;
          }
        }

        const upcomingAppointments = visits
          .filter((v) => v.nextAppointmentAt)
          .map((v) => ({
            visitId: v.id,
            appointmentAt: v.nextAppointmentAt,
            notes: v.nextAppointmentNotes,
            disease: v.disease,
            doctor: v.doctor,
          }))
          .sort((a, b) => new Date(a.appointmentAt) - new Date(b.appointmentAt));

        return sendJson(res, 200, {
          patientAccount: acc,
          linkedRecords: linkedPatients.map(mapPatient),
          visits,
          doctorsMet: Array.from(doctorMap.values()),
          upcomingAppointments,
        });
      }

      const patUploadMatch = pathname.match(/^\/api\/patient\/uploads\/([^/]+)$/);
      if (patUploadMatch && method === 'GET') {
        const fileId = decodeURIComponent(patUploadMatch[1]);
        const row = db
          .prepare(`
            SELECT uf.*
            FROM uploaded_files uf
            JOIN visits v ON v.uploaded_rx_id = uf.id
            JOIN patients p ON p.id = v.patient_id
            WHERE uf.id = ? AND p.patient_account_id = ?
            LIMIT 1
          `)
          .get(fileId, acc.id);

        if (!row) {
          return sendJson(res, 404, { error: 'Prescription file not found.' });
        }
        return serveFileFromDisk(res, row, uploadsDir);
      }

      return sendJson(res, 404, { error: 'Patient API endpoint not found.' });
    }

    // ================= CLINIC / DOCTOR AUTH & API =================
    if (pathname === '/api/auth/register' && method === 'POST') {
      const body = await readJsonBody(req);
      const clinicName = String(body.clinicName || '').trim();
      const doctorName = String(body.doctorName || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      if (!clinicName || !doctorName || !email || password.length < 6) {
        return sendJson(res, 400, {
          error: 'Clinic name, doctor name, email, and a password (min 6 chars) are required.',
        });
      }

      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (existing) {
        return sendJson(res, 409, { error: 'An account with this email already exists.' });
      }

      const clinicId = uid('clinic');
      const userId = uid('usr');
      const now = new Date().toISOString();
      const plan = ['Starter', 'Pro', 'Enterprise'].includes(body.plan) ? body.plan : 'Starter';
      const specialization = String(body.specialization || 'General Practice').trim();

      db.exec('BEGIN');
      try {
        db.prepare(`
          INSERT INTO clinics (id, name, type, doctor_name, specialization, reg_no, phone, address, plan, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          clinicId,
          clinicName,
          body.type === 'Hospital' ? 'Hospital' : 'Clinic',
          doctorName,
          specialization,
          String(body.regNo || 'REG-NEW').trim(),
          String(body.phone || '').trim(),
          String(body.address || '').trim(),
          plan,
          now
        );

        db.prepare(`
          INSERT INTO users (id, clinic_id, name, email, password_hash, role, specialization, created_at)
          VALUES (?, ?, ?, ?, ?, 'admin', ?, ?)
        `).run(userId, clinicId, doctorName, email, hashPassword(password), specialization, now);

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      const session = createSession(db, userId, clinicId);
      const clinicRow = db.prepare('SELECT * FROM clinics WHERE id = ?').get(clinicId);
      return sendJson(
        res,
        201,
        {
          user: { id: userId, name: doctorName, email, role: 'admin', clinicId },
          clinic: {
            id: clinicRow.id,
            name: clinicRow.name,
            type: clinicRow.type,
            doctorName: clinicRow.doctor_name,
            specialization: clinicRow.specialization,
            regNo: clinicRow.reg_no,
            phone: clinicRow.phone,
            address: clinicRow.address,
            plan: clinicRow.plan,
          },
        },
        { 'Set-Cookie': [sessionCookieHeader(session.token), clearPatientCookieHeader()] }
      );
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      const userRow = db
        .prepare('SELECT id, clinic_id, name, email, password_hash, role FROM users WHERE email = ?')
        .get(email);

      if (!userRow || !verifyPassword(password, userRow.password_hash)) {
        return sendJson(res, 401, { error: 'Invalid email or password.' });
      }

      const clinicRow = db.prepare('SELECT * FROM clinics WHERE id = ?').get(userRow.clinic_id);
      if (!clinicRow) {
        return sendJson(res, 404, { error: 'Workspace not found.' });
      }

      const session = createSession(db, userRow.id, userRow.clinic_id);
      return sendJson(
        res,
        200,
        {
          user: {
            id: userRow.id,
            name: userRow.name,
            email: userRow.email,
            role: userRow.role,
            clinicId: userRow.clinic_id,
          },
          clinic: {
            id: clinicRow.id,
            name: clinicRow.name,
            type: clinicRow.type,
            doctorName: clinicRow.doctor_name,
            specialization: clinicRow.specialization,
            regNo: clinicRow.reg_no,
            phone: clinicRow.phone,
            address: clinicRow.address,
            plan: clinicRow.plan,
          },
        },
        { 'Set-Cookie': [sessionCookieHeader(session.token), clearPatientCookieHeader()] }
      );
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      deleteSession(db, req);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookieHeader() });
    }

    // ---- Protected Doctor/Clinic Routes ----
    const ctx = getSessionContext(db, req);
    if (!ctx) {
      return sendJson(res, 401, { error: 'Authentication required. Please sign in.' });
    }

    const clinicId = ctx.clinic.id;

    if (pathname === '/api/auth/me' && method === 'GET') {
      return sendJson(res, 200, { user: ctx.user, clinic: ctx.clinic });
    }

    if (pathname === '/api/clinic' && method === 'PATCH') {
      const body = await readJsonBody(req);
      const next = {
        name: body.name !== undefined ? String(body.name).trim() || ctx.clinic.name : ctx.clinic.name,
        type: body.type === 'Hospital' ? 'Hospital' : body.type === 'Clinic' ? 'Clinic' : ctx.clinic.type,
        doctorName:
          body.doctorName !== undefined
            ? String(body.doctorName).trim() || ctx.clinic.doctorName
            : ctx.clinic.doctorName,
        specialization:
          body.specialization !== undefined ? String(body.specialization).trim() : ctx.clinic.specialization,
        regNo: body.regNo !== undefined ? String(body.regNo).trim() : ctx.clinic.regNo,
        phone: body.phone !== undefined ? String(body.phone).trim() : ctx.clinic.phone,
        address: body.address !== undefined ? String(body.address).trim() : ctx.clinic.address,
        plan: ['Starter', 'Pro', 'Enterprise'].includes(body.plan) ? body.plan : ctx.clinic.plan,
      };

      db.prepare(`
        UPDATE clinics
        SET name = ?, type = ?, doctor_name = ?, specialization = ?, reg_no = ?, phone = ?, address = ?, plan = ?
        WHERE id = ?
      `).run(
        next.name,
        next.type,
        next.doctorName,
        next.specialization,
        next.regNo,
        next.phone,
        next.address,
        next.plan,
        clinicId
      );

      return sendJson(res, 200, { clinic: { id: clinicId, ...next } });
    }

    if (pathname === '/api/clinic/team' && method === 'GET') {
      const members = db
        .prepare('SELECT id, name, email, role, specialization, created_at FROM users WHERE clinic_id = ? ORDER BY created_at ASC')
        .all(clinicId)
        .map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role,
          specialization: u.specialization || '',
          createdAt: u.created_at,
        }));
      return sendJson(res, 200, { members });
    }

    if (pathname === '/api/clinic/team' && method === 'POST') {
      if (ctx.user.role !== 'admin') {
        return sendJson(res, 403, { error: 'Only clinic admins can add team members.' });
      }
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const role = ['doctor', 'staff', 'admin'].includes(body.role) ? body.role : 'doctor';
      const specialization = String(body.specialization || '').trim();

      if (!name || !email || password.length < 6) {
        return sendJson(res, 400, { error: 'Name, email, and password (min 6 chars) are required.' });
      }
      const dup = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (dup) {
        return sendJson(res, 409, { error: 'A user with this email already exists.' });
      }

      const id = uid('usr');
      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO users (id, clinic_id, name, email, password_hash, role, specialization, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, clinicId, name, email, hashPassword(password), role, specialization, createdAt);

      return sendJson(res, 201, { member: { id, name, email, role, specialization, createdAt } });
    }

    if (pathname === '/api/patients' && method === 'GET') {
      const rows = db
        .prepare('SELECT * FROM patients WHERE clinic_id = ? ORDER BY created_at DESC')
        .all(clinicId);
      return sendJson(res, 200, { patients: rows.map(mapPatient) });
    }

    if (pathname === '/api/patients' && method === 'POST') {
      const body = await readJsonBody(req);
      const fullName = String(body.fullName || '').trim();
      const phone = String(body.phone || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      if (!fullName || !phone) {
        return sendJson(res, 400, { error: 'Patient full name and phone number are required.' });
      }

      const id = uid('pat');
      const createdAt = new Date().toISOString();
      const age = Math.max(0, Math.min(130, Number(body.age) || 0));
      const gender = ['Male', 'Female', 'Other'].includes(body.gender) ? body.gender : 'Other';
      const bloodGroup = String(body.bloodGroup || 'Unknown').trim();
      const allergies = String(body.allergies || 'None known').trim() || 'None known';
      const matchedAccountId = findMatchingPatientAccount(db, { phone, email });

      db.prepare(`
        INSERT INTO patients (id, clinic_id, full_name, age, gender, phone, email, blood_group, allergies, patient_account_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, clinicId, fullName, age, gender, phone, email, bloodGroup, allergies, matchedAccountId, createdAt);

      const row = db.prepare('SELECT * FROM patients WHERE id = ? AND clinic_id = ?').get(id, clinicId);
      return sendJson(res, 201, { patient: mapPatient(row) });
    }

    const patientMatch = pathname.match(/^\/api\/patients\/([^/]+)$/);
    if (patientMatch && (method === 'PATCH' || method === 'DELETE')) {
      const patientId = decodeURIComponent(patientMatch[1]);
      const existing = db
        .prepare('SELECT * FROM patients WHERE id = ? AND clinic_id = ?')
        .get(patientId, clinicId);
      if (!existing) {
        return sendJson(res, 404, { error: 'Patient not found in your clinic workspace.' });
      }

      if (method === 'DELETE') {
        db.prepare('DELETE FROM patients WHERE id = ? AND clinic_id = ?').run(patientId, clinicId);
        return sendJson(res, 200, { ok: true, id: patientId });
      }

      const body = await readJsonBody(req);
      const fullName =
        body.fullName !== undefined ? String(body.fullName || '').trim() : existing.full_name;
      const phone = body.phone !== undefined ? String(body.phone || '').trim() : existing.phone;
      if (!fullName || !phone) {
        return sendJson(res, 400, { error: 'Patient full name and phone number are required.' });
      }

      const email =
        body.email !== undefined ? String(body.email || '').trim().toLowerCase() : existing.email;
      const age =
        body.age !== undefined
          ? Math.max(0, Math.min(130, Number(body.age) || 0))
          : existing.age;
      const gender =
        body.gender !== undefined && ['Male', 'Female', 'Other'].includes(body.gender)
          ? body.gender
          : existing.gender;
      const bloodGroup =
        body.bloodGroup !== undefined
          ? String(body.bloodGroup || 'Unknown').trim() || 'Unknown'
          : existing.blood_group;
      const allergies =
        body.allergies !== undefined
          ? String(body.allergies || 'None known').trim() || 'None known'
          : existing.allergies;
      const matchedAccountId = findMatchingPatientAccount(db, { phone, email });

      db.prepare(`
        UPDATE patients
        SET full_name = ?, age = ?, gender = ?, phone = ?, email = ?, blood_group = ?, allergies = ?, patient_account_id = ?
        WHERE id = ? AND clinic_id = ?
      `).run(fullName, age, gender, phone, email, bloodGroup, allergies, matchedAccountId, patientId, clinicId);

      const updated = db
        .prepare('SELECT * FROM patients WHERE id = ? AND clinic_id = ?')
        .get(patientId, clinicId);
      return sendJson(res, 200, { patient: mapPatient(updated) });
    }

    if (pathname === '/api/visits' && method === 'GET') {
      const visitRows = db
        .prepare('SELECT * FROM visits WHERE clinic_id = ? ORDER BY visit_date DESC')
        .all(clinicId);
      return sendJson(res, 200, { visits: hydrateVisits(db, clinicId, visitRows) });
    }

    if (pathname === '/api/visits' && method === 'POST') {
      const body = await readJsonBody(req);
      const patientId = String(body.patientId || '').trim();
      const disease = String(body.disease || '').trim();

      if (!patientId || !disease) {
        return sendJson(res, 400, { error: 'Patient and disease/diagnosis are required.' });
      }

      const patientRow = db
        .prepare('SELECT id FROM patients WHERE id = ? AND clinic_id = ?')
        .get(patientId, clinicId);
      if (!patientRow) {
        return sendJson(res, 404, { error: 'Patient not found in your clinic workspace.' });
      }

      let uploadedRxId = null;
      if (body.uploadedRxId) {
        const fileRow = db
          .prepare('SELECT id FROM uploaded_files WHERE id = ? AND clinic_id = ?')
          .get(String(body.uploadedRxId), clinicId);
        if (!fileRow) {
          return sendJson(res, 404, { error: 'Uploaded prescription file not found in your clinic.' });
        }
        uploadedRxId = fileRow.id;
      }

      const visitId = uid('vis');
      const now = new Date().toISOString();
      const vitals = normalizeVitals(body.vitals);
      const tests = Array.isArray(body.tests) ? body.tests : [];
      const medicines = Array.isArray(body.medicines) ? body.medicines : [];
      const nextAppointmentAt = String(body.nextAppointmentAt || '').trim();
      const nextAppointmentNotes = String(body.nextAppointmentNotes || '').trim();

      db.exec('BEGIN');
      try {
        db.prepare(`
          INSERT INTO visits (
            id, clinic_id, patient_id, doctor_user_id, visit_date, disease, symptoms,
            vitals_json, notes, next_appointment_at, next_appointment_notes, uploaded_rx_id, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          visitId,
          clinicId,
          patientId,
          ctx.user.id,
          now,
          disease,
          String(body.symptoms || '').trim(),
          JSON.stringify(vitals),
          String(body.notes || '').trim(),
          nextAppointmentAt,
          nextAppointmentNotes,
          uploadedRxId,
          now
        );

        insertVisitTests(db, clinicId, visitId, tests);
        insertVisitMedicines(db, clinicId, visitId, medicines);

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      const savedRow = db.prepare('SELECT * FROM visits WHERE id = ? AND clinic_id = ?').get(visitId, clinicId);
      const [visit] = hydrateVisits(db, clinicId, [savedRow]);
      return sendJson(res, 201, { visit });
    }

    const visitMatch = pathname.match(/^\/api\/visits\/([^/]+)$/);
    if (visitMatch && (method === 'PATCH' || method === 'DELETE')) {
      const visitId = decodeURIComponent(visitMatch[1]);
      const existing = db
        .prepare('SELECT * FROM visits WHERE id = ? AND clinic_id = ?')
        .get(visitId, clinicId);
      if (!existing) {
        return sendJson(res, 404, { error: 'Consultation visit not found in your clinic workspace.' });
      }

      if (method === 'DELETE') {
        db.prepare('DELETE FROM visits WHERE id = ? AND clinic_id = ?').run(visitId, clinicId);
        return sendJson(res, 200, { ok: true, id: visitId });
      }

      const body = await readJsonBody(req);
      const disease =
        body.disease !== undefined ? String(body.disease || '').trim() : existing.disease;
      if (!disease) {
        return sendJson(res, 400, { error: 'Disease/diagnosis cannot be empty.' });
      }

      const symptoms =
        body.symptoms !== undefined ? String(body.symptoms || '').trim() : existing.symptoms;
      const notes = body.notes !== undefined ? String(body.notes || '').trim() : existing.notes;
      const nextAppointmentAt =
        body.nextAppointmentAt !== undefined
          ? String(body.nextAppointmentAt || '').trim()
          : existing.next_appointment_at;
      const nextAppointmentNotes =
        body.nextAppointmentNotes !== undefined
          ? String(body.nextAppointmentNotes || '').trim()
          : existing.next_appointment_notes;

      let vitalsJson = existing.vitals_json;
      if (body.vitals !== undefined) {
        vitalsJson = JSON.stringify(normalizeVitals(body.vitals));
      }

      let uploadedRxId = existing.uploaded_rx_id;
      if (body.uploadedRxId !== undefined) {
        if (!body.uploadedRxId) {
          uploadedRxId = null;
        } else {
          const fileRow = db
            .prepare('SELECT id FROM uploaded_files WHERE id = ? AND clinic_id = ?')
            .get(String(body.uploadedRxId), clinicId);
          if (!fileRow) {
            return sendJson(res, 404, { error: 'Uploaded prescription file not found in your clinic.' });
          }
          uploadedRxId = fileRow.id;
        }
      }

      db.exec('BEGIN');
      try {
        db.prepare(`
          UPDATE visits
          SET disease = ?, symptoms = ?, vitals_json = ?, notes = ?,
              next_appointment_at = ?, next_appointment_notes = ?, uploaded_rx_id = ?
          WHERE id = ? AND clinic_id = ?
        `).run(
          disease,
          symptoms,
          vitalsJson,
          notes,
          nextAppointmentAt,
          nextAppointmentNotes,
          uploadedRxId,
          visitId,
          clinicId
        );

        if (Array.isArray(body.tests)) {
          db.prepare('DELETE FROM visit_tests WHERE visit_id = ? AND clinic_id = ?').run(visitId, clinicId);
          insertVisitTests(db, clinicId, visitId, body.tests);
        }

        if (Array.isArray(body.medicines)) {
          db.prepare('DELETE FROM visit_medicines WHERE visit_id = ? AND clinic_id = ?').run(visitId, clinicId);
          insertVisitMedicines(db, clinicId, visitId, body.medicines);
        }

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      const updatedRow = db.prepare('SELECT * FROM visits WHERE id = ? AND clinic_id = ?').get(visitId, clinicId);
      const [visit] = hydrateVisits(db, clinicId, [updatedRow]);
      return sendJson(res, 200, { visit });
    }

    const testMatch = pathname.match(/^\/api\/visits\/([^/]+)\/tests\/([^/]+)$/);
    if (testMatch && method === 'PATCH') {
      const visitId = decodeURIComponent(testMatch[1]);
      const testId = decodeURIComponent(testMatch[2]);
      const row = db
        .prepare('SELECT id, status FROM visit_tests WHERE id = ? AND visit_id = ? AND clinic_id = ?')
        .get(testId, visitId, clinicId);
      if (!row) {
        return sendJson(res, 404, { error: 'Lab test not found.' });
      }
      const nextStatus = row.status === 'Completed' ? 'Ordered' : 'Completed';
      db.prepare('UPDATE visit_tests SET status = ? WHERE id = ? AND clinic_id = ?').run(nextStatus, testId, clinicId);
      return sendJson(res, 200, { id: testId, status: nextStatus });
    }

    if (pathname === '/api/uploads' && method === 'POST') {
      const body = await readJsonBody(req);
      const originalName = path.basename(String(body.name || 'prescription').trim()) || 'prescription';
      const mimeType = String(body.type || '').trim();
      const dataUrl = String(body.dataUrl || '');

      if (!ALLOWED_UPLOAD_TYPES.has(mimeType)) {
        return sendJson(res, 400, { error: 'Unsupported file type. Upload PNG, JPG, WEBP, or PDF.' });
      }

      const base64Part = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      if (!base64Part) {
        return sendJson(res, 400, { error: 'Missing file payload.' });
      }

      const fileBuffer = Buffer.from(base64Part, 'base64');
      if (fileBuffer.length === 0 || fileBuffer.length > MAX_UPLOAD_BYTES) {
        return sendJson(res, 400, { error: 'File must be between 1 byte and 8 MB.' });
      }

      const extMap = {
        'image/png': '.png',
        'image/jpeg': '.jpg',
        'image/webp': '.webp',
        'application/pdf': '.pdf',
      };
      const fileId = uid('rx');
      const clinicDir = path.join(uploadsDir, clinicId);
      fs.mkdirSync(clinicDir, { recursive: true });

      const storedFilename = `${fileId}${extMap[mimeType] || ''}`;
      const relPath = path.join(clinicId, storedFilename);
      const absPath = path.join(uploadsDir, relPath);
      fs.writeFileSync(absPath, fileBuffer);

      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO uploaded_files (id, clinic_id, original_name, mime_type, size_bytes, storage_path, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(fileId, clinicId, originalName, mimeType, fileBuffer.length, relPath, createdAt);

      return sendJson(res, 201, {
        file: {
          id: fileId,
          name: originalName,
          type: mimeType,
          size: fileBuffer.length,
          url: `/api/uploads/${fileId}`,
        },
      });
    }

    const uploadMatch = pathname.match(/^\/api\/uploads\/([^/]+)$/);
    if (uploadMatch && method === 'GET') {
      const fileId = decodeURIComponent(uploadMatch[1]);
      const fileRow = db
        .prepare('SELECT * FROM uploaded_files WHERE id = ? AND clinic_id = ?')
        .get(fileId, clinicId);

      if (!fileRow) {
        return sendJson(res, 404, { error: 'Prescription file not found.' });
      }

      return serveFileFromDisk(res, fileRow, uploadsDir);
    }

    return sendJson(res, 404, { error: 'API endpoint not found.' });
  } catch (err) {
    const status = err.status || 500;
    return sendJson(res, status, { error: err.message || 'Internal Server Error' });
  }
}

module.exports = {
  handleApiRequest,
};
