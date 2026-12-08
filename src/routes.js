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

const sseChannels = new Map();

function emitSyncEvent(channelKey, payload) {
  const subs = sseChannels.get(channelKey);
  if (!subs || subs.size === 0) return;
  const frame = `event: sync\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of subs) {
    try {
      res.write(frame);
    } catch {
      subs.delete(res);
    }
  }
}

function emitClinicAndLinkedPatient(db, clinicId, patientAccountId, resource) {
  if (clinicId) emitSyncEvent(`clinic:${clinicId}`, { type: 'sync', resource });
  if (patientAccountId) emitSyncEvent(`patient:${patientAccountId}`, { type: 'sync', resource });
}

function emitSyncForClinicPatientId(db, clinicId, patientId, resource) {
  emitSyncEvent(`clinic:${clinicId}`, { type: 'sync', resource });
  if (patientId) {
    const row = db
      .prepare('SELECT patient_account_id FROM patients WHERE id = ? AND clinic_id = ?')
      .get(patientId, clinicId);
    if (row?.patient_account_id) {
      emitSyncEvent(`patient:${row.patient_account_id}`, { type: 'sync', resource });
    }
  }
}

function emitPatientAndLinkedClinics(db, patientAccountId, resource, extraClinicIds = []) {
  emitSyncEvent(`patient:${patientAccountId}`, { type: 'sync', resource });
  const clinicIds = new Set(extraClinicIds.filter(Boolean));
  const rows = db
    .prepare('SELECT DISTINCT clinic_id FROM patients WHERE patient_account_id = ?')
    .all(patientAccountId);
  for (const r of rows) clinicIds.add(r.clinic_id);
  for (const cid of clinicIds) {
    emitSyncEvent(`clinic:${cid}`, { type: 'sync', resource });
  }
}

function openSseStream(req, res, channelKey) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

  if (!sseChannels.has(channelKey)) {
    sseChannels.set(channelKey, new Set());
  }
  const subs = sseChannels.get(channelKey);
  subs.add(res);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(heartbeat);
    subs.delete(res);
    if (subs.size === 0) sseChannels.delete(channelKey);
  };

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      cleanup();
    }
  }, 25000);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  req.on('close', cleanup);
  if (typeof res.on === 'function') {
    res.on('close', cleanup);
  }
}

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

function syncVisitMedicines(db, clinicId, visitId, medicines) {
  const existingRows = db
    .prepare('SELECT id FROM visit_medicines WHERE visit_id = ? AND clinic_id = ?')
    .all(visitId, clinicId);
  const existingIds = new Set(existingRows.map((r) => r.id));
  const keptIds = new Set();

  const updateStmt = db.prepare(`
    UPDATE visit_medicines
    SET medicine_name = ?, dosage = ?, frequency = ?, how_to_take = ?, duration = ?, notes = ?
    WHERE id = ? AND visit_id = ? AND clinic_id = ?
  `);
  const insertStmt = db.prepare(`
    INSERT INTO visit_medicines (id, clinic_id, visit_id, medicine_name, dosage, frequency, how_to_take, duration, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const m of medicines) {
    const medName = String(m?.name || '').trim();
    if (!medName) continue;
    const dosage = String(m.dosage || '1 Dose').trim();
    const frequency = String(m.frequency || '').trim();
    const howToTake = String(m.howToTake || '').trim();
    const duration = String(m.duration || '').trim();
    const notes = String(m.notes || '').trim();
    const candidateId = m?.id ? String(m.id) : '';

    if (candidateId && existingIds.has(candidateId) && !keptIds.has(candidateId)) {
      updateStmt.run(medName, dosage, frequency, howToTake, duration, notes, candidateId, visitId, clinicId);
      keptIds.add(candidateId);
    } else {
      insertStmt.run(uid('med'), clinicId, visitId, medName, dosage, frequency, howToTake, duration, notes);
    }
  }

  const deleteStmt = db.prepare('DELETE FROM visit_medicines WHERE id = ? AND visit_id = ? AND clinic_id = ?');
  for (const oldId of existingIds) {
    if (!keptIds.has(oldId)) {
      deleteStmt.run(oldId, visitId, clinicId);
    }
  }
}

