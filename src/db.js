const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function uid(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function normalizePhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length > 10) return digits.slice(-10);
  return digits;
}

function ensureColumn(db, tableName, columnName, columnDef) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
  if (!cols.some((c) => c.name === columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDef};`);
  }
}

function createDatabase(dbPath = path.join(DATA_DIR, 'carepulse.db')) {
  ensureDirs();
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS clinics (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'Clinic',
      doctor_name TEXT NOT NULL,
      specialization TEXT NOT NULL DEFAULT '',
      reg_no TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      plan TEXT NOT NULL DEFAULT 'Starter',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'doctor',
      specialization TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS patient_accounts (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      phone TEXT NOT NULL,
      age INTEGER NOT NULL DEFAULT 0,
      gender TEXT NOT NULL DEFAULT 'Other',
      blood_group TEXT NOT NULL DEFAULT 'Unknown',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS patient_sessions (
      token_hash TEXT PRIMARY KEY,
      patient_account_id TEXT NOT NULL REFERENCES patient_accounts(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS patients (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      age INTEGER NOT NULL DEFAULT 0,
      gender TEXT NOT NULL DEFAULT 'Other',
      phone TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      blood_group TEXT NOT NULL DEFAULT 'Unknown',
      allergies TEXT NOT NULL DEFAULT 'None known',
      patient_account_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS uploaded_files (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      storage_path TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS patient_reports (
      id TEXT PRIMARY KEY,
      patient_account_id TEXT NOT NULL REFERENCES patient_accounts(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Lab Report',
      report_date TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      storage_path TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS visits (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      doctor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      visit_date TEXT NOT NULL,
      disease TEXT NOT NULL,
      symptoms TEXT NOT NULL DEFAULT '',
      vitals_json TEXT NOT NULL DEFAULT '{}',
      notes TEXT NOT NULL DEFAULT '',
      next_appointment_at TEXT NOT NULL DEFAULT '',
      next_appointment_notes TEXT NOT NULL DEFAULT '',
      uploaded_rx_id TEXT REFERENCES uploaded_files(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS visit_tests (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      visit_id TEXT NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
      test_name TEXT NOT NULL,
      instructions TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Ordered'
    );

    CREATE TABLE IF NOT EXISTS visit_medicines (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      visit_id TEXT NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
      medicine_name TEXT NOT NULL,
      dosage TEXT NOT NULL DEFAULT '',
      frequency TEXT NOT NULL DEFAULT '',
      how_to_take TEXT NOT NULL DEFAULT '',
      duration TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS medicine_adherence (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      visit_id TEXT NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
      medicine_id TEXT NOT NULL REFERENCES visit_medicines(id) ON DELETE CASCADE,
      dose_date TEXT NOT NULL,
      dose_slot TEXT NOT NULL,
      taken INTEGER NOT NULL DEFAULT 1,
      taken_at TEXT NOT NULL,
      updated_by_account_id TEXT,
      UNIQUE(visit_id, medicine_id, dose_date, dose_slot)
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      patient_id TEXT REFERENCES patients(id) ON DELETE SET NULL,
      patient_account_id TEXT REFERENCES patient_accounts(id) ON DELETE SET NULL,
      visit_id TEXT REFERENCES visits(id) ON DELETE SET NULL,
      doctor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      request_type TEXT NOT NULL DEFAULT 'Booking',
      requested_at TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Requested',
      queue_number INTEGER,
      clinic_notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS visit_messages (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      visit_id TEXT NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
      sender_role TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS visit_invoices (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      visit_id TEXT NOT NULL UNIQUE REFERENCES visits(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      invoice_number TEXT NOT NULL,
      consultation_fee REAL NOT NULL DEFAULT 0,
      test_charges_json TEXT NOT NULL DEFAULT '[]',
      other_charges REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'Pending',
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      paid_at TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Safe migrations for existing carepulse.db files
  ensureColumn(db, 'users', 'specialization', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'patients', 'email', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'patients', 'patient_account_id', 'TEXT');
  ensureColumn(db, 'visits', 'next_appointment_at', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'visits', 'next_appointment_notes', "TEXT NOT NULL DEFAULT ''");

  seedIfEmpty(db);
  seedPatientDemoData(db);
  return db;
}

function seedIfEmpty(db) {
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM clinics').get();
  if (countRow && countRow.cnt > 0) return;

  const now = new Date();
  const isoDaysOffset = (days, hour = 10, minute = 30) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(hour, minute, 0, 0);
    return d.toISOString();
  };

  const insertClinic = db.prepare(`
    INSERT INTO clinics (id, name, type, doctor_name, specialization, reg_no, phone, address, plan, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertUser = db.prepare(`
    INSERT INTO users (id, clinic_id, name, email, password_hash, role, specialization, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertPatient = db.prepare(`
    INSERT INTO patients (id, clinic_id, full_name, age, gender, phone, email, blood_group, allergies, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertVisit = db.prepare(`
    INSERT INTO visits (
      id, clinic_id, patient_id, doctor_user_id, visit_date, disease, symptoms,
      vitals_json, notes, next_appointment_at, next_appointment_notes, uploaded_rx_id, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertTest = db.prepare(`
    INSERT INTO visit_tests (id, clinic_id, visit_id, test_name, instructions, status)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertMed = db.prepare(`
    INSERT INTO visit_medicines (id, clinic_id, visit_id, medicine_name, dosage, frequency, how_to_take, duration, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN');
  try {
    insertClinic.run(
      'clinic_citycare',
      'CityCare Multispecialty Clinic',
      'Clinic',
      'Dr. Aarav Mehta, MD',
      'Internal Medicine & Diabetology',
      'MCI-48291',
      '+91 98201 44510',
      '24 MG Road, Indiranagar, Bengaluru',
      'Pro',
      isoDaysOffset(-30)
    );
    insertUser.run(
      'usr_aarav',
      'clinic_citycare',
      'Dr. Aarav Mehta, MD',
      'aarav@citycare.demo',
      hashPassword('demo1234'),
      'admin',
      'Internal Medicine & Diabetology',
      isoDaysOffset(-30)
    );

    insertClinic.run(
      'clinic_sunrise',
      'Sunrise General Hospital',
      'Hospital',
      'Dr. Priya Nair, MBBS, MS',
      'General Medicine & Outpatient Care',
      'KMC-71904',
      '+91 98450 11239',
      '108 Lakeview Avenue, Kochi',
      'Enterprise',
      isoDaysOffset(-25)
    );
    insertUser.run(
      'usr_priya',
      'clinic_sunrise',
      'Dr. Priya Nair, MBBS, MS',
      'priya@sunrise.demo',
      hashPassword('demo1234'),
      'admin',
      'General Medicine & Outpatient Care',
      isoDaysOffset(-25)
    );

    insertPatient.run(
      'pat_rohan',
      'clinic_citycare',
      'Rohan Kulkarni',
      34,
      'Male',
      '+91 98111 23456',
      'rohan@patient.demo',
      'B+',
      'Penicillin',
      isoDaysOffset(-14)
    );
    insertPatient.run(
      'pat_ananya',
      'clinic_citycare',
      'Ananya Verma',
      52,
      'Female',
      '+91 98222 67890',
      'ananya@patient.demo',
      'O+',
      'None known',
      isoDaysOffset(-7)
    );
    insertPatient.run(
      'pat_vikram',
      'clinic_sunrise',
      'Vikram Menon',
      41,
      'Male',
      '+91 99001 55443',
      '',
      'A+',
      'Sulfa drugs',
      isoDaysOffset(-3)
    );

    insertVisit.run(
      'vis_1',
      'clinic_citycare',
      'pat_rohan',
      'usr_aarav',
      isoDaysOffset(0, 10, 30),
      'Viral Fever & Throat Irritation',
      'High fever (101.4°F) for 2 days, body ache, mild sore throat',
      JSON.stringify({ bp: '118/78', temp: '101.4°F', pulse: '94 bpm', spo2: '98%' }),
      'Advise adequate oral hydration and rest for 3 days. Review if fever persists beyond 72 hours.',
      isoDaysOffset(5, 10, 30),
      'Bring CBC & Dengue NS1 test reports for follow-up review',
      null,
      isoDaysOffset(0, 10, 30)
    );
    insertTest.run('tst_1', 'clinic_citycare', 'vis_1', 'Complete Blood Count (CBC)', 'Check platelet & WBC count', 'Ordered');
    insertTest.run('tst_2', 'clinic_citycare', 'vis_1', 'Dengue NS1 Antigen', 'If fever continues > 48h', 'Ordered');
    insertMed.run('med_1', 'clinic_citycare', 'vis_1', 'Paracetamol 500mg', '1 Tablet', '1-0-1 (Morning & Night)', 'After Food', '5 days', 'Take afternoon dose if temp > 100.5°F');
    insertMed.run('med_2', 'clinic_citycare', 'vis_1', 'Cetirizine 10mg', '1 Tablet', '0-0-1 (Night Only)', 'At Bedtime', '5 days', 'For throat irritation & congestion');

    insertVisit.run(
      'vis_2',
      'clinic_citycare',
      'pat_ananya',
      'usr_aarav',
      isoDaysOffset(-2, 11, 30),
      'Type 2 Diabetes Mellitus (Follow-up)',
      'Routine quarterly follow-up, mild fatigue',
      JSON.stringify({ bp: '132/84', temp: '98.4°F', pulse: '76 bpm', spo2: '99%' }),
      'Continue low-glycemic diet and 30 mins brisk walking daily.',
      isoDaysOffset(28, 11, 0),
      'Quarterly diabetes & lipid profile review',
      null,
      isoDaysOffset(-2, 11, 30)
    );
    insertTest.run('tst_3', 'clinic_citycare', 'vis_2', 'HbA1c', 'Anytime sample', 'Completed');
    insertTest.run('tst_4', 'clinic_citycare', 'vis_2', 'Fasting Blood Glucose', '10–12 hours overnight fasting', 'Completed');
    insertTest.run('tst_5', 'clinic_citycare', 'vis_2', 'Lipid Profile', '12 hours fasting', 'Ordered');
    insertMed.run('med_3', 'clinic_citycare', 'vis_2', 'Metformin 500mg', '1 Tablet', '1-0-1 (Morning & Night)', 'After Food', '30 days', 'Do not skip meals after taking tablet');
    insertMed.run('med_4', 'clinic_citycare', 'vis_2', 'Pantoprazole 40mg', '1 Tablet', '1-0-0 (Morning Only)', 'Before Breakfast (Empty Stomach)', '14 days', 'Take 30 mins before breakfast');

    insertVisit.run(
      'vis_3',
      'clinic_sunrise',
      'pat_vikram',
      'usr_priya',
      isoDaysOffset(-1, 9, 30),
      'Acute Gastritis',
      'Epigastric burning pain after spicy meals, nausea',
      JSON.stringify({ bp: '120/80', temp: '98.6°F', pulse: '80 bpm', spo2: '99%' }),
      'Avoid oily/spicy food, caffeine, and late-night dinners for 2 weeks.',
      isoDaysOffset(14, 9, 45),
      'Check symptom relief & LFT report',
      null,
      isoDaysOffset(-1, 9, 30)
    );
    insertTest.run('tst_6', 'clinic_sunrise', 'vis_3', 'Liver Function Test (LFT)', 'Morning sample preferred', 'Ordered');
    insertMed.run('med_5', 'clinic_sunrise', 'vis_3', 'Pantoprazole 40mg', '1 Tablet', '1-0-0 (Morning Only)', 'Before Breakfast (Empty Stomach)', '14 days', 'Take 30 mins before eating');

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function seedPatientDemoData(db) {
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM patient_accounts').get();
  const futureDays = (days, hour = 10, minute = 30) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(hour, minute, 0, 0);
    return d.toISOString();
  };

  if (!countRow || countRow.cnt === 0) {
    const now = new Date().toISOString();
    const insertPatAcc = db.prepare(`
      INSERT INTO patient_accounts (id, full_name, email, password_hash, phone, age, gender, blood_group, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertPatAcc.run(
      'pacc_rohan',
      'Rohan Kulkarni',
      'rohan@patient.demo',
      hashPassword('demo1234'),
      '+91 98111 23456',
      34,
      'Male',
      'B+',
      now
    );
    insertPatAcc.run(
      'pacc_ananya',
      'Ananya Verma',
      'ananya@patient.demo',
      hashPassword('demo1234'),
      '+91 98222 67890',
      52,
      'Female',
      'O+',
      now
    );

    db.prepare(`UPDATE patients SET email = ?, patient_account_id = ? WHERE id = 'pat_rohan'`)
      .run('rohan@patient.demo', 'pacc_rohan');
    db.prepare(`UPDATE patients SET email = ?, patient_account_id = ? WHERE id = 'pat_ananya'`)
      .run('ananya@patient.demo', 'pacc_ananya');
  }

  // Ensure existing seeded visits have upcoming appointments populated after migration
  db.prepare(`
    UPDATE visits
    SET next_appointment_at = ?, next_appointment_notes = ?
    WHERE id = 'vis_1' AND (next_appointment_at IS NULL OR next_appointment_at = '')
  `).run(futureDays(5, 10, 30), 'Bring CBC & Dengue NS1 test reports for follow-up review');

  db.prepare(`
    UPDATE visits
    SET next_appointment_at = ?, next_appointment_notes = ?
    WHERE id = 'vis_2' AND (next_appointment_at IS NULL OR next_appointment_at = '')
  `).run(futureDays(28, 11, 0), 'Quarterly diabetes & lipid profile review');

  db.prepare(`
    UPDATE visits
    SET next_appointment_at = ?, next_appointment_notes = ?
    WHERE id = 'vis_3' AND (next_appointment_at IS NULL OR next_appointment_at = '')
  `).run(futureDays(14, 9, 45), 'Check symptom relief & LFT report');

  const apptCount = db.prepare('SELECT COUNT(*) AS cnt FROM appointments').get();
  if (!apptCount || apptCount.cnt === 0) {
    const hasCityCare = db.prepare("SELECT id FROM clinics WHERE id = 'clinic_citycare'").get();
    const hasAnanya = db.prepare("SELECT id FROM patients WHERE id = 'pat_ananya'").get();
    const hasRohan = db.prepare("SELECT id FROM patients WHERE id = 'pat_rohan'").get();
    if (hasCityCare && hasAnanya && hasRohan) {
      const nowIso = new Date().toISOString();
      const todaySlot = futureDays(0, 10, 0);
      const tomorrowSlot = futureDays(1, 11, 30);
      const insertAppt = db.prepare(`
        INSERT INTO appointments (
          id, clinic_id, patient_id, patient_account_id, visit_id, doctor_user_id,
          request_type, requested_at, reason, status, queue_number, clinic_notes, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insertAppt.run(
        'appt_demo_1',
        'clinic_citycare',
        'pat_ananya',
        'pacc_ananya',
        'vis_2',
        'usr_aarav',
        'Confirmed',
        todaySlot,
        'Blood sugar & HbA1c report review',
        'Checked In',
        1,
        'Vitals recorded at reception',
        nowIso,
        nowIso
      );
      insertAppt.run(
        'appt_demo_2',
        'clinic_citycare',
        'pat_rohan',
        'pacc_rohan',
        null,
        'usr_aarav',
        'Booking',
        tomorrowSlot,
        'Persistent mild cough follow-up check',
        'Requested',
        null,
        '',
        nowIso,
        nowIso
      );
    }
  }

  const msgCount = db.prepare('SELECT COUNT(*) AS cnt FROM visit_messages').get();
  if (!msgCount || msgCount.cnt === 0) {
    const hasVis1 = db.prepare("SELECT id FROM visits WHERE id = 'vis_1' AND clinic_id = 'clinic_citycare'").get();
    if (hasVis1) {
      const t1 = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      const t2 = new Date(Date.now() - 90 * 60 * 1000).toISOString();
      const insertMsg = db.prepare(`
        INSERT INTO visit_messages (id, clinic_id, visit_id, sender_role, sender_id, sender_name, message, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insertMsg.run(
        'vmsg_demo_1',
        'clinic_citycare',
        'vis_1',
        'patient',
        'pacc_rohan',
        'Rohan Kulkarni',
        'Should I stop Paracetamol 500mg if my fever stays below 99°F?',
        t1
      );
      insertMsg.run(
        'vmsg_demo_2',
        'clinic_citycare',
        'vis_1',
        'doctor',
        'usr_aarav',
        'Dr. Aarav Mehta, MD',
        'Yes — if your temperature remains normal for 24 hours without fever, you can stop Paracetamol and continue rest and hydration.',
        t2
      );
    }
  }

  const invCount = db.prepare('SELECT COUNT(*) AS cnt FROM visit_invoices').get();
  if (!invCount || invCount.cnt === 0) {
    const nowIso = new Date().toISOString();
    const insertInv = db.prepare(`
      INSERT INTO visit_invoices (
        id, clinic_id, visit_id, patient_id, invoice_number, consultation_fee, test_charges_json,
        other_charges, discount, total_amount, payment_status, payment_method, paid_at, notes, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    if (db.prepare("SELECT id FROM visits WHERE id = 'vis_1'").get()) {
      insertInv.run(
        'inv_demo_1',
        'clinic_citycare',
        'vis_1',
        'pat_rohan',
        'INV-2026-1001',
        500,
        JSON.stringify([
          { testName: 'Complete Blood Count (CBC)', amount: 350 },
          { testName: 'Dengue NS1 Antigen', amount: 600 },
        ]),
        0,
        0,
        1450,
        'Pending',
        'UPI',
        '',
        'Payable at clinic desk or before follow-up',
        nowIso,
        nowIso
      );
    }
    if (db.prepare("SELECT id FROM visits WHERE id = 'vis_2'").get()) {
      insertInv.run(
        'inv_demo_2',
        'clinic_citycare',
        'vis_2',
        'pat_ananya',
        'INV-2026-1002',
        600,
        JSON.stringify([
          { testName: 'HbA1c', amount: 550 },
          { testName: 'Fasting Blood Glucose', amount: 150 },
          { testName: 'Lipid Profile', amount: 700 },
        ]),
        0,
        0,
        2000,
        'Paid',
        'UPI',
        nowIso,
        'Paid in full via UPI',
        nowIso,
        nowIso
      );
    }
    if (db.prepare("SELECT id FROM visits WHERE id = 'vis_3'").get()) {
      insertInv.run(
        'inv_demo_3',
        'clinic_sunrise',
        'vis_3',
        'pat_vikram',
        'INV-2026-1003',
        700,
        JSON.stringify([{ testName: 'Liver Function Test (LFT)', amount: 650 }]),
        0,
        0,
        1350,
        'Paid',
        'Card',
        nowIso,
        'Outpatient bill settled at reception',
        nowIso,
        nowIso
      );
    }
  }
}

function linkPatientRecordsToAccount(db, patientAccount) {
  const normPhone = normalizePhone(patientAccount.phone);
  const emailLower = String(patientAccount.email || '').trim().toLowerCase();
  const rows = db.prepare('SELECT id, phone, email, patient_account_id FROM patients').all();

  const updateStmt = db.prepare('UPDATE patients SET patient_account_id = ? WHERE id = ?');
  for (const r of rows) {
    if (r.patient_account_id && r.patient_account_id !== patientAccount.id) continue;
    const phoneMatch = normPhone && normalizePhone(r.phone) === normPhone;
    const emailMatch = emailLower && String(r.email || '').trim().toLowerCase() === emailLower;
    if (phoneMatch || emailMatch) {
      updateStmt.run(patientAccount.id, r.id);
    }
  }
}

function findMatchingPatientAccount(db, { phone, email }) {
  const normPhone = normalizePhone(phone);
  const emailLower = String(email || '').trim().toLowerCase();
  const accounts = db.prepare('SELECT id, phone, email FROM patient_accounts').all();
  for (const acc of accounts) {
    if (emailLower && String(acc.email).toLowerCase() === emailLower) return acc.id;
    if (normPhone && normalizePhone(acc.phone) === normPhone) return acc.id;
  }
  return null;
}

module.exports = {
  createDatabase,
  hashPassword,
  uid,
  normalizePhone,
  linkPatientRecordsToAccount,
  findMatchingPatientAccount,
  UPLOADS_DIR,
};
