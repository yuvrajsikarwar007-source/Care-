const { hashPassword, uid, linkPatientRecordsToAccount } = require('../db');
const {
  verifyPassword,
  createSession,
  deleteSession,
  createPatientSession,
  deletePatientSession,
  sessionCookieHeader,
  clearSessionCookieHeader,
  patientCookieHeader,
  clearPatientCookieHeader,
} = require('../auth');
const { sendJson, readJsonBody } = require('./shared');

/**
 * Handles public health check as well as patient & clinic auth endpoints.
 */
async function handleAuthRoutes(req, res, { db, pathname, method }) {
  if (pathname === '/api/health' && method === 'GET') {
    sendJson(res, 200, { ok: true, service: 'carepulse-api' });
    return true;
  }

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
      sendJson(res, 400, {
        error: 'Full name, email, phone number, and a password (min 6 chars) are required.',
      });
      return true;
    }

    const existing = db.prepare('SELECT id FROM patient_accounts WHERE email = ?').get(email);
    if (existing) {
      sendJson(res, 409, { error: 'A patient account with this email already exists.' });
      return true;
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
    sendJson(
      res,
      201,
      { patientAccount },
      { 'Set-Cookie': [patientCookieHeader(session.token), clearSessionCookieHeader()] }
    );
    return true;
  }

  if (pathname === '/api/patient/auth/login' && method === 'POST') {
    const body = await readJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    const acc = db.prepare('SELECT * FROM patient_accounts WHERE email = ?').get(email);
    if (!acc || !verifyPassword(password, acc.password_hash)) {
      sendJson(res, 401, { error: 'Invalid patient email or password.' });
      return true;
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
    sendJson(
      res,
      200,
      { patientAccount },
      { 'Set-Cookie': [patientCookieHeader(session.token), clearSessionCookieHeader()] }
    );
    return true;
  }

  if (pathname === '/api/patient/auth/logout' && method === 'POST') {
    deletePatientSession(db, req);
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearPatientCookieHeader() });
    return true;
  }

  if (pathname === '/api/auth/register' && method === 'POST') {
    const body = await readJsonBody(req);
    const clinicName = String(body.clinicName || '').trim();
    const doctorName = String(body.doctorName || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!clinicName || !doctorName || !email || password.length < 6) {
      sendJson(res, 400, {
        error: 'Clinic name, doctor name, email, and a password (min 6 chars) are required.',
      });
      return true;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      sendJson(res, 409, { error: 'An account with this email already exists.' });
      return true;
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
    sendJson(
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
    return true;
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const body = await readJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    const userRow = db
      .prepare('SELECT id, clinic_id, name, email, password_hash, role FROM users WHERE email = ?')
      .get(email);

    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      sendJson(res, 401, { error: 'Invalid email or password.' });
      return true;
    }

    const clinicRow = db.prepare('SELECT * FROM clinics WHERE id = ?').get(userRow.clinic_id);
    if (!clinicRow) {
      sendJson(res, 404, { error: 'Workspace not found.' });
      return true;
    }

    const session = createSession(db, userRow.id, userRow.clinic_id);
    sendJson(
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
    return true;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    deleteSession(db, req);
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookieHeader() });
    return true;
  }

  return false;
}

module.exports = { handleAuthRoutes };