function getVisitAdherenceRows(db, visitId, clinicId) {
  return db
    .prepare(`
      SELECT id, medicine_id, dose_date, dose_slot, taken_at
      FROM medicine_adherence
      WHERE visit_id = ? AND clinic_id = ? AND taken = 1
      ORDER BY dose_date DESC, taken_at DESC
    `)
    .all(visitId, clinicId)
    .map((a) => ({
      id: a.id,
      medicineId: a.medicine_id,
      doseDate: a.dose_date,
      doseSlot: a.dose_slot,
      taken: true,
      takenAt: a.taken_at,
    }));
}

const PAYMENT_METHODS = new Set(['Cash', 'UPI', 'Card', 'Insurance', 'Online']);

function mapVisitInvoice(row) {
  if (!row) return null;
  let testCharges = [];
  try {
    const parsed = JSON.parse(row.test_charges_json || '[]');
    if (Array.isArray(parsed)) {
      testCharges = parsed.map((t) => ({
        testName: String(t?.testName || '').trim(),
        amount: Math.max(0, Number(t?.amount) || 0),
      }));
    }
  } catch {
    testCharges = [];
  }
  const testsTotal = testCharges.reduce((sum, t) => sum + t.amount, 0);
  return {
    id: row.id,
    clinicId: row.clinic_id,
    visitId: row.visit_id,
    patientId: row.patient_id,
    invoiceNumber: row.invoice_number,
    consultationFee: Number(row.consultation_fee) || 0,
    testCharges,
    testsTotal,
    otherCharges: Number(row.other_charges) || 0,
    discount: Number(row.discount) || 0,
    totalAmount: Number(row.total_amount) || 0,
    paymentStatus: row.payment_status === 'Paid' ? 'Paid' : 'Pending',
    paymentMethod: row.payment_method || 'Cash',
    paidAt: row.paid_at || '',
    notes: row.notes || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getVisitInvoice(db, visitId, clinicId) {
  const row = db
    .prepare('SELECT * FROM visit_invoices WHERE visit_id = ? AND clinic_id = ? LIMIT 1')
    .get(visitId, clinicId);
  return mapVisitInvoice(row);
}

function upsertVisitInvoice(db, { clinicId, visitId, patientId, body, partial = false }) {
  const existing = db
    .prepare('SELECT * FROM visit_invoices WHERE visit_id = ? AND clinic_id = ? LIMIT 1')
    .get(visitId, clinicId);
  const existingMapped = mapVisitInvoice(existing);
  const input = body && typeof body === 'object' ? body : {};

  const consultationFee =
    input.consultationFee !== undefined
      ? Math.max(0, Number(input.consultationFee) || 0)
      : existingMapped?.consultationFee || 0;

  let testCharges = existingMapped?.testCharges || [];
  if (Array.isArray(input.testCharges)) {
    testCharges = input.testCharges
      .map((t) => ({
        testName: String(t?.testName || t?.name || '').trim(),
        amount: Math.max(0, Number(t?.amount) || 0),
      }))
      .filter((t) => t.testName);
  }

  const otherCharges =
    input.otherCharges !== undefined
      ? Math.max(0, Number(input.otherCharges) || 0)
      : existingMapped?.otherCharges || 0;
  const discount =
    input.discount !== undefined
      ? Math.max(0, Number(input.discount) || 0)
      : existingMapped?.discount || 0;

  const testsTotal = testCharges.reduce((sum, t) => sum + t.amount, 0);
  const totalAmount = Math.max(
    0,
    Number((consultationFee + testsTotal + otherCharges - discount).toFixed(2))
  );

  let paymentStatus;
  if (input.paymentStatus !== undefined) {
    paymentStatus = input.paymentStatus === 'Paid' ? 'Paid' : 'Pending';
  } else if (partial && existingMapped) {
    paymentStatus = existingMapped.paymentStatus === 'Paid' ? 'Pending' : 'Paid';
  } else {
    paymentStatus = existingMapped?.paymentStatus || 'Pending';
  }

  const paymentMethod =
    input.paymentMethod !== undefined && PAYMENT_METHODS.has(input.paymentMethod)
      ? input.paymentMethod
      : existingMapped?.paymentMethod || 'Cash';

  const now = new Date().toISOString();
  const paidAt =
    paymentStatus === 'Paid'
      ? input.paidAt || existingMapped?.paidAt || now
      : '';
  const notes =
    input.notes !== undefined
      ? String(input.notes || '').trim()
      : existingMapped?.notes || '';

  const invoiceId = existing?.id || uid('inv');
  const invoiceNumber =
    existing?.invoice_number ||
    `INV-${new Date().getFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`;
  const createdAt = existing?.created_at || now;

  db.prepare(`
    INSERT INTO visit_invoices (
      id, clinic_id, visit_id, patient_id, invoice_number, consultation_fee, test_charges_json,
      other_charges, discount, total_amount, payment_status, payment_method, paid_at, notes, created_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(visit_id) DO UPDATE SET
      consultation_fee = excluded.consultation_fee,
      test_charges_json = excluded.test_charges_json,
      other_charges = excluded.other_charges,
      discount = excluded.discount,
      total_amount = excluded.total_amount,
      payment_status = excluded.payment_status,
      payment_method = excluded.payment_method,
      paid_at = excluded.paid_at,
      notes = excluded.notes,
      updated_at = excluded.updated_at
  `).run(
    invoiceId,
    clinicId,
    visitId,
    patientId,
    invoiceNumber,
    consultationFee,
    JSON.stringify(testCharges),
    otherCharges,
    discount,
    totalAmount,
    paymentStatus,
    paymentMethod,
    paidAt,
    notes,
    createdAt,
    now
  );

  return getVisitInvoice(db, visitId, clinicId);
}

function getVisitMessageRows(db, visitId, clinicId) {
  return db
    .prepare(`
      SELECT id, visit_id, sender_role, sender_id, sender_name, message, created_at
      FROM visit_messages
      WHERE visit_id = ? AND clinic_id = ?
      ORDER BY created_at ASC
    `)
    .all(visitId, clinicId)
    .map((m) => ({
      id: m.id,
      visitId: m.visit_id,
      senderRole: m.sender_role,
      senderId: m.sender_id,
      senderName: m.sender_name,
      message: m.message,
      createdAt: m.created_at,
    }));
}

const APPOINTMENT_STATUSES = new Set([
  'Requested',
  'Confirmed',
  'Checked In',
  'In Consultation',
  'Completed',
  'Cancelled',
]);

function nextDailyQueueNumber(db, clinicId, isoTimestamp) {
  const dayKey = String(isoTimestamp || new Date().toISOString()).slice(0, 10);
  const row = db
    .prepare(
      'SELECT COALESCE(MAX(queue_number), 0) AS max_q FROM appointments WHERE clinic_id = ? AND substr(requested_at, 1, 10) = ?'
    )
    .get(clinicId, dayKey);
  return (row?.max_q || 0) + 1;
}

function hydrateAppointments(db, rows) {
  if (rows.length === 0) return [];
  const getClinic = db.prepare(
    'SELECT id, name, type, doctor_name, specialization, phone, address FROM clinics WHERE id = ?'
  );
  const getPatient = db.prepare(
    'SELECT id, full_name, age, gender, phone, email, blood_group, allergies FROM patients WHERE id = ?'
  );
  const getDoctor = db.prepare('SELECT id, name, specialization FROM users WHERE id = ?');
  const getVisit = db.prepare('SELECT id, disease, next_appointment_at FROM visits WHERE id = ?');

  return rows.map((r) => {
    const clinicRow = getClinic.get(r.clinic_id);
    const patRow = r.patient_id ? getPatient.get(r.patient_id) : null;
    const docRow = r.doctor_user_id ? getDoctor.get(r.doctor_user_id) : null;
    const visitRow = r.visit_id ? getVisit.get(r.visit_id) : null;

    return {
      id: r.id,
      clinicId: r.clinic_id,
      patientId: r.patient_id || null,
      patientAccountId: r.patient_account_id || null,
      visitId: r.visit_id || null,
      doctorUserId: r.doctor_user_id || null,
      requestType: r.request_type,
      requestedAt: r.requested_at,
      reason: r.reason || '',
      status: r.status,
      queueNumber: r.queue_number ?? null,
      clinicNotes: r.clinic_notes || '',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      patient: patRow
        ? {
            id: patRow.id,
            fullName: patRow.full_name,
            age: patRow.age,
            gender: patRow.gender,
            phone: patRow.phone,
            email: patRow.email || '',
            bloodGroup: patRow.blood_group,
            allergies: patRow.allergies,
          }
        : null,
      clinic: clinicRow
        ? {
            id: clinicRow.id,
            name: clinicRow.name,
            type: clinicRow.type,
            doctorName: docRow?.name || clinicRow.doctor_name,
            specialization: docRow?.specialization || clinicRow.specialization,
            phone: clinicRow.phone,
            address: clinicRow.address,
          }
        : null,
      visit: visitRow
        ? {
            id: visitRow.id,
            disease: visitRow.disease,
            nextAppointmentAt: visitRow.next_appointment_at || '',
          }
        : null,
    };
  });
}

function listAvailableClinics(db) {
  return db
    .prepare('SELECT id, name, type, doctor_name, specialization, phone, address FROM clinics ORDER BY name ASC')
    .all()
    .map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      doctorName: c.doctor_name,
      specialization: c.specialization,
      phone: c.phone,
      address: c.address,
    }));
}

