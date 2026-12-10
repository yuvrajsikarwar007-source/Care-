const { uid, findMatchingPatientAccount } = require('../db');
const {
  emitClinicAndLinkedPatient,
  sendJson,
  readJsonBody,
  getReportsForPatientAccount,
  mapPatient,
} = require('./shared');

/**
 * Handles clinic patient registration, lookup, updates, deletions, and linked past reports listing.
 */
async function handlePatientRoutes(req, res, { db, ctx, pathname, method }) {
  const clinicId = ctx.clinic.id;

  if (pathname === '/api/patients' && method === 'GET') {
    const rows = db
      .prepare('SELECT * FROM patients WHERE clinic_id = ? ORDER BY created_at DESC')
      .all(clinicId);
    sendJson(res, 200, { patients: rows.map((r) => mapPatient(r, db)) });
    return true;
  }

  if (pathname === '/api/patients' && method === 'POST') {
    const body = await readJsonBody(req);
    const fullName = String(body.fullName || '').trim();
    const phone = String(body.phone || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    if (!fullName || !phone) {
      sendJson(res, 400, { error: 'Patient full name and phone number are required.' });
      return true;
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
    emitClinicAndLinkedPatient(db, clinicId, matchedAccountId, 'patients');
    sendJson(res, 201, { patient: mapPatient(row, db) });
    return true;
  }

  const patReportsListMatch = pathname.match(/^\/api\/patients\/([^/]+)\/reports$/);
  if (patReportsListMatch && method === 'GET') {
    const patientId = decodeURIComponent(patReportsListMatch[1]);
    const patientRow = db
      .prepare('SELECT id, patient_account_id FROM patients WHERE id = ? AND clinic_id = ?')
      .get(patientId, clinicId);
    if (!patientRow) {
      sendJson(res, 404, { error: 'Patient not found in your clinic workspace.' });
      return true;
    }
    const reports = patientRow.patient_account_id
      ? getReportsForPatientAccount(db, patientRow.patient_account_id, '/api/patient-reports')
      : [];
    sendJson(res, 200, { reports });
    return true;
  }

  const patientMatch = pathname.match(/^\/api\/patients\/([^/]+)$/);
  if (patientMatch && (method === 'PATCH' || method === 'DELETE')) {
    const patientId = decodeURIComponent(patientMatch[1]);
    const existing = db
      .prepare('SELECT * FROM patients WHERE id = ? AND clinic_id = ?')
      .get(patientId, clinicId);
    if (!existing) {
      sendJson(res, 404, { error: 'Patient not found in your clinic workspace.' });
      return true;
    }

    if (method === 'DELETE') {
      if (!['admin', 'doctor'].includes(ctx.user.role)) {
        sendJson(res, 403, { error: 'Only doctors or clinic admins can delete patient records.' });
        return true;
      }
      db.prepare('DELETE FROM patients WHERE id = ? AND clinic_id = ?').run(patientId, clinicId);
      emitClinicAndLinkedPatient(db, clinicId, existing.patient_account_id, 'patients');
      sendJson(res, 200, { ok: true, id: patientId });
      return true;
    }

    const body = await readJsonBody(req);
    const fullName =
      body.fullName !== undefined ? String(body.fullName || '').trim() : existing.full_name;
    const phone = body.phone !== undefined ? String(body.phone || '').trim() : existing.phone;
    if (!fullName || !phone) {
      sendJson(res, 400, { error: 'Patient full name and phone number are required.' });
      return true;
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
    emitClinicAndLinkedPatient(db, clinicId, matchedAccountId || existing.patient_account_id, 'patients');
    sendJson(res, 200, { patient: mapPatient(updated, db) });
    return true;
  }

  return false;
}

module.exports = { handlePatientRoutes };
