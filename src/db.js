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
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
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
      blood_group TEXT NOT NULL DEFAULT 'Unknown',
      allergies TEXT NOT NULL DEFAULT 'None known',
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
  `);

  seedIfEmpty(db);
  return db;
}

function seedIfEmpty(db) {
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM clinics').get();
  if (countRow && countRow.cnt > 0) return;

  const now = new Date();
  const isoDaysAgo = (days, hour = 10) => {
    const d = new Date(now);
    d.setDate(d.getDate() - days);
    d.setHours(hour, 30, 0, 0);
    return d.toISOString();
  };

  const insertClinic = db.prepare(`
    INSERT INTO clinics (id, name, type, doctor_name, specialization, reg_no, phone, address, plan, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertUser = db.prepare(`
    INSERT INTO users (id, clinic_id, name, email, password_hash, role, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertPatient = db.prepare(`
    INSERT INTO patients (id, clinic_id, full_name, age, gender, phone, blood_group, allergies, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertVisit = db.prepare(`
    INSERT INTO visits (id, clinic_id, patient_id, doctor_user_id, visit_date, disease, symptoms, vitals_json, notes, uploaded_rx_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    // Demo Clinic 1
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
      isoDaysAgo(30)
    );
    insertUser.run(
      'usr_aarav',
      'clinic_citycare',
      'Dr. Aarav Mehta, MD',
      'aarav@citycare.demo',
      hashPassword('demo1234'),
      'admin',
      isoDaysAgo(30)
    );

    // Demo Clinic 2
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
      isoDaysAgo(25)
    );
    insertUser.run(
      'usr_priya',
      'clinic_sunrise',
      'Dr. Priya Nair, MBBS, MS',
      'priya@sunrise.demo',
      hashPassword('demo1234'),
      'admin',
      isoDaysAgo(25)
    );

    // Patients for Clinic 1
    insertPatient.run(
      'pat_rohan',
      'clinic_citycare',
      'Rohan Kulkarni',
      34,
      'Male',
      '+91 98111 23456',
      'B+',
      'Penicillin',
      isoDaysAgo(14)
    );
    insertPatient.run(
      'pat_ananya',
      'clinic_citycare',
      'Ananya Verma',
      52,
      'Female',
      '+91 98222 67890',
      'O+',
      'None known',
      isoDaysAgo(7)
    );

    // Patient for Clinic 2
    insertPatient.run(
      'pat_vikram',
      'clinic_sunrise',
      'Vikram Menon',
      41,
      'Male',
      '+91 99001 55443',
      'A+',
      'Sulfa drugs',
      isoDaysAgo(3)
    );

    // Visits for Clinic 1
    insertVisit.run(
      'vis_1',
      'clinic_citycare',
      'pat_rohan',
      'usr_aarav',
      isoDaysAgo(0, 10),
      'Viral Fever & Throat Irritation',
      'High fever (101.4°F) for 2 days, body ache, mild sore throat',
      JSON.stringify({ bp: '118/78', temp: '101.4°F', pulse: '94 bpm', spo2: '98%' }),
      'Advise adequate oral hydration and rest for 3 days. Review if fever persists beyond 72 hours.',
      null,
      isoDaysAgo(0, 10)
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
      isoDaysAgo(2, 11),
      'Type 2 Diabetes Mellitus (Follow-up)',
      'Routine quarterly follow-up, mild fatigue',
      JSON.stringify({ bp: '132/84', temp: '98.4°F', pulse: '76 bpm', spo2: '99%' }),
      'Continue low-glycemic diet and 30 mins brisk walking daily.',
      null,
      isoDaysAgo(2, 11)
    );
    insertTest.run('tst_3', 'clinic_citycare', 'vis_2', 'HbA1c', 'Anytime sample', 'Completed');
    insertTest.run('tst_4', 'clinic_citycare', 'vis_2', 'Fasting Blood Glucose', '10–12 hours overnight fasting', 'Completed');
    insertTest.run('tst_5', 'clinic_citycare', 'vis_2', 'Lipid Profile', '12 hours fasting', 'Ordered');
    insertMed.run('med_3', 'clinic_citycare', 'vis_2', 'Metformin 500mg', '1 Tablet', '1-0-1 (Morning & Night)', 'After Food', '30 days', 'Do not skip meals after taking tablet');
    insertMed.run('med_4', 'clinic_citycare', 'vis_2', 'Pantoprazole 40mg', '1 Tablet', '1-0-0 (Morning Only)', 'Before Breakfast (Empty Stomach)', '14 days', 'Take 30 mins before breakfast');

    // Visit for Clinic 2
    insertVisit.run(
      'vis_3',
      'clinic_sunrise',
      'pat_vikram',
      'usr_priya',
      isoDaysAgo(1, 9),
      'Acute Gastritis',
      'Epigastric burning pain after spicy meals, nausea',
      JSON.stringify({ bp: '120/80', temp: '98.6°F', pulse: '80 bpm', spo2: '99%' }),
      'Avoid oily/spicy food, caffeine, and late-night dinners for 2 weeks.',
      null,
      isoDaysAgo(1, 9)
    );
    insertTest.run('tst_6', 'clinic_sunrise', 'vis_3', 'Liver Function Test (LFT)', 'Morning sample preferred', 'Ordered');
    insertMed.run('med_5', 'clinic_sunrise', 'vis_3', 'Pantoprazole 40mg', '1 Tablet', '1-0-0 (Morning Only)', 'Before Breakfast (Empty Stomach)', '14 days', 'Take 30 mins before eating');

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = {
  createDatabase,
  hashPassword,
  uid,
  UPLOADS_DIR,
};
