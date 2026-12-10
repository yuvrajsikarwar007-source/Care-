const fs = require('node:fs');
const path = require('node:path');
const { uid, linkPatientRecordsToAccount } = require('../db');
const { getPatientSessionContext } = require('../auth');
const {
  REPORT_CATEGORIES,
  emitPatientAndLinkedClinics,
  openSseStream,
  sendJson,
  readJsonBody,
  getVisitAdherenceRows,
  getVisitMessageRows,
  hydrateAppointments,
  listAvailableClinics,
  getPatientAppointments,
  findOrCreateClinicPatientForAccount,
  saveUploadedBase64File,
  getReportsForPatientAccount,
  mapPatient,
  hydrateVisits,
  serveFileFromDisk,
} = require('./shared');

/**
 * Handles all authenticated Patient Portal API endpoints under /api/patient/.
 */
async function handlePatientPortalRoutes(req, res, { db, uploadsDir, pathname, method }) {
  const pCtx = getPatientSessionContext(db, req);
  if (!pCtx) {
    sendJson(res, 401, { error: 'Patient sign in required.' });
    return true;
  }
  const acc = pCtx.patientAccount;

  if (pathname === '/api/patient/me' && method === 'GET') {
    sendJson(res, 200, { patientAccount: acc });
    return true;
  }

  if (pathname === '/api/patient/events' && method === 'GET') {
    openSseStream(req, res, `patient:${acc.id}`);
    return true;
  }

  if (pathname === '/api/patient/clinics' && method === 'GET') {
    sendJson(res, 200, { clinics: listAvailableClinics(db) });
    return true;
  }

  if (pathname === '/api/patient/dashboard' && method === 'GET') {
    linkPatientRecordsToAccount(db, acc);
    const linkedPatients = db
      .prepare('SELECT * FROM patients WHERE patient_account_id = ?')
      .all(acc.id);
    const availableClinics = listAvailableClinics(db);
    const appointments = getPatientAppointments(db, acc.id, linkedPatients);
    const pastReports = getReportsForPatientAccount(db, acc.id, '/api/patient/reports');

    if (linkedPatients.length === 0) {
      sendJson(res, 200, {
        patientAccount: acc,
        linkedRecords: [],
        visits: [],
        doctorsMet: [],
        upcomingAppointments: [],
        appointments,
        availableClinics,
        pastReports,
      });
      return true;
    }

    const placeholders = linkedPatients.map(() => '?').join(',');
    const patientIds = linkedPatients.map((p) => p.id);
    const visitRows = db
      .prepare(`SELECT * FROM visits WHERE patient_id IN (${placeholders}) ORDER BY visit_date DESC`)
      .all(...patientIds);

    const visits = hydrateVisits(db, null, visitRows, '/api/patient/uploads');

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
        clinicId: v.clinicId,
        appointmentAt: v.nextAppointmentAt,
        notes: v.nextAppointmentNotes,
        disease: v.disease,
        doctor: v.doctor,
      }))
      .sort((a, b) => new Date(a.appointmentAt) - new Date(b.appointmentAt));

    sendJson(res, 200, {
      patientAccount: acc,
      linkedRecords: linkedPatients.map((p) => mapPatient(p)),
      visits,
      doctorsMet: Array.from(doctorMap.values()),
      upcomingAppointments,
      appointments,
      availableClinics,
      pastReports,
    });
    return true;
  }

  if (pathname === '/api/patient/appointments' && method === 'POST') {
    const body = await readJsonBody(req);
    let clinicId = String(body.clinicId || '').trim();
    const requestedAtRaw = String(body.requestedAt || '').trim();
    const reason = String(body.reason || '').trim();
    const requestType = body.requestType === 'Reschedule' ? 'Reschedule' : 'Booking';
    const visitId = body.visitId ? String(body.visitId).trim() : null;

    if (!requestedAtRaw || Number.isNaN(new Date(requestedAtRaw).getTime())) {
      sendJson(res, 400, { error: 'Valid preferred appointment date & time is required.' });
      return true;
    }
    const requestedAt = new Date(requestedAtRaw).toISOString();

    if (visitId) {
      const visitRow = db
        .prepare(`
          SELECT v.id, v.clinic_id
          FROM visits v
          JOIN patients p ON p.id = v.patient_id
          WHERE v.id = ? AND p.patient_account_id = ?
          LIMIT 1
        `)
        .get(visitId, acc.id);
      if (!visitRow) {
        sendJson(res, 404, { error: 'Related visit not found for your patient account.' });
        return true;
      }
      if (!clinicId) clinicId = visitRow.clinic_id;
    }

    if (!clinicId) {
      sendJson(res, 400, { error: 'Clinic selection is required.' });
      return true;
    }
    const clinicRow = db.prepare('SELECT id FROM clinics WHERE id = ?').get(clinicId);
    if (!clinicRow) {
      sendJson(res, 404, { error: 'Selected clinic not found.' });
      return true;
    }

    const patientRow = findOrCreateClinicPatientForAccount(db, clinicId, acc);
    const apptId = uid('appt');
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO appointments (
        id, clinic_id, patient_id, patient_account_id, visit_id, doctor_user_id,
        request_type, requested_at, reason, status, queue_number, clinic_notes, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, 'Requested', NULL, '', ?, ?)
    `).run(apptId, clinicId, patientRow.id, acc.id, visitId, requestType, requestedAt, reason, now, now);

    const created = db.prepare('SELECT * FROM appointments WHERE id = ?').get(apptId);
    const [appointment] = hydrateAppointments(db, [created]);
    emitPatientAndLinkedClinics(db, acc.id, 'appointments', [clinicId]);
    sendJson(res, 201, { appointment });
    return true;
  }

  const patApptCancelMatch = pathname.match(/^\/api\/patient\/appointments\/([^/]+)\/cancel$/);
  if (patApptCancelMatch && method === 'POST') {
    const apptId = decodeURIComponent(patApptCancelMatch[1]);
    const row = db
      .prepare(`
        SELECT a.*
        FROM appointments a
        LEFT JOIN patients p ON p.id = a.patient_id
        WHERE a.id = ? AND (a.patient_account_id = ? OR p.patient_account_id = ?)
        LIMIT 1
      `)
      .get(apptId, acc.id, acc.id);

    if (!row) {
      sendJson(res, 404, { error: 'Appointment request not found.' });
      return true;
    }
    if (row.status === 'Completed' || row.status === 'Cancelled') {
      sendJson(res, 400, { error: `Cannot cancel an appointment that is already ${row.status}.` });
      return true;
    }

    const now = new Date().toISOString();
    db.prepare("UPDATE appointments SET status = 'Cancelled', updated_at = ? WHERE id = ?").run(now, apptId);
    const updated = db.prepare('SELECT * FROM appointments WHERE id = ?').get(apptId);
    const [appointment] = hydrateAppointments(db, [updated]);
    emitPatientAndLinkedClinics(db, acc.id, 'appointments', [row.clinic_id]);
    sendJson(res, 200, { appointment });
    return true;
  }

  const patAdherenceMatch = pathname.match(/^\/api\/patient\/visits\/([^/]+)\/adherence$/);
  if (patAdherenceMatch && method === 'POST') {
    const visitId = decodeURIComponent(patAdherenceMatch[1]);
    const visitRow = db
      .prepare(`
        SELECT v.id, v.clinic_id
        FROM visits v
        JOIN patients p ON p.id = v.patient_id
        WHERE v.id = ? AND p.patient_account_id = ?
        LIMIT 1
      `)
      .get(visitId, acc.id);

    if (!visitRow) {
      sendJson(res, 404, { error: 'Visit not found for your patient account.' });
      return true;
    }

    const body = await readJsonBody(req);
    const medicineId = String(body.medicineId || '').trim();
    const doseDate = String(body.doseDate || '').trim();
    const doseSlot = String(body.doseSlot || '').trim();

    if (!medicineId || !/^\d{4}-\d{2}-\d{2}$/.test(doseDate) || !doseSlot) {
      sendJson(res, 400, {
        error: 'medicineId, doseDate (YYYY-MM-DD), and doseSlot are required.',
      });
      return true;
    }

    const medRow = db
      .prepare('SELECT id FROM visit_medicines WHERE id = ? AND visit_id = ? AND clinic_id = ?')
      .get(medicineId, visitId, visitRow.clinic_id);
    if (!medRow) {
      sendJson(res, 404, { error: 'Prescribed medicine not found on this visit.' });
      return true;
    }

    const existing = db
      .prepare(
        'SELECT id, taken FROM medicine_adherence WHERE visit_id = ? AND medicine_id = ? AND dose_date = ? AND dose_slot = ?'
      )
      .get(visitId, medicineId, doseDate, doseSlot);

    const nextTaken =
      typeof body.taken === 'boolean' ? body.taken : !(existing && existing.taken === 1);
    const takenAt = new Date().toISOString();

    db.prepare(`
      INSERT INTO medicine_adherence (
        id, clinic_id, visit_id, medicine_id, dose_date, dose_slot, taken, taken_at, updated_by_account_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(visit_id, medicine_id, dose_date, dose_slot) DO UPDATE SET
        taken = excluded.taken,
        taken_at = excluded.taken_at,
        updated_by_account_id = excluded.updated_by_account_id
    `).run(
      uid('adh'),
      visitRow.clinic_id,
      visitId,
      medicineId,
      doseDate,
      doseSlot,
      nextTaken ? 1 : 0,
      takenAt,
      acc.id
    );

    const adherence = getVisitAdherenceRows(db, visitId, visitRow.clinic_id);
    emitPatientAndLinkedClinics(db, acc.id, 'adherence', [visitRow.clinic_id]);
    sendJson(res, 200, {
      visitId,
      medicineId,
      doseDate,
      doseSlot,
      taken: nextTaken,
      takenAt,
      adherence,
    });
    return true;
  }

  const patMessageMatch = pathname.match(/^\/api\/patient\/visits\/([^/]+)\/messages$/);
  if (patMessageMatch && method === 'POST') {
    const visitId = decodeURIComponent(patMessageMatch[1]);
    const visitRow = db
      .prepare(`
        SELECT v.id, v.clinic_id
        FROM visits v
        JOIN patients p ON p.id = v.patient_id
        WHERE v.id = ? AND p.patient_account_id = ?
        LIMIT 1
      `)
      .get(visitId, acc.id);

    if (!visitRow) {
      sendJson(res, 404, { error: 'Visit not found for your patient account.' });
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
      VALUES (?, ?, ?, 'patient', ?, ?, ?, ?)
    `).run(msgId, visitRow.clinic_id, visitId, acc.id, acc.fullName, messageText, createdAt);

    const messages = getVisitMessageRows(db, visitId, visitRow.clinic_id);
    const savedMessage = messages[messages.length - 1];
    emitPatientAndLinkedClinics(db, acc.id, 'messages', [visitRow.clinic_id]);
    sendJson(res, 201, { message: savedMessage, messages });
    return true;
  }

  if (pathname === '/api/patient/reports' && method === 'POST') {
    const body = await readJsonBody(req);
    const saved = saveUploadedBase64File({
      uploadsDir,
      subdir: path.join('patient_reports', acc.id),
      prefix: 'prep',
      name: body.name,
      type: body.type,
      dataUrl: body.dataUrl,
    });
    const title = String(body.title || saved.originalName).trim() || saved.originalName;
    const category = REPORT_CATEGORIES.has(body.category) ? body.category : 'Lab Report';
    const reportDate = String(body.reportDate || '').trim();
    const notes = String(body.notes || '').trim();
    const createdAt = new Date().toISOString();

    db.prepare(`
      INSERT INTO patient_reports (
        id, patient_account_id, title, category, report_date, notes,
        original_name, mime_type, size_bytes, storage_path, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      saved.fileId,
      acc.id,
      title,
      category,
      reportDate,
      notes,
      saved.originalName,
      saved.mimeType,
      saved.sizeBytes,
      saved.relPath,
      createdAt
    );

    emitPatientAndLinkedClinics(db, acc.id, 'reports');
    sendJson(res, 201, {
      report: {
        id: saved.fileId,
        patientAccountId: acc.id,
        title,
        category,
        reportDate,
        notes,
        name: saved.originalName,
        type: saved.mimeType,
        size: saved.sizeBytes,
        url: `/api/patient/reports/${saved.fileId}`,
        createdAt,
      },
    });
    return true;
  }

  const patReportMatch = pathname.match(/^\/api\/patient\/reports\/([^/]+)$/);
  if (patReportMatch && (method === 'GET' || method === 'DELETE')) {
    const reportId = decodeURIComponent(patReportMatch[1]);
    const row = db
      .prepare('SELECT * FROM patient_reports WHERE id = ? AND patient_account_id = ?')
      .get(reportId, acc.id);
    if (!row) {
      sendJson(res, 404, { error: 'Past report not found.' });
      return true;
    }
    if (method === 'DELETE') {
      db.prepare('DELETE FROM patient_reports WHERE id = ? AND patient_account_id = ?').run(reportId, acc.id);
      const absPath = path.resolve(uploadsDir, row.storage_path);
      if (absPath.startsWith(path.resolve(uploadsDir)) && fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
      }
      emitPatientAndLinkedClinics(db, acc.id, 'reports');
      sendJson(res, 200, { ok: true, id: reportId });
      return true;
    }
    serveFileFromDisk(res, row, uploadsDir);
    return true;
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
      sendJson(res, 404, { error: 'Prescription file not found.' });
      return true;
    }
    serveFileFromDisk(res, row, uploadsDir);
    return true;
  }

  sendJson(res, 404, { error: 'Patient API endpoint not found.' });
  return true;
}

module.exports = { handlePatientPortalRoutes };