function getPatientAppointments(db, patientAccountId, linkedPatients) {
  if (linkedPatients.length === 0) {
    const rows = db
      .prepare('SELECT * FROM appointments WHERE patient_account_id = ? ORDER BY requested_at DESC')
      .all(patientAccountId);
    return hydrateAppointments(db, rows);
  }
  const placeholders = linkedPatients.map(() => '?').join(',');
  const patientIds = linkedPatients.map((p) => p.id);
  const rows = db
    .prepare(
      `SELECT * FROM appointments WHERE patient_account_id = ? OR patient_id IN (${placeholders}) ORDER BY requested_at DESC`
    )
    .all(patientAccountId, ...patientIds);
  return hydrateAppointments(db, rows);
}

function findOrCreateClinicPatientForAccount(db, clinicId, acc) {
  linkPatientRecordsToAccount(db, acc);
  const existing = db
    .prepare('SELECT * FROM patients WHERE clinic_id = ? AND patient_account_id = ? LIMIT 1')
    .get(clinicId, acc.id);
  if (existing) return existing;

  const id = uid('pat');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO patients (id, clinic_id, full_name, age, gender, phone, email, blood_group, allergies, patient_account_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    clinicId,
    acc.fullName,
    Number(acc.age) || 0,
    ['Male', 'Female', 'Other'].includes(acc.gender) ? acc.gender : 'Other',
    acc.phone,
    String(acc.email || '').toLowerCase(),
    acc.bloodGroup || 'Unknown',
    'None known',
    acc.id,
    now
  );
  return db.prepare('SELECT * FROM patients WHERE id = ?').get(id);
}

