export const DISEASE_PRESETS = [
  'Viral Fever',
  'Upper Respiratory Tract Infection',
  'Type 2 Diabetes Mellitus',
  'Essential Hypertension',
  'Acute Gastritis',
  'Seasonal Allergic Rhinitis',
  'Migraine Headache',
  'Urinary Tract Infection (UTI)',
];

export const TEST_PRESETS = [
  { name: 'Complete Blood Count (CBC)', instructions: 'No special preparation required' },
  { name: 'Fasting Blood Glucose', instructions: '10–12 hours overnight fasting' },
  { name: 'HbA1c', instructions: 'Anytime sample' },
  { name: 'Lipid Profile', instructions: '12 hours fasting' },
  { name: 'Liver Function Test (LFT)', instructions: 'Morning sample preferred' },
  { name: 'Kidney Function Test (KFT)', instructions: 'Stay hydrated before test' },
  { name: 'Urine Routine & Microscopy', instructions: 'Mid-stream morning sample' },
  { name: 'Chest X-Ray (PA View)', instructions: 'Remove metal jewelry' },
  { name: '12-Lead ECG', instructions: 'Rest 5 mins prior to test' },
];

export const MEDICINE_PRESETS = [
  { name: 'Paracetamol 500mg', dosage: '1 Tablet', frequency: '1-0-1 (Morning & Night)', howToTake: 'After Food', duration: '5 days', notes: 'Take if fever > 100°F' },
  { name: 'Amoxicillin + Clavulanate 625mg', dosage: '1 Tablet', frequency: '1-0-1 (Morning & Night)', howToTake: 'After Food', duration: '5 days', notes: 'Complete full antibiotic course' },
  { name: 'Pantoprazole 40mg', dosage: '1 Tablet', frequency: '1-0-0 (Morning)', howToTake: 'Before Breakfast (Empty Stomach)', duration: '14 days', notes: 'Take 30 mins before breakfast' },
  { name: 'Metformin 500mg', dosage: '1 Tablet', frequency: '1-0-1 (Morning & Night)', howToTake: 'After Food', duration: '30 days', notes: 'Monitor fasting blood sugar weekly' },
  { name: 'Cetirizine 10mg', dosage: '1 Tablet', frequency: '0-0-1 (Night)', howToTake: 'At Bedtime', duration: '5 days', notes: 'May cause mild drowsiness' },
  { name: 'Azithromycin 500mg', dosage: '1 Tablet', frequency: '1-0-0 (Morning)', howToTake: '1 hr Before Food', duration: '3 days', notes: 'Take at the same time daily' },
];

export const FREQUENCY_OPTIONS = [
  '1-0-1 (Morning & Night)',
  '1-1-1 (Morning, Afternoon & Night)',
  '1-0-0 (Morning Only)',
  '0-0-1 (Night Only)',
  '0-1-0 (Afternoon Only)',
  '1-1-1-1 (Every 6 Hours)',
  'SOS (Only When Needed)',
];

export const HOW_TO_TAKE_OPTIONS = [
  'After Food',
  'Before Food',
  'Before Breakfast (Empty Stomach)',
  'With Warm Water',
  'At Bedtime',
  'Dissolve in Water',
  'Apply Externally',
];

export const SAAS_PLANS = {
  Starter: {
    name: 'Starter Clinic',
    price: '$29/mo',
    patientLimit: 250,
    doctorSeats: 2,
    storageMb: 500,
    features: ['1 Clinic Workspace', 'Patient & Disease Records', 'Prescription Upload', 'PDF Rx Summary'],
  },
  Pro: {
    name: 'Pro Hospital',
    price: '$79/mo',
    patientLimit: 5000,
    doctorSeats: 15,
    storageMb: 10240,
    features: ['Multi-Doctor Team', 'Unlimited Lab Tests & Rx', 'WhatsApp Instruction Copy', 'Priority Cloud Storage'],
  },
  Enterprise: {
    name: 'Enterprise Network',
    price: '$199/mo',
    patientLimit: 50000,
    doctorSeats: 100,
    storageMb: 102400,
    features: ['Multi-Branch Hospitals', 'Audit Logs & Custom Branding', 'Dedicated Backup & SLA', 'API & HL7/FHIR Ready'],
  },
};

