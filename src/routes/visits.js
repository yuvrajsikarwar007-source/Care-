const { uid } = require('../db');
const {
  emitSyncForClinicPatientId,
  sendJson,
  readJsonBody,
  normalizeVitals,
  insertVisitTests,
  insertVisitMedicines,
  syncVisitMedicines,
  upsertVisitInvoice,
  getVisitMessageRows,
  hydrateVisits,
} = require('./shared');

const STAFF_BLOCKED_VISIT_FIELDS = [
  'disease',
  'symptoms',
  'notes',
  'nextAppointmentAt',
  'nextAppointmentNotes',
  'uploadedRxId',
  'tests',
  'medicines',
];

/**
 * Handles consultations, vitals updates, lab test toggles, follow-up Q&A messages, and visit billing.
 */
async function handleVisitRoutes(req, res, { db, ctx, pathname, method }) {
  const clinicId = ctx.clinic.id;

  if (pathname === '/api/visits' && method === 'GET') {
    const visitRows = db
      .prepare('SELECT * FROM visits WHERE clinic_id = ? ORDER BY visit_date DESC')
      .all(clinicId);
    sendJson(res, 200, { visits: hydrateVisits(db, clinicId, visitRows) });
    return true;
  }

  if (pathname === '/api/visits' && method === 'POST') {
    if (!['admin', 'doctor'].includes(ctx.user.role)) {
      sendJson(res, 403, { error: 'Only doctors or clinic admins can create clinical consultations.' });
      return true;
    }
    const body = await readJsonBody(req);
    const patientId = String(body.patientId || '').trim();
    const disease = String(body.disease || '').trim();

    if (!patientId || !disease) {
      sendJson(res, 400, { error: 'Patient and disease/diagnosis are required.' });
      return true;
    }

    const patientRow = db
      .prepare('SELECT id FROM patients WHERE id = ? AND clinic_id = ?')
      .get(patientId, clinicId);
    if (!patientRow) {
      sendJson(res, 404, { error: 'Patient not found in your clinic workspace.' });
      return true;
    }

    let uploadedRxId = null;
    if (body.uploadedRxId) {
      const fileRow = db
        .prepare('SELECT id FROM uploaded_files WHERE id = ? AND clinic_id = ?')
        .get(String(body.uploadedRxId), clinicId);
      if (!fileRow) {
        sendJson(res, 404, { error: 'Uploaded prescription file not found in your clinic.' });
        return true;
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
      if (body.invoice && typeof body.invoice === 'object') {
        upsertVisitInvoice(db, {
          clinicId,
          visitId,
          patientId,
          body: body.invoice,
        });
      }

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const savedRow = db.prepare('SELECT * FROM visits WHERE id = ? AND clinic_id = ?').get(visitId, clinicId);
    const [visit] = hydrateVisits(db, clinicId, [savedRow]);
    emitSyncForClinicPatientId(db, clinicId, patientId, 'visits');
    sendJson(res, 201, { visit });
    return true;
  }

  const visitVitalsMatch = pathname.match(/^\/api\/visits\/([^/]+)\/vitals$/);
  if (visitVitalsMatch && (method === 'PATCH' || method === 'PUT')) {
    const visitId = decodeURIComponent(visitVitalsMatch[1]);
    const existing = db
      .prepare('SELECT id, patient_id FROM visits WHERE id = ? AND clinic_id = ?')
      .get(visitId, clinicId);
    if (!existing) {
      sendJson(res, 404, { error: 'Consultation visit not found in your clinic workspace.' });
      return true;
    }
    const body = await readJsonBody(req);
    const rawVitals = body.vitals !== undefined ? body.vitals : body;
    const vitals = normalizeVitals(rawVitals);
    db.prepare('UPDATE visits SET vitals_json = ? WHERE id = ? AND clinic_id = ?').run(
      JSON.stringify(vitals),
      visitId,
      clinicId
    );
    const updatedRow = db.prepare('SELECT * FROM visits WHERE id = ? AND clinic_id = ?').get(visitId, clinicId);
    const [visit] = hydrateVisits(db, clinicId, [updatedRow]);
    emitSyncForClinicPatientId(db, clinicId, existing.patient_id, 'visits');
    sendJson(res, 200, { visit });
    return true;
  }

  const visitMatch = pathname.match(/^\/api\/visits\/([^/]+)$/);
  if (visitMatch && (method === 'PATCH' || method === 'DELETE')) {
    const visitId = decodeURIComponent(visitMatch[1]);
    const existing = db
      .prepare('SELECT * FROM visits WHERE id = ? AND clinic_id = ?')
      .get(visitId, clinicId);
    if (!existing) {
      sendJson(res, 404, { error: 'Consultation visit not found in your clinic workspace.' });
      return true;
    }

    if (method === 'DELETE') {
      if (!['admin', 'doctor'].includes(ctx.user.role)) {
        sendJson(res, 403, { error: 'Only doctors or clinic admins can delete consultations.' });
        return true;
      }
      db.prepare('DELETE FROM visits WHERE id = ? AND clinic_id = ?').run(visitId, clinicId);
      emitSyncForClinicPatientId(db, clinicId, existing.patient_id, 'visits');
      sendJson(res, 200, { ok: true, id: visitId });
      return true;
    }

    const body = await readJsonBody(req);
    if (ctx.user.role === 'staff' && STAFF_BLOCKED_VISIT_FIELDS.some((k) => body[k] !== undefined)) {
      sendJson(res, 403, {
        error: 'Staff can only enter vitals and billing. Only doctors or admins can edit diagnoses or prescriptions.',
      });
      return true;
    }

    const disease =
      body.disease !== undefined ? String(body.disease || '').trim() : existing.disease;
    if (!disease) {
      sendJson(res, 400, { error: 'Disease/diagnosis cannot be empty.' });
      return true;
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
          sendJson(res, 404, { error: 'Uploaded prescription file not found in your clinic.' });
          return true;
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
        syncVisitMedicines(db, clinicId, visitId, body.medicines);
      }

      if (body.invoice && typeof body.invoice === 'object') {
        upsertVisitInvoice(db, {
          clinicId,
          visitId,
          patientId: existing.patient_id,
          body: body.invoice,
        });
      }

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const updatedRow = db.prepare('SELECT * FROM visits WHERE id = ? AND clinic_id = ?').get(visitId, clinicId);
    const [visit] = hydrateVisits(db, clinicId, [updatedRow]);
    emitSyncForClinicPatientId(db, clinicId, existing.patient_id, 'visits');
    sendJson(res, 200, { visit });
    return true;
  }

  const visitMessageMatch = pathname.match(/^\/api\/visits\/([^/]+)\/messages$/);
  if (visitMessageMatch && method === 'POST') {
    if (!['admin', 'doctor'].includes(ctx.user.role)) {
      sendJson(res, 403, { error: 'Only doctors or clinic admins can reply to clinical Q&A.' });
      return true;
    }
    const visitId = decodeURIComponent(visitMessageMatch[1]);
    const visitRow = db
      .prepare('SELECT id, patient_id FROM visits WHERE id = ? AND clinic_id = ?')
      .get(visitId, clinicId);
    if (!visitRow) {
      sendJson(res, 404, { error: 'Consultation visit not found in your clinic workspace.' });
      return true;
    }

    const body = await readJsonBody(req);
    const messageText = String(body.message || '').trim().slice(0, 2000);
    if (!messageText) {
      sendJson(res, 400, { error: 'Message cannot be empty.' });
      return true;
    }

    const msgId = uid('vmsg');
    const createdAt = new Date().toISOString();
    db.prepare(`
      INSERT INTO visit_messages (id, clinic_id, visit_id, sender_role, sender_id, sender_name, message, created_at)
      VALUES (?, ?, ?, 'doctor', ?, ?, ?, ?)
    `).run(msgId, clinicId, visitId, ctx.user.id, ctx.user.name, messageText, createdAt);

    const messages = getVisitMessageRows(db, visitId, clinicId);
    const savedMessage = messages[messages.length - 1];
    emitSyncForClinicPatientId(db, clinicId, visitRow.patient_id, 'messages');
    sendJson(res, 201, { message: savedMessage, messages });
    return true;
  }

  const visitInvoiceMatch = pathname.match(/^\/api\/visits\/([^/]+)\/invoice$/);
  if (visitInvoiceMatch && (method === 'PUT' || method === 'PATCH')) {
    const visitId = decodeURIComponent(visitInvoiceMatch[1]);
    const visitRow = db
      .prepare('SELECT id, patient_id FROM visits WHERE id = ? AND clinic_id = ?')
      .get(visitId, clinicId);
    if (!visitRow) {
      sendJson(res, 404, { error: 'Consultation visit not found in your clinic workspace.' });
      return true;
    }

    const body = await readJsonBody(req);
    const invoice = upsertVisitInvoice(db, {
      clinicId,
      visitId,
      patientId: visitRow.patient_id,
      body,
      partial: method === 'PATCH',
    });
    emitSyncForClinicPatientId(db, clinicId, visitRow.patient_id, 'invoices');
    sendJson(res, 200, { invoice });
    return true;
  }

  const testMatch = pathname.match(/^\/api\/visits\/([^/]+)\/tests\/([^/]+)$/);
  if (testMatch && method === 'PATCH') {
    const visitId = decodeURIComponent(testMatch[1]);
    const testId = decodeURIComponent(testMatch[2]);
    const row = db
      .prepare('SELECT id, status FROM visit_tests WHERE id = ? AND visit_id = ? AND clinic_id = ?')
      .get(testId, visitId, clinicId);
    if (!row) {
      sendJson(res, 404, { error: 'Lab test not found.' });
      return true;
    }
    const nextStatus = row.status === 'Completed' ? 'Ordered' : 'Completed';
    db.prepare('UPDATE visit_tests SET status = ? WHERE id = ? AND clinic_id = ?').run(nextStatus, testId, clinicId);
    const visitOwner = db.prepare('SELECT patient_id FROM visits WHERE id = ? AND clinic_id = ?').get(visitId, clinicId);
    emitSyncForClinicPatientId(db, clinicId, visitOwner?.patient_id, 'tests');
    sendJson(res, 200, { id: testId, status: nextStatus });
    return true;
  }

  return false;
}

module.exports = { handleVisitRoutes };
