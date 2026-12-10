const fs = require('node:fs');
const path = require('node:path');
const { uid, linkPatientRecordsToAccount } = require('../db');

const ALLOWED_UPLOAD_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_JSON_BYTES = 12 * 1024 * 1024;

const PAYMENT_METHODS = new Set(['Cash', 'UPI', 'Card', 'Insurance', 'Online']);

const APPOINTMENT_STATUSES = new Set([
  'Requested',
  'Confirmed',
  'Checked In',
  'In Consultation',
  'Completed',
  'Cancelled',
]);

const REPORT_CATEGORIES = new Set([
  'Lab Report',
  'Prior Prescription',
  'Imaging / Scan',
  'Discharge Summary',
  'Other',
]);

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

module.exports = {
  ALLOWED_UPLOAD_TYPES,
  MAX_UPLOAD_BYTES,
  MAX_JSON_BYTES,
  APPOINTMENT_STATUSES,
  REPORT_CATEGORIES,
  emitSyncEvent,
  emitClinicAndLinkedPatient,
  emitSyncForClinicPatientId,
  emitPatientAndLinkedClinics,
  openSseStream,
  sendJson,
  readJsonBody,
  normalizeVitals,
  insertVisitTests,
  insertVisitMedicines,
  syncVisitMedicines,
  getVisitAdherenceRows,
  getVisitInvoice,
  upsertVisitInvoice,
  getVisitMessageRows,
  nextDailyQueueNumber,
  hydrateAppointments,
  listAvailableClinics,
  getPatientAppointments,
  findOrCreateClinicPatientForAccount,
  saveUploadedBase64File,
  getReportsForPatientAccount,
  mapPatient,
  hydrateVisits,
  serveFileFromDisk,
};
