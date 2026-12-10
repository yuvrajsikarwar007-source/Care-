const { uid } = require('../db');
const {
  APPOINTMENT_STATUSES,
  emitClinicAndLinkedPatient,
  sendJson,
  readJsonBody,
  nextDailyQueueNumber,
  hydrateAppointments,
} = require('./shared');

/**
 * Handles clinic queue check-ins, walk-ins, and appointment booking approvals.
 */
async function handleAppointmentRoutes(req, res, { db, ctx, pathname, method }) {
  const clinicId = ctx.clinic.id;

  if (pathname === '/api/appointments' && method === 'GET') {
    const rows = db
      .prepare(`
        SELECT * FROM appointments
        WHERE clinic_id = ?
        ORDER BY
          CASE status
            WHEN 'In Consultation' THEN 1
            WHEN 'Checked In' THEN 2
            WHEN 'Requested' THEN 3
            WHEN 'Confirmed' THEN 4
            WHEN 'Completed' THEN 5
            ELSE 6
          END,
          COALESCE(queue_number, 999999) ASC,
          requested_at ASC
      `)
      .all(clinicId);
    sendJson(res, 200, { appointments: hydrateAppointments(db, rows) });
    return true;
  }

  if (pathname === '/api/appointments' && method === 'POST') {
    const body = await readJsonBody(req);
    const patientId = String(body.patientId || '').trim();
    if (!patientId) {
      sendJson(res, 400, { error: 'Patient is required.' });
      return true;
    }
    const patientRow = db
      .prepare('SELECT id, patient_account_id FROM patients WHERE id = ? AND clinic_id = ?')
      .get(patientId, clinicId);
    if (!patientRow) {
      sendJson(res, 404, { error: 'Patient not found in your clinic workspace.' });
      return true;
    }

    const rawDate = String(body.requestedAt || new Date().toISOString()).trim();
    if (Number.isNaN(new Date(rawDate).getTime())) {
      sendJson(res, 400, { error: 'Invalid appointment date & time.' });
      return true;
    }
    const requestedAt = new Date(rawDate).toISOString();
    const status = APPOINTMENT_STATUSES.has(body.status) ? body.status : 'Confirmed';
    const requestType = ['Booking', 'Reschedule', 'Walk-in', 'Confirmed'].includes(body.requestType)
      ? body.requestType
      : status === 'Checked In'
      ? 'Walk-in'
      : 'Confirmed';
    const reason = String(body.reason || '').trim();
    const clinicNotes = String(body.clinicNotes || '').trim();
    const queueNumber = status === 'Checked In' ? nextDailyQueueNumber(db, clinicId, requestedAt) : null;
    const apptId = uid('appt');
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO appointments (
        id, clinic_id, patient_id, patient_account_id, visit_id, doctor_user_id,
        request_type, requested_at, reason, status, queue_number, clinic_notes, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      apptId,
      clinicId,
      patientRow.id,
      patientRow.patient_account_id || null,
      ctx.user.id,
      requestType,
      requestedAt,
      reason,
      status,
      queueNumber,
      clinicNotes,
      now,
      now
    );

    const created = db.prepare('SELECT * FROM appointments WHERE id = ? AND clinic_id = ?').get(apptId, clinicId);
    const [appointment] = hydrateAppointments(db, [created]);
    emitClinicAndLinkedPatient(db, clinicId, patientRow.patient_account_id, 'appointments');
    sendJson(res, 201, { appointment });
    return true;
  }

  const apptMatch = pathname.match(/^\/api\/appointments\/([^/]+)$/);
  if (apptMatch && (method === 'PATCH' || method === 'DELETE')) {
    const apptId = decodeURIComponent(apptMatch[1]);
    const existing = db
      .prepare('SELECT * FROM appointments WHERE id = ? AND clinic_id = ?')
      .get(apptId, clinicId);
    if (!existing) {
      sendJson(res, 404, { error: 'Appointment not found in your clinic workspace.' });
      return true;
    }

    if (method === 'DELETE') {
      db.prepare('DELETE FROM appointments WHERE id = ? AND clinic_id = ?').run(apptId, clinicId);
      emitClinicAndLinkedPatient(db, clinicId, existing.patient_account_id, 'appointments');
      sendJson(res, 200, { ok: true, id: apptId });
      return true;
    }

    const body = await readJsonBody(req);
    const nextStatus =
      body.status !== undefined
        ? APPOINTMENT_STATUSES.has(body.status)
          ? body.status
          : existing.status
        : existing.status;

    let nextRequestedAt = existing.requested_at;
    if (body.requestedAt !== undefined) {
      const raw = String(body.requestedAt || '').trim();
      if (!raw || Number.isNaN(new Date(raw).getTime())) {
        sendJson(res, 400, { error: 'Invalid appointment date & time.' });
        return true;
      }
      nextRequestedAt = new Date(raw).toISOString();
    }

    const nextReason = body.reason !== undefined ? String(body.reason || '').trim() : existing.reason;
    const nextClinicNotes =
      body.clinicNotes !== undefined ? String(body.clinicNotes || '').trim() : existing.clinic_notes;
    const nextDoctorUserId =
      body.doctorUserId !== undefined ? body.doctorUserId || null : existing.doctor_user_id || ctx.user.id;

    let nextQueueNumber = existing.queue_number;
    if (nextStatus === 'Checked In' && !nextQueueNumber) {
      nextQueueNumber = nextDailyQueueNumber(db, clinicId, nextRequestedAt);
    }

    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
      db.prepare(`
        UPDATE appointments
        SET status = ?, requested_at = ?, reason = ?, clinic_notes = ?,
            doctor_user_id = ?, queue_number = ?, updated_at = ?
        WHERE id = ? AND clinic_id = ?
      `).run(
        nextStatus,
        nextRequestedAt,
        nextReason,
        nextClinicNotes,
        nextDoctorUserId,
        nextQueueNumber,
        now,
        apptId,
        clinicId
      );

      // If confirming a patient's reschedule request linked to a visit, sync next_appointment_at
      if (nextStatus === 'Confirmed' && existing.visit_id) {
        if (nextClinicNotes) {
          db.prepare(
            'UPDATE visits SET next_appointment_at = ?, next_appointment_notes = ? WHERE id = ? AND clinic_id = ?'
          ).run(nextRequestedAt, nextClinicNotes, existing.visit_id, clinicId);
        } else {
          db.prepare('UPDATE visits SET next_appointment_at = ? WHERE id = ? AND clinic_id = ?').run(
            nextRequestedAt,
            existing.visit_id,
            clinicId
          );
        }
      }

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const updated = db.prepare('SELECT * FROM appointments WHERE id = ? AND clinic_id = ?').get(apptId, clinicId);
    const [appointment] = hydrateAppointments(db, [updated]);
    emitClinicAndLinkedPatient(db, clinicId, existing.patient_account_id, 'appointments');
    sendJson(res, 200, { appointment });
    return true;
  }

  return false;
}

module.exports = { handleAppointmentRoutes };