const REPORT_CATEGORIES = new Set([
  'Lab Report',
  'Prior Prescription',
  'Imaging / Scan',
  'Discharge Summary',
  'Other',
]);

function saveUploadedBase64File({ uploadsDir, subdir, prefix, name, type, dataUrl }) {
  const originalName = path.basename(String(name || 'document').trim()) || 'document';
  const mimeType = String(type || '').trim();

  if (!ALLOWED_UPLOAD_TYPES.has(mimeType)) {
    throw Object.assign(new Error('Unsupported file type. Upload PNG, JPG, WEBP, or PDF.'), { status: 400 });
  }

  const rawData = String(dataUrl || '');
  const base64Part = rawData.includes(',') ? rawData.split(',')[1] : rawData;
  if (!base64Part) {
    throw Object.assign(new Error('Missing file payload.'), { status: 400 });
  }

  const fileBuffer = Buffer.from(base64Part, 'base64');
  if (fileBuffer.length === 0 || fileBuffer.length > MAX_UPLOAD_BYTES) {
    throw Object.assign(new Error('File must be between 1 byte and 8 MB.'), { status: 400 });
  }

  const extMap = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'application/pdf': '.pdf',
  };
  const fileId = uid(prefix);
  const targetDir = path.join(uploadsDir, subdir);
  fs.mkdirSync(targetDir, { recursive: true });

  const storedFilename = `${fileId}${extMap[mimeType] || ''}`;
  const relPath = path.join(subdir, storedFilename);
  const absPath = path.join(uploadsDir, relPath);
  fs.writeFileSync(absPath, fileBuffer);

  return {
    fileId,
    originalName,
    mimeType,
    sizeBytes: fileBuffer.length,
    relPath,
  };
}

