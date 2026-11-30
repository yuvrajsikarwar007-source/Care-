const fs = require('node:fs');
const path = require('node:path');
const { hashPassword, uid } = require('./db');
const {
  verifyPassword,
  createSession,
  deleteSession,
  getSessionContext,
  sessionCookieHeader,
  clearSessionCookieHeader,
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

function mapPatient(row) {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    fullName: row.full_name,
    age: row.age,
    gender: row.gender,
    phone: row.phone,
    bloodGroup: row.blood_group,
    allergies: row.allergies,
    createdAt: row.created_at,
  };
}

function hydrateVisits(db, clinicId, visitRows) {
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

  return visitRows.map((row) => {
    let vitals = {};
    try {
      vitals = JSON.parse(row.vitals_json || '{}');
    } catch {
      vitals = {};
    }

    const fileRow = row.uploaded_rx_id ? getFile.get(row.uploaded_rx_id, clinicId) : null;
    const uploadedRx = fileRow
      ? {
          id: fileRow.id,
          name: fileRow.original_name,
          type: fileRow.mime_type,
          size: fileRow.size_bytes,
          url: `/api/uploads/${fileRow.id}`,
        }
      : null;

    return {
      id: row.id,
      clinicId: row.clinic_id,
      patientId: row.patient_id,
      doctorUserId: row.doctor_user_id,
      visitDate: row.visit_date,
      disease: row.disease,
      symptoms: row.symptoms,
      vitals,
      notes: row.notes,
      uploadedRx,
      tests: getTests.all(row.id, clinicId).map((t) => ({
        id: t.id,
        name: t.test_name,
        instructions: t.instructions,
        status: t.status,
      })),
      medicines: getMeds.all(row.id, clinicId).map((m) => ({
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

async function handleApiRequest(req, res, { db, uploadsDir }) {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const pathname = url.pathname;
  const method = req.method || 'GET';

  try {
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, { ok: true, service: 'carepulse-api' });
    }

    // ---- Auth Endpoints ----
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
          String(body.specialization || 'General Practice').trim(),
          String(body.regNo || 'REG-NEW').trim(),
          String(body.phone || '').trim(),
          String(body.address || '').trim(),
          plan,
          now
        );

        db.prepare(`
          INSERT INTO users (id, clinic_id, name, email, password_hash, role, created_at)
          VALUES (?, ?, ?, ?, ?, 'admin', ?)
        `).run(userId, clinicId, doctorName, email, hashPassword(password), now);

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
        { 'Set-Cookie': sessionCookieHeader(session.token) }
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
        { 'Set-Cookie': sessionCookieHeader(session.token) }
      );
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      deleteSession(db, req);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookieHeader() });
    }

    // ---- Protected Routes (Require Authenticated Session) ----
    const ctx = getSessionContext(db, req);
    if (!ctx) {
      return sendJson(res, 401, { error: 'Authentication required. Please sign in.' });
    }

    const clinicId = ctx.clinic.id;

    if (pathname === '/api/auth/me' && method === 'GET') {
      return sendJson(res, 200, { user: ctx.user, clinic: ctx.clinic });
    }

    // Clinic Profile & Plan Update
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

    // Clinic Team Members
    if (pathname === '/api/clinic/team' && method === 'GET') {
      const members = db
        .prepare('SELECT id, name, email, role, created_at FROM users WHERE clinic_id = ? ORDER BY created_at ASC')
        .all(clinicId)
        .map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role,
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
        INSERT INTO users (id, clinic_id, name, email, password_hash, role, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(id, clinicId, name, email, hashPassword(password), role, createdAt);

      return sendJson(res, 201, { member: { id, name, email, role, createdAt } });
    }

    // Patients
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
      if (!fullName || !phone) {
        return sendJson(res, 400, { error: 'Patient full name and phone number are required.' });
      }

      const id = uid('pat');
      const createdAt = new Date().toISOString();
      const age = Math.max(0, Math.min(130, Number(body.age) || 0));
      const gender = ['Male', 'Female', 'Other'].includes(body.gender) ? body.gender : 'Other';
      const bloodGroup = String(body.bloodGroup || 'Unknown').trim();
      const allergies = String(body.allergies || 'None known').trim() || 'None known';

      db.prepare(`
        INSERT INTO patients (id, clinic_id, full_name, age, gender, phone, blood_group, allergies, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, clinicId, fullName, age, gender, phone, bloodGroup, allergies, createdAt);

      const row = db.prepare('SELECT * FROM patients WHERE id = ? AND clinic_id = ?').get(id, clinicId);
      return sendJson(res, 201, { patient: mapPatient(row) });
    }

    // Visits / Consultations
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
      const vitals = body.vitals && typeof body.vitals === 'object' ? body.vitals : {};
      const tests = Array.isArray(body.tests) ? body.tests : [];
      const medicines = Array.isArray(body.medicines) ? body.medicines : [];

      db.exec('BEGIN');
      try {
        db.prepare(`
          INSERT INTO visits (id, clinic_id, patient_id, doctor_user_id, visit_date, disease, symptoms, vitals_json, notes, uploaded_rx_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          visitId,
          clinicId,
          patientId,
          ctx.user.id,
          now,
          disease,
          String(body.symptoms || '').trim(),
          JSON.stringify({
            bp: String(vitals.bp || '').trim(),
            temp: String(vitals.temp || '').trim(),
            pulse: String(vitals.pulse || '').trim(),
            spo2: String(vitals.spo2 || '').trim(),
          }),
          String(body.notes || '').trim(),
          uploadedRxId,
          now
        );

        const insertTest = db.prepare(`
          INSERT INTO visit_tests (id, clinic_id, visit_id, test_name, instructions, status)
          VALUES (?, ?, ?, ?, ?, ?)
        `);
        for (const t of tests) {
          const testName = String(t?.name || '').trim();
          if (!testName) continue;
          const status = t.status === 'Completed' ? 'Completed' : 'Ordered';
          insertTest.run(uid('tst'), clinicId, visitId, testName, String(t.instructions || '').trim(), status);
        }

        const insertMed = db.prepare(`
          INSERT INTO visit_medicines (id, clinic_id, visit_id, medicine_name, dosage, frequency, how_to_take, duration, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const m of medicines) {
          const medName = String(m?.name || '').trim();
          if (!medName) continue;
          insertMed.run(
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

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      const savedRow = db.prepare('SELECT * FROM visits WHERE id = ? AND clinic_id = ?').get(visitId, clinicId);
      const [visit] = hydrateVisits(db, clinicId, [savedRow]);
      return sendJson(res, 201, { visit });
    }

    // Toggle Lab Test Status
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

    // Upload Prescription File (Authenticated, Tenant-Scoped)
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

    // Serve Uploaded Prescription (Authenticated & Tenant-Isolated)
    const uploadMatch = pathname.match(/^\/api\/uploads\/([^/]+)$/);
    if (uploadMatch && method === 'GET') {
      const fileId = decodeURIComponent(uploadMatch[1]);
      const fileRow = db
        .prepare('SELECT * FROM uploaded_files WHERE id = ? AND clinic_id = ?')
        .get(fileId, clinicId);

      if (!fileRow) {
        return sendJson(res, 404, { error: 'Prescription file not found.' });
      }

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
      return;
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
