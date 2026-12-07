export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function uid(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function toLocalDateTimeInputValue(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatCountdown(iso) {
  if (!iso) return '';
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return '';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate());
  const diffDays = Math.round((startOfTarget - startOfToday) / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  if (diffDays > 1) return `In ${diffDays} days`;
  if (diffDays === -1) return 'Yesterday';
  return `${Math.abs(diffDays)} days ago`;
}

export function formatBytes(bytes) {
  if (!bytes) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatCurrency(amount) {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: Number.isInteger(num) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function showToast(message) {
  const root = document.getElementById('toastRoot');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3200);
}

function parseDurationDays(durationStr) {
  const match = String(durationStr || '').match(/(\d+)/);
  if (!match) return 5;
  const num = Number(match[1]);
  if (/week/i.test(durationStr)) return Math.min(30, num * 7);
  if (/month/i.test(durationStr)) return 30;
  return Math.max(1, Math.min(30, num));
}

function getMedicineTimeSlots(med) {
  const freq = String(med.frequency || '').toLowerCase();
  const how = String(med.howToTake || '').toLowerCase();
  const slots = [];

  if (freq.startsWith('1-0-1')) {
    slots.push({ slot: 'Morning', time: '08:00 AM' }, { slot: 'Night', time: '09:00 PM' });
  } else if (freq.startsWith('1-1-1-1')) {
    slots.push(
      { slot: 'Morning', time: '08:00 AM' },
      { slot: 'Afternoon', time: '02:00 PM' },
      { slot: 'Evening', time: '08:00 PM' },
      { slot: 'Night', time: '11:30 PM' }
    );
  } else if (freq.startsWith('1-1-1')) {
    slots.push(
      { slot: 'Morning', time: '08:00 AM' },
      { slot: 'Afternoon', time: '01:30 PM' },
      { slot: 'Night', time: '09:00 PM' }
    );
  } else if (freq.startsWith('1-0-0')) {
    slots.push({ slot: 'Morning', time: how.includes('empty stomach') ? '07:30 AM' : '08:00 AM' });
  } else if (freq.startsWith('0-1-0')) {
    slots.push({ slot: 'Afternoon', time: '01:30 PM' });
  } else if (freq.startsWith('0-0-1')) {
    slots.push({ slot: how.includes('bedtime') ? 'Bedtime' : 'Night', time: how.includes('bedtime') ? '10:00 PM' : '09:00 PM' });
  } else if (freq.includes('sos')) {
    slots.push({ slot: 'As Needed (SOS)', time: 'Only when symptoms occur' });
  } else {
    slots.push({ slot: 'Daily', time: '09:00 AM' });
  }

  return slots;
}

export function buildMedicineSchedule(visit) {
  const startDate = new Date(visit.visitDate || Date.now());
  const byDate = new Map();

  for (const med of visit.medicines || []) {
    const days = parseDurationDays(med.duration);
    const slots = getMedicineTimeSlots(med);
    const isSos = slots.length === 1 && slots[0].slot.includes('SOS');
    const daysToRender = isSos ? 1 : Math.min(days, 7);

    for (let dOffset = 0; dOffset < daysToRender; dOffset++) {
      const dateObj = new Date(startDate);
      dateObj.setDate(dateObj.getDate() + dOffset);
      const dateKey = dateObj.toISOString().slice(0, 10);
      const dateLabel = dateObj.toLocaleDateString(undefined, {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });

      if (!byDate.has(dateKey)) {
        byDate.set(dateKey, { dateKey, dateLabel, items: [] });
      }
      for (const s of slots) {
        byDate.get(dateKey).items.push({
          medicineId: med.id || med.name,
          dateKey,
          slot: s.slot,
          time: s.time,
          medicineName: med.name,
          dosage: med.dosage,
          howToTake: med.howToTake,
          notes: med.notes,
          totalDays: days,
          disease: visit.disease,
          doctorName: visit.doctor?.name || '',
        });
      }
    }
  }

  const slotOrder = { Morning: 1, Daily: 2, Afternoon: 3, Evening: 4, Night: 5, Bedtime: 6, 'As Needed (SOS)': 7 };
  return Array.from(byDate.values())
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
    .map((day) => ({
      ...day,
      items: day.items.sort((a, b) => (slotOrder[a.slot] || 9) - (slotOrder[b.slot] || 9)),
    }));
}

export function adherenceDoseKey(medicineId, doseDate, doseSlot) {
  return `${medicineId}::${doseDate}::${doseSlot}`;
}

export function computeVisitAdherence(visit) {
  const days = buildMedicineSchedule(visit);
  const takenSet = new Set(
    (visit?.adherence || []).map((a) => adherenceDoseKey(a.medicineId, a.doseDate, a.doseSlot))
  );

  let totalCount = 0;
  let takenCount = 0;
  for (const day of days) {
    for (const item of day.items) {
      totalCount += 1;
      if (takenSet.has(adherenceDoseKey(item.medicineId, item.dateKey, item.slot))) {
        takenCount += 1;
      }
    }
  }

  return {
    takenCount,
    totalCount,
    percent: totalCount > 0 ? Math.round((takenCount / totalCount) * 100) : 0,
    takenSet,
  };
}

const ALLERGY_DRUG_GROUPS = [
  ['penicillin', 'amoxicillin', 'ampicillin', 'augmentin', 'amoxyclav', 'piperacillin', 'cloxacillin', 'flucloxacillin'],
  ['sulfa', 'sulfonamide', 'sulfamethoxazole', 'cotrimoxazole', 'bactrim', 'septran', 'sulfasalazine', 'dapsone'],
  ['aspirin', 'nsaid', 'ibuprofen', 'diclofenac', 'naproxen', 'aceclofenac', 'ketorolac', 'piroxicam', 'indomethacin', 'mefenamic'],
  ['cephalosporin', 'cefixime', 'ceftriaxone', 'cefuroxime', 'cephalexin', 'cefpodoxime', 'cefazolin'],
  ['macrolide', 'azithromycin', 'erythromycin', 'clarithromycin'],
  ['fluoroquinolone', 'quinolone', 'ciprofloxacin', 'levofloxacin', 'ofloxacin', 'moxifloxacin', 'norfloxacin'],
  ['paracetamol', 'acetaminophen', 'dolo', 'crocin', 'calpol'],
  ['tetracycline', 'doxycycline', 'minocycline'],
];

const ALLERGY_STOPWORDS = new Set(['drug', 'drugs', 'allergy', 'allergies', 'medicine', 'medications', 'tablet', 'tablets', 'syrup', 'known']);

export function analyzePatientAllergies(allergiesStr, medicines = []) {
  const raw = String(allergiesStr || '').trim();
  if (!raw || /^(none|none known|no|no known|no known allergies|nil|na|n\/a|-|—)$/i.test(raw)) {
    return {
      hasAllergies: false,
      rawAllergies: raw || 'None known',
      allergyTerms: [],
      conflicts: [],
      conflictMap: new Map(),
    };
  }

  const allergyTerms = raw
    .split(/[,;/+]+|\band\b/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  const conflicts = [];
  const conflictMap = new Map();

  medicines.forEach((med, index) => {
    const medName = String(med?.name || '').trim();
    const medLower = medName.toLowerCase();
    if (!medLower) return;

    const matchedTerms = [];
    for (const term of allergyTerms) {
      const termLower = term.toLowerCase();
      const tokens = termLower
        .split(/\s+/)
        .map((t) => t.replace(/[^a-z0-9]/g, ''))
        .filter((t) => t.length >= 3 && !ALLERGY_STOPWORDS.has(t));

      const directMatch =
        medLower.includes(termLower) || tokens.some((tok) => medLower.includes(tok));

      const classMatch = ALLERGY_DRUG_GROUPS.some((group) => {
        const allergyInGroup = group.some(
          (kw) => termLower.includes(kw) || tokens.some((tok) => tok.includes(kw) || kw.includes(tok))
        );
        if (!allergyInGroup) return false;
        return group.some((kw) => medLower.includes(kw));
      });

      if (directMatch || classMatch) {
        matchedTerms.push(term);
        conflicts.push({ index, medicineName: medName, matchedAllergy: term });
      }
    }

    if (matchedTerms.length > 0) {
      conflictMap.set(index, matchedTerms);
    }
  });

  return {
    hasAllergies: allergyTerms.length > 0,
    rawAllergies: raw,
    allergyTerms,
    conflicts,
    conflictMap,
  };
}

export function buildPatientWhatsappSummary(clinic, patient, visit) {
  const lines = [
    `*${clinic.name}*`,
    `Doctor: ${visit.doctor?.name || clinic.doctorName}`,
    `Date: ${formatDate(visit.visitDate)}`,
    ``,
    `*Patient:* ${patient.fullName} (${patient.age}y, ${patient.gender})`,
    `*Diagnosis / Disease:* ${visit.disease}`,
  ];

  if (visit.tests.length > 0) {
    lines.push(``, `*Required Lab Tests:*`);
    visit.tests.forEach((t, idx) => {
      lines.push(`${idx + 1}. ${t.name}${t.instructions ? ` (${t.instructions})` : ''} — [${t.status}]`);
    });
  }

  if (visit.medicines.length > 0) {
    lines.push(``, `*Medicines & How to Take:*`);
    visit.medicines.forEach((m, idx) => {
      lines.push(
        `${idx + 1}. *${m.name}* — ${m.dosage} | ${m.frequency} | *${m.howToTake}* | ${m.duration}${
          m.notes ? ` (${m.notes})` : ''
        }`
      );
    });
  }

  if (visit.nextAppointmentAt) {
    lines.push(
      ``,
      `*Next Appointment:* ${formatDateTime(visit.nextAppointmentAt)}${
        visit.nextAppointmentNotes ? ` (${visit.nextAppointmentNotes})` : ''
      }`
    );
  }

  if (visit.notes) {
    lines.push(``, `*Doctor Advice:* ${visit.notes}`);
  }

  return lines.join('\n');
}

const ICONS = {
  grid: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>`,
  stethoscope: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.8 2.3A.3.3 0 1 0 5 2H4a2 2 0 0 0-2 2v5a6 6 0 0 0 6 6v0a6 6 0 0 0 6-6V4a2 2 0 0 0-2-2h-1a.2.2 0 1 0 .3.3"/><path d="M8 15v1a6 6 0 0 0 6 6v0a6 6 0 0 0 6-6v-4"/><circle cx="20" cy="10" r="2"/></svg>`,
  users: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  fileText: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`,
  settings: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  calendar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,
  clock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
};

export function hydrateIcons() {
  document.querySelectorAll('[data-icon]').forEach((el) => {
    const key = el.getAttribute('data-icon');
    if (ICONS[key]) {
      el.innerHTML = ICONS[key];
    }
  });
}