function getReportsForPatientAccount(db, patientAccountId, urlBase = '/api/patient-reports') {
  if (!patientAccountId) return [];
  return db
    .prepare('SELECT * FROM patient_reports WHERE patient_account_id = ? ORDER BY created_at DESC')
    .all(patientAccountId)
    .map((r) => ({
      id: r.id,
      patientAccountId: r.patient_account_id,
      title: r.title,
      category: r.category,
      reportDate: r.report_date || '',
      notes: r.notes || '',
      name: r.original_name,
      type: r.mime_type,
      size: r.size_bytes,
      url: `${urlBase}/${r.id}`,
      createdAt: r.created_at,
    }));
}

function mapPatient(row, db = null, reportBase = '/api/patient-reports') {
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
    pastReports:
      db && row.patient_account_id
        ? getReportsForPatientAccount(db, row.patient_account_id, reportBase)
        : [],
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
      adherence: getVisitAdherenceRows(db, row.id, rowClinicId),
      messages: getVisitMessageRows(db, row.id, rowClinicId),
      invoice: getVisitInvoice(db, row.id, rowClinicId),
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

      if (pathname === '/api/patient/events' && method === 'GET') {
        openSseStream(req, res, `patient:${acc.id}`);
        return;
      }

      if (pathname === '/api/patient/clinics' && method === 'GET') {
        return sendJson(res, 200, { clinics: listAvailableClinics(db) });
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
          return sendJson(res, 200, {
            patientAccount: acc,
            linkedRecords: [],
            visits: [],
            doctorsMet: [],
            upcomingAppointments: [],
            appointments,
            availableClinics,
            pastReports,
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
            clinicId: v.clinicId,
            appointmentAt: v.nextAppointmentAt,
            notes: v.nextAppointmentNotes,
            disease: v.disease,
            doctor: v.doctor,
          }))
          .sort((a, b) => new Date(a.appointmentAt) - new Date(b.appointmentAt));

        return sendJson(res, 200, {
          patientAccount: acc,
          linkedRecords: linkedPatients.map((p) => mapPatient(p)),
          visits,
          doctorsMet: Array.from(doctorMap.values()),
          upcomingAppointments,
          appointments,
          availableClinics,
          pastReports,
        });
      }

      if (pathname === '/api/patient/appointments' && method === 'POST') {
        const body = await readJsonBody(req);
        let clinicId = String(body.clinicId || '').trim();
        const requestedAtRaw = String(body.requestedAt || '').trim();
        const reason = String(body.reason || '').trim();
        const requestType = body.requestType === 'Reschedule' ? 'Reschedule' : 'Booking';
        const visitId = body.visitId ? String(body.visitId).trim() : null;

        if (!requestedAtRaw || Number.isNaN(new Date(requestedAtRaw).getTime())) {
          return sendJson(res, 400, { error: 'Valid preferred appointment date & time is required.' });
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
            return sendJson(res, 404, { error: 'Related visit not found for your patient account.' });
          }
          if (!clinicId) clinicId = visitRow.clinic_id;
        }

        if (!clinicId) {
          return sendJson(res, 400, { error: 'Clinic selection is required.' });
        }
        const clinicRow = db.prepare('SELECT id FROM clinics WHERE id = ?').get(clinicId);
        if (!clinicRow) {
          return sendJson(res, 404, { error: 'Selected clinic not found.' });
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
        return sendJson(res, 201, { appointment });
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
          return sendJson(res, 404, { error: 'Appointment request not found.' });
        }
        if (row.status === 'Completed' || row.status === 'Cancelled') {
          return sendJson(res, 400, { error: `Cannot cancel an appointment that is already ${row.status}.` });
        }

        const now = new Date().toISOString();
        db.prepare("UPDATE appointments SET status = 'Cancelled', updated_at = ? WHERE id = ?").run(now, apptId);
        const updated = db.prepare('SELECT * FROM appointments WHERE id = ?').get(apptId);
        const [appointment] = hydrateAppointments(db, [updated]);
        emitPatientAndLinkedClinics(db, acc.id, 'appointments', [row.clinic_id]);
        return sendJson(res, 200, { appointment });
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
          return sendJson(res, 404, { error: 'Visit not found for your patient account.' });
        }

        const body = await readJsonBody(req);
        const medicineId = String(body.medicineId || '').trim();
        const doseDate = String(body.doseDate || '').trim();
        const doseSlot = String(body.doseSlot || '').trim();

        if (!medicineId || !/^\d{4}-\d{2}-\d{2}$/.test(doseDate) || !doseSlot) {
          return sendJson(res, 400, {
            error: 'medicineId, doseDate (YYYY-MM-DD), and doseSlot are required.',
          });
        }

        const medRow = db
          .prepare('SELECT id FROM visit_medicines WHERE id = ? AND visit_id = ? AND clinic_id = ?')
          .get(medicineId, visitId, visitRow.clinic_id);
        if (!medRow) {
          return sendJson(res, 404, { error: 'Prescribed medicine not found on this visit.' });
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
        return sendJson(res, 200, {
          visitId,
          medicineId,
          doseDate,
          doseSlot,
          taken: nextTaken,
          takenAt,
          adherence,
        });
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
          return sendJson(res, 404, { error: 'Visit not found for your patient account.' });
        }

        const body = await readJsonBody(req);
        const messageText = String(body.message || '').trim().slice(0, 2000);
        if (!messageText) {
          return sendJson(res, 400, { error: 'Message cannot be empty.' });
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
        return sendJson(res, 201, { message: savedMessage, messages });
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
        return sendJson(res, 201, {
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
      }

      const patReportMatch = pathname.match(/^\/api\/patient\/reports\/([^/]+)$/);
      if (patReportMatch && (method === 'GET' || method === 'DELETE')) {
        const reportId = decodeURIComponent(patReportMatch[1]);
        const row = db
          .prepare('SELECT * FROM patient_reports WHERE id = ? AND patient_account_id = ?')
          .get(reportId, acc.id);
        if (!row) {
          return sendJson(res, 404, { error: 'Past report not found.' });
        }
        if (method === 'DELETE') {
          db.prepare('DELETE FROM patient_reports WHERE id = ? AND patient_account_id = ?').run(reportId, acc.id);
          const absPath = path.resolve(uploadsDir, row.storage_path);
          if (absPath.startsWith(path.resolve(uploadsDir)) && fs.existsSync(absPath)) {
            fs.unlinkSync(absPath);
          }
          emitPatientAndLinkedClinics(db, acc.id, 'reports');
          return sendJson(res, 200, { ok: true, id: reportId });
        }
        return serveFileFromDisk(res, row, uploadsDir);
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

    if (pathname === '/api/events' && method === 'GET') {
      openSseStream(req, res, `clinic:${clinicId}`);
      return;
    }

    if (pathname === '/api/clinic' && method === 'PATCH') {
      if (ctx.user.role !== 'admin') {
        return sendJson(res, 403, { error: 'Only clinic admins can update clinic settings or SaaS plan.' });
      }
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
      return sendJson(res, 200, { patients: rows.map((r) => mapPatient(r, db)) });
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
      emitClinicAndLinkedPatient(db, clinicId, matchedAccountId, 'patients');
      return sendJson(res, 201, { patient: mapPatient(row, db) });
    }

    const patReportsListMatch = pathname.match(/^\/api\/patients\/([^/]+)\/reports$/);
    if (patReportsListMatch && method === 'GET') {
      const patientId = decodeURIComponent(patReportsListMatch[1]);
      const patientRow = db
        .prepare('SELECT id, patient_account_id FROM patients WHERE id = ? AND clinic_id = ?')
        .get(patientId, clinicId);
      if (!patientRow) {
        return sendJson(res, 404, { error: 'Patient not found in your clinic workspace.' });
      }
      const reports = patientRow.patient_account_id
        ? getReportsForPatientAccount(db, patientRow.patient_account_id, '/api/patient-reports')
        : [];
      return sendJson(res, 200, { reports });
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
        if (!['admin', 'doctor'].includes(ctx.user.role)) {
          return sendJson(res, 403, { error: 'Only doctors or clinic admins can delete patient records.' });
        }
        db.prepare('DELETE FROM patients WHERE id = ? AND clinic_id = ?').run(patientId, clinicId);
        emitClinicAndLinkedPatient(db, clinicId, existing.patient_account_id, 'patients');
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
      emitClinicAndLinkedPatient(db, clinicId, matchedAccountId || existing.patient_account_id, 'patients');
      return sendJson(res, 200, { patient: mapPatient(updated, db) });
    }

    if (pathname === '/api/visits' && method === 'GET') {
      const visitRows = db
        .prepare('SELECT * FROM visits WHERE clinic_id = ? ORDER BY visit_date DESC')
        .all(clinicId);
      return sendJson(res, 200, { visits: hydrateVisits(db, clinicId, visitRows) });
    }

    if (pathname === '/api/visits' && method === 'POST') {
      if (!['admin', 'doctor'].includes(ctx.user.role)) {
        return sendJson(res, 403, { error: 'Only doctors or clinic admins can create clinical consultations.' });
      }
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
      return sendJson(res, 201, { visit });
    }

    const visitVitalsMatch = pathname.match(/^\/api\/visits\/([^/]+)\/vitals$/);
    if (visitVitalsMatch && (method === 'PATCH' || method === 'PUT')) {
      const visitId = decodeURIComponent(visitVitalsMatch[1]);
      const existing = db
        .prepare('SELECT id, patient_id FROM visits WHERE id = ? AND clinic_id = ?')
        .get(visitId, clinicId);
      if (!existing) {
        return sendJson(res, 404, { error: 'Consultation visit not found in your clinic workspace.' });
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
      return sendJson(res, 200, { visit });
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
        if (!['admin', 'doctor'].includes(ctx.user.role)) {
          return sendJson(res, 403, { error: 'Only doctors or clinic admins can delete consultations.' });
        }
        db.prepare('DELETE FROM visits WHERE id = ? AND clinic_id = ?').run(visitId, clinicId);
        emitSyncForClinicPatientId(db, clinicId, existing.patient_id, 'visits');
        return sendJson(res, 200, { ok: true, id: visitId });
      }

      const body = await readJsonBody(req);
      if (ctx.user.role === 'staff') {
        const clinicalKeys = [
          'disease',
          'symptoms',
          'notes',
          'nextAppointmentAt',
          'nextAppointmentNotes',
          'uploadedRxId',
          'tests',
          'medicines',
        ];
        if (clinicalKeys.some((k) => body[k] !== undefined)) {
          return sendJson(res, 403, {
            error: 'Staff can only enter vitals and billing. Only doctors or admins can edit diagnoses or prescriptions.',
          });
        }
      }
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
      return sendJson(res, 200, { visit });
    }

    const visitMessageMatch = pathname.match(/^\/api\/visits\/([^/]+)\/messages$/);
    if (visitMessageMatch && method === 'POST') {
      if (!['admin', 'doctor'].includes(ctx.user.role)) {
        return sendJson(res, 403, { error: 'Only doctors or clinic admins can reply to clinical Q&A.' });
      }
      const visitId = decodeURIComponent(visitMessageMatch[1]);
      const visitRow = db
        .prepare('SELECT id, patient_id FROM visits WHERE id = ? AND clinic_id = ?')
        .get(visitId, clinicId);
      if (!visitRow) {
        return sendJson(res, 404, { error: 'Consultation visit not found in your clinic workspace.' });
      }

      const body = await readJsonBody(req);
      const messageText = String(body.message || '').trim().slice(0, 2000);
      if (!messageText) {
        return sendJson(res, 400, { error: 'Message cannot be empty.' });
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
      return sendJson(res, 201, { message: savedMessage, messages });
    }

    const visitInvoiceMatch = pathname.match(/^\/api\/visits\/([^/]+)\/invoice$/);
    if (visitInvoiceMatch && (method === 'PUT' || method === 'PATCH')) {
      const visitId = decodeURIComponent(visitInvoiceMatch[1]);
      const visitRow = db
        .prepare('SELECT id, patient_id FROM visits WHERE id = ? AND clinic_id = ?')
        .get(visitId, clinicId);
      if (!visitRow) {
        return sendJson(res, 404, { error: 'Consultation visit not found in your clinic workspace.' });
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
      return sendJson(res, 200, { invoice });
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
      const visitOwner = db.prepare('SELECT patient_id FROM visits WHERE id = ? AND clinic_id = ?').get(visitId, clinicId);
      emitSyncForClinicPatientId(db, clinicId, visitOwner?.patient_id, 'tests');
      return sendJson(res, 200, { id: testId, status: nextStatus });
    }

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
      return sendJson(res, 200, { appointments: hydrateAppointments(db, rows) });
    }

    if (pathname === '/api/appointments' && method === 'POST') {
      const body = await readJsonBody(req);
      const patientId = String(body.patientId || '').trim();
      if (!patientId) {
        return sendJson(res, 400, { error: 'Patient is required.' });
      }
      const patientRow = db
        .prepare('SELECT id, patient_account_id FROM patients WHERE id = ? AND clinic_id = ?')
        .get(patientId, clinicId);
      if (!patientRow) {
        return sendJson(res, 404, { error: 'Patient not found in your clinic workspace.' });
      }

      const rawDate = String(body.requestedAt || new Date().toISOString()).trim();
      if (Number.isNaN(new Date(rawDate).getTime())) {
        return sendJson(res, 400, { error: 'Invalid appointment date & time.' });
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
      return sendJson(res, 201, { appointment });
    }

    const apptMatch = pathname.match(/^\/api\/appointments\/([^/]+)$/);
    if (apptMatch && (method === 'PATCH' || method === 'DELETE')) {
      const apptId = decodeURIComponent(apptMatch[1]);
      const existing = db
        .prepare('SELECT * FROM appointments WHERE id = ? AND clinic_id = ?')
        .get(apptId, clinicId);
      if (!existing) {
        return sendJson(res, 404, { error: 'Appointment not found in your clinic workspace.' });
      }

      if (method === 'DELETE') {
        db.prepare('DELETE FROM appointments WHERE id = ? AND clinic_id = ?').run(apptId, clinicId);
        emitClinicAndLinkedPatient(db, clinicId, existing.patient_account_id, 'appointments');
        return sendJson(res, 200, { ok: true, id: apptId });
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
          return sendJson(res, 400, { error: 'Invalid appointment date & time.' });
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

        // If confirming a patient's reschedule request linked to a visit, sync the visit's next_appointment_at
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
      return sendJson(res, 200, { appointment });
    }

    if (pathname === '/api/uploads' && method === 'POST') {
      if (!['admin', 'doctor'].includes(ctx.user.role)) {
        return sendJson(res, 403, { error: 'Only doctors or clinic admins can upload clinic prescriptions.' });
      }
      const body = await readJsonBody(req);
      const saved = saveUploadedBase64File({
        uploadsDir,
        subdir: clinicId,
        prefix: 'rx',
        name: body.name || 'prescription',
        type: body.type,
        dataUrl: body.dataUrl,
      });

      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO uploaded_files (id, clinic_id, original_name, mime_type, size_bytes, storage_path, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(saved.fileId, clinicId, saved.originalName, saved.mimeType, saved.sizeBytes, saved.relPath, createdAt);

      return sendJson(res, 201, {
        file: {
          id: saved.fileId,
          name: saved.originalName,
          type: saved.mimeType,
          size: saved.sizeBytes,
          url: `/api/uploads/${saved.fileId}`,
        },
      });
    }

    const docPatientReportMatch = pathname.match(/^\/api\/patient-reports\/([^/]+)$/);
    if (docPatientReportMatch && method === 'GET') {
      const reportId = decodeURIComponent(docPatientReportMatch[1]);
      const row = db
        .prepare(`
          SELECT pr.*
          FROM patient_reports pr
          JOIN patients p ON p.patient_account_id = pr.patient_account_id
          WHERE pr.id = ? AND p.clinic_id = ?
          LIMIT 1
        `)
        .get(reportId, clinicId);

      if (!row) {
        return sendJson(res, 404, { error: 'Patient report not found.' });
      }
      return serveFileFromDisk(res, row, uploadsDir);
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