export function createInitialSeed() {
  const now = new Date();
  const isoDaysAgo = (days, hour = 10) => {
    const d = new Date(now);
    d.setDate(d.getDate() - days);
    d.setHours(hour, 30, 0, 0);
    return d.toISOString();
  };

  return {
    activeClinicId: 'clinic-1',
    clinics: [
      {
        id: 'clinic-1',
        name: 'CityCare Multispecialty Clinic',
        type: 'Clinic',
        doctorName: 'Dr. Aarav Mehta, MD',
        specialization: 'Internal Medicine & Diabetology',
        regNo: 'MCI-48291',
        phone: '+91 98201 44510',
        address: '24 MG Road, Indiranagar, Bengaluru',
        plan: 'Pro',
      },
      {
        id: 'clinic-2',
        name: 'Sunrise General Hospital',
        type: 'Hospital',
        doctorName: 'Dr. Priya Nair, MBBS, MS',
        specialization: 'General Medicine & Outpatient Care',
        regNo: 'KMC-71904',
        phone: '+91 98450 11239',
        address: '108 Lakeview Avenue, Kochi',
        plan: 'Enterprise',
      },
    ],
    patients: [
      {
        id: 'pat-1',
        clinicId: 'clinic-1',
        fullName: 'Rohan Kulkarni',
        age: 34,
        gender: 'Male',
        phone: '+91 98111 23456',
        bloodGroup: 'B+',
        allergies: 'Penicillin',
        createdAt: isoDaysAgo(14),
      },
      {
        id: 'pat-2',
        clinicId: 'clinic-1',
        fullName: 'Ananya Verma',
        age: 52,
        gender: 'Female',
        phone: '+91 98222 67890',
        bloodGroup: 'O+',
        allergies: 'None known',
        createdAt: isoDaysAgo(7),
      },
      {
        id: 'pat-3',
        clinicId: 'clinic-2',
        fullName: 'Vikram Menon',
        age: 41,
        gender: 'Male',
        phone: '+91 99001 55443',
        bloodGroup: 'A+',
        allergies: 'Sulfa drugs',
        createdAt: isoDaysAgo(3),
      },
    ],
    visits: [
      {
        id: 'vis-1',
        clinicId: 'clinic-1',
        patientId: 'pat-1',
        visitDate: isoDaysAgo(0, 10),
        disease: 'Viral Fever & Throat Irritation',
        symptoms: 'High fever (101.4°F) for 2 days, body ache, mild sore throat',
        vitals: { bp: '118/78', temp: '101.4°F', pulse: '94 bpm', spo2: '98%' },
        notes: 'Advise adequate oral hydration and rest for 3 days. Review if fever persists beyond 72 hours.',
        uploadedRx: null,
        tests: [
          { name: 'Complete Blood Count (CBC)', instructions: 'Check platelet & WBC count', status: 'Ordered' },
          { name: 'Dengue NS1 Antigen', instructions: 'If fever continues > 48h', status: 'Ordered' },
        ],
        medicines: [
          {
            name: 'Paracetamol 500mg',
            dosage: '1 Tablet',
            frequency: '1-0-1 (Morning & Night)',
            howToTake: 'After Food',
            duration: '5 days',
            notes: 'Can take afternoon dose if temp > 100.5°F',
          },
          {
            name: 'Cetirizine 10mg',
            dosage: '1 Tablet',
            frequency: '0-0-1 (Night)',
            howToTake: 'At Bedtime',
            duration: '5 days',
            notes: 'For throat irritation & congestion',
          },
        ],
      },
      {
        id: 'vis-2',
        clinicId: 'clinic-1',
        patientId: 'pat-2',
        visitDate: isoDaysAgo(2, 11),
        disease: 'Type 2 Diabetes Mellitus (Follow-up)',
        symptoms: 'Routine quarterly follow-up, mild fatigue',
        vitals: { bp: '132/84', temp: '98.4°F', pulse: '76 bpm', spo2: '99%' },
        notes: 'Continue low-glycemic diet and 30 mins brisk walking daily.',
        uploadedRx: null,
        tests: [
          { name: 'HbA1c', instructions: 'Anytime sample', status: 'Completed' },
          { name: 'Fasting Blood Glucose', instructions: '10–12 hours overnight fasting', status: 'Completed' },
          { name: 'Lipid Profile', instructions: '12 hours fasting', status: 'Ordered' },
        ],
        medicines: [
          {
            name: 'Metformin 500mg',
            dosage: '1 Tablet',
            frequency: '1-0-1 (Morning & Night)',
            howToTake: 'After Food',
            duration: '30 days',
            notes: 'Do not skip meals after taking tablet',
          },
          {
            name: 'Pantoprazole 40mg',
            dosage: '1 Tablet',
            frequency: '1-0-0 (Morning)',
            howToTake: 'Before Breakfast (Empty Stomach)',
            duration: '14 days',
            notes: 'Take 30 mins before breakfast',
          },
        ],
      },
      {
        id: 'vis-3',
        clinicId: 'clinic-2',
        patientId: 'pat-3',
        visitDate: isoDaysAgo(1, 9),
        disease: 'Acute Gastritis',
        symptoms: 'Epigastric burning pain after spicy meals, nausea',
        vitals: { bp: '120/80', temp: '98.6°F', pulse: '80 bpm', spo2: '99%' },
        notes: 'Avoid oily/spicy food, caffeine, and late-night dinners for 2 weeks.',
        uploadedRx: null,
        tests: [
          { name: 'Liver Function Test (LFT)', instructions: 'Morning sample preferred', status: 'Ordered' },
        ],
        medicines: [
          {
            name: 'Pantoprazole 40mg',
            dosage: '1 Tablet',
            frequency: '1-0-0 (Morning)',
            howToTake: 'Before Breakfast (Empty Stomach)',
            duration: '14 days',
            notes: 'Take 30 mins before eating',
          },
        ],
      },
    ],
  };
}
