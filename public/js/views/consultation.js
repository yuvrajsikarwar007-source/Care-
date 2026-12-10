import {
  DISEASE_PRESETS,
  TEST_PRESETS,
  MEDICINE_PRESETS,
  FREQUENCY_OPTIONS,
  HOW_TO_TAKE_OPTIONS,
} from '../data.js';
import {
  getActiveClinic,
  getClinicPatients,
  getClinicVisits,
  getPatientById,
  fetchClinicPatientReports,
  createPatient,
  uploadPrescriptionFile,
  createVisit,
  updateVisit,
} from '../store.js';
import {
  escapeHtml,
  formatDate,
  formatDateTime,
  formatBytes,
  formatCurrency,
  showToast,
  analyzePatientAllergies,
} from '../utils.js';
import { uiState, createEmptyDraft, navigate, requestRender } from '../state.js';
import {
  openPatientFormModal,
  openVisitRxModal,
  openAttachmentModal,
} from '../components/modals.js';

function syncDraftTestCharges() {
  const existingMap = new Map(
    (uiState.draft.invoice.testCharges || []).map((t) => [String(t.testName || '').toLowerCase(), t.amount])
  );
  const validTestNames = uiState.draft.tests.map((t) => t.name.trim()).filter(Boolean);
  uiState.draft.invoice.testCharges = validTestNames.map((name) => ({
    testName: name,
    amount: existingMap.get(name.toLowerCase()) ?? '',
  }));
}

function computeDraftBillingSummary() {
  const inv = uiState.draft.invoice || {};
  const consultationFee = Math.max(0, Number(inv.consultationFee) || 0);
  const testCharges = (inv.testCharges || []).map((t) => ({
    testName: t.testName,
    amount: Math.max(0, Number(t.amount) || 0),
  }));
  const testsTotal = testCharges.reduce((sum, t) => sum + t.amount, 0);
  const otherCharges = Math.max(0, Number(inv.otherCharges) || 0);
  const discount = Math.max(0, Number(inv.discount) || 0);
  const totalAmount = Math.max(0, Number((consultationFee + testsTotal + otherCharges - discount).toFixed(2)));
  return {
    consultationFee,
    testCharges,
    testsTotal,
    otherCharges,
    discount,
    totalAmount,
    paymentStatus: inv.paymentStatus === 'Paid' ? 'Paid' : 'Pending',
    paymentMethod: inv.paymentMethod || 'Cash',
    notes: inv.notes || '',
  };
}

function updateConsultBillingTotalBadge() {
  const badge = document.getElementById('consultBillingTotal');
  if (badge) {
    badge.textContent = `Total: ${formatCurrency(computeDraftBillingSummary().totalAmount)}`;
  }
}

function renderConsultationBilling() {
  const body = document.getElementById('consultBillingBody');
  if (!body) return;
  syncDraftTestCharges();
  const inv = uiState.draft.invoice;

  body.innerHTML = `
    <div class="form-grid-4">
      <div class="field">
        <label for="billConsultFee">Consultation Fee (₹)</label>
        <input id="billConsultFee" type="number" min="0" step="10" placeholder="e.g., 500" value="${escapeHtml(inv.consultationFee)}" />
      </div>
      <div class="field">
        <label for="billOtherCharges">Other Charges (₹)</label>
        <input id="billOtherCharges" type="number" min="0" step="10" placeholder="0" value="${escapeHtml(inv.otherCharges)}" />
      </div>
      <div class="field">
        <label for="billDiscount">Discount (₹)</label>
        <input id="billDiscount" type="number" min="0" step="10" placeholder="0" value="${escapeHtml(inv.discount)}" />
      </div>
      <div class="field">
        <label for="billPayStatus">Payment Status</label>
        <select id="billPayStatus">
          <option ${inv.paymentStatus === 'Pending' ? 'selected' : ''}>Pending</option>
          <option ${inv.paymentStatus === 'Paid' ? 'selected' : ''}>Paid</option>
        </select>
      </div>
    </div>

    ${
      inv.testCharges.length > 0
        ? `
          <div style="margin-top:12px;">
            <div style="font-size:12px;font-weight:700;color:var(--text-muted);margin-bottom:6px;">Lab Test Charges (from Step 4)</div>
            <div class="form-grid">
              ${inv.testCharges
                .map(
                  (tc, idx) => `
                  <div class="field">
                    <label>${escapeHtml(tc.testName)} (₹)</label>
                    <input type="number" min="0" step="10" placeholder="e.g., 350" data-bill-test-idx="${idx}" value="${escapeHtml(tc.amount)}" />
                  </div>
                `
                )
                .join('')}
            </div>
          </div>
        `
        : ''
    }

    <div class="form-grid" style="margin-top:12px;">
      <div class="field">
        <label for="billPayMethod">Payment Method</label>
        <select id="billPayMethod">
          ${['Cash', 'UPI', 'Card', 'Insurance', 'Online']
            .map((m) => `<option ${inv.paymentMethod === m ? 'selected' : ''}>${m}</option>`)
            .join('')}
        </select>
      </div>
      <div class="field">
        <label for="billNotes">Billing / Receipt Note</label>
        <input id="billNotes" type="text" placeholder="e.g., Paid at reception desk" value="${escapeHtml(inv.notes)}" />
      </div>
    </div>
  `;
  updateConsultBillingTotalBadge();

  const bindField = (id, key) => {
    const el = body.querySelector(id);
    if (!el) return;
    const handler = (e) => {
      uiState.draft.invoice[key] = e.target.value;
      updateConsultBillingTotalBadge();
      renderLivePreview();
    };
    el.addEventListener('input', handler);
    el.addEventListener('change', handler);
  };

  bindField('#billConsultFee', 'consultationFee');
  bindField('#billOtherCharges', 'otherCharges');
  bindField('#billDiscount', 'discount');
  bindField('#billPayStatus', 'paymentStatus');
  bindField('#billPayMethod', 'paymentMethod');
  bindField('#billNotes', 'notes');

  body.querySelectorAll('[data-bill-test-idx]').forEach((input) => {
    input.addEventListener('input', (e) => {
      const idx = Number(e.target.dataset.billTestIdx);
      if (uiState.draft.invoice.testCharges[idx]) {
        uiState.draft.invoice.testCharges[idx].amount = e.target.value;
        updateConsultBillingTotalBadge();
        renderLivePreview();
      }
    });
  });
}

function renderConsultationPastReports() {
  const wrap = document.getElementById('consultPastReports');
  if (!wrap) return;
  if (uiState.draft.showQuickPatient || !uiState.draft.patientId) {
    wrap.innerHTML = '';
    return;
  }
  const patient = getPatientById(uiState.draft.patientId);
  if (!patient) {
    wrap.innerHTML = '';
    return;
  }
  const reports = patient.pastReports || [];
  if (!patient.patientAccountId && reports.length === 0) {
    wrap.innerHTML = '';
    return;
  }

  wrap.innerHTML = `
    <div style="margin-top:12px;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--surface-alt);">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong style="font-size:13px;">Patient-Uploaded Past Reports &amp; Prior Rx (${reports.length})</strong>
        <button type="button" class="btn btn-secondary btn-sm" id="refreshConsultReportsBtn">Refresh</button>
      </div>
      ${
        reports.length === 0
          ? `<div style="font-size:12px;color:var(--text-muted);margin-top:4px;">No outside reports uploaded by this patient yet.</div>`
          : `<div style="display:flex;flex-direction:column;gap:6px;margin-top:8px;">
              ${reports
                .map(
                  (r) => `
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 9px;background:#fff;border:1px solid var(--border);border-radius:8px;font-size:12.5px;">
                    <div>
                      <strong>${escapeHtml(r.title)}</strong>
                      <span class="badge badge-blue" style="margin-left:6px;">${escapeHtml(r.category)}</span>
                      <div style="font-size:11.5px;color:var(--text-muted);">
                        ${r.reportDate ? `${escapeHtml(formatDate(r.reportDate))} · ` : ''}${escapeHtml(r.name)}${
                          r.notes ? ` · ${escapeHtml(r.notes)}` : ''
                        }
                      </div>
                    </div>
                    <button type="button" class="btn btn-secondary btn-sm" data-consult-view-report="${escapeHtml(r.id)}">View</button>
                  </div>
                `
                )
                .join('')}
            </div>`
      }
    </div>
  `;

  wrap.querySelector('#refreshConsultReportsBtn')?.addEventListener('click', async () => {
    try {
      await fetchClinicPatientReports(patient.id);
      renderConsultationPastReports();
      showToast('Past reports refreshed');
    } catch (err) {
      showToast(err.message);
    }
  });

  wrap.querySelectorAll('[data-consult-view-report]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const rep = reports.find((r) => r.id === btn.dataset.consultViewReport);
      if (rep) openAttachmentModal(rep);
    })
  );
}

function getConsultationAllergyAnalysis() {
  const activeAllergies = uiState.draft.showQuickPatient
    ? uiState.draft.quickPatient.allergies
    : getPatientById(uiState.draft.patientId)?.allergies || '';
  return analyzePatientAllergies(activeAllergies, uiState.draft.medicines);
}

function renderAllergyAlerts() {
  const analysis = getConsultationAllergyAnalysis();
  const patientBannerEl = document.getElementById('consultAllergyAlert');
  const medsBannerEl = document.getElementById('medsAllergyAlert');

  const bannerHtml = !analysis.hasAllergies
    ? ''
    : `
      <div class="alert-danger" role="alert">
        <div class="alert-danger-title">
          ⚠ Allergy Alert: Patient has known allergy to <strong>${escapeHtml(analysis.rawAllergies)}</strong>
        </div>
        ${
          analysis.conflicts.length > 0
            ? `<div class="alert-danger-sub">
                <strong>Prescription Conflict Detected:</strong>
                ${analysis.conflicts
                  .map(
                    (c) =>
                      `<strong>${escapeHtml(c.medicineName)}</strong> conflicts with <em>${escapeHtml(c.matchedAllergy)}</em>`
                  )
                  .join('; ')}. Please review before saving.
              </div>`
            : `<div class="alert-danger-sub">Verify all prescribed medicines against this allergy before prescribing.</div>`
        }
      </div>
    `;

  if (patientBannerEl) patientBannerEl.innerHTML = bannerHtml;
  if (medsBannerEl) {
    medsBannerEl.innerHTML =
      analysis.conflicts.length > 0
        ? `
          <div class="alert-danger" role="alert" style="margin-bottom:12px;">
            <div class="alert-danger-title">
              ⚠ Medicine–Allergy Conflict (${analysis.conflicts.length})
            </div>
            <div class="alert-danger-sub">
              ${analysis.conflicts
                .map(
                  (c) =>
                    `<strong>${escapeHtml(c.medicineName)}</strong> may trigger patient's <strong>${escapeHtml(c.matchedAllergy)}</strong> allergy.`
                )
                .join(' · ')}
            </div>
          </div>
        `
        : '';
  }

  document.querySelectorAll('#medsBuilderList .med-row').forEach((row, idx) => {
    const matched = analysis.conflictMap.get(idx);
    row.classList.toggle('med-row-allergy', Boolean(matched));
    const badgeEl = row.querySelector('[data-med-allergy-note]');
    if (badgeEl) {
      badgeEl.innerHTML = matched
        ? `<span class="badge badge-red">⚠ Conflicts with allergy: ${escapeHtml(matched.join(', '))}</span>`
        : '';
    }
  });
}

function renderUploadPreview() {
  const wrap = document.getElementById('rxUploadPreview');
  if (!wrap) return;
  if (uiState.draft.uploadingRx) {
    wrap.innerHTML = `<div class="upload-preview"><strong>Uploading prescription to secure clinic storage...</strong></div>`;
    return;
  }
  if (!uiState.draft.uploadedRx) {
    wrap.innerHTML = '';
    return;
  }
  const rx = uiState.draft.uploadedRx;
  const isImg = rx.type.startsWith('image/');
  wrap.innerHTML = `
    <div class="upload-preview">
      ${
        isImg
          ? `<img class="upload-thumb" src="${escapeHtml(rx.url)}" alt="Uploaded prescription preview" />`
          : `<div class="upload-thumb">PDF</div>`
      }
      <div style="flex:1;min-width:0;">
        <div style="font-weight:600;word-break:break-word;">${escapeHtml(rx.name)}</div>
        <div style="font-size:12px;color:var(--text-muted);">${formatBytes(rx.size)} · Saved in Clinic File Vault</div>
      </div>
      <div style="display:flex;gap:6px;">
        <button type="button" class="btn btn-secondary btn-sm" id="previewRxFileBtn">View</button>
        <button type="button" class="btn btn-danger btn-sm" id="removeRxFileBtn">Remove</button>
      </div>
    </div>
  `;
  wrap.querySelector('#removeRxFileBtn')?.addEventListener('click', () => {
    uiState.draft.uploadedRx = null;
    renderUploadPreview();
    renderLivePreview();
  });
  wrap.querySelector('#previewRxFileBtn')?.addEventListener('click', () => openAttachmentModal(rx));
}

function renderTestsBuilder() {
  const list = document.getElementById('testsBuilderList');
  if (!list) return;
  if (uiState.draft.tests.length === 0) {
    list.innerHTML = `<div style="font-size:13px;color:var(--text-muted);">No lab tests added yet. Click a quick-add chip above or "+ Add Custom Test".</div>`;
    return;
  }
  list.innerHTML = uiState.draft.tests
    .map(
      (t, idx) => `
      <div class="test-row">
        <div class="field">
          <label>Test Name</label>
          <input type="text" data-test-field="name" data-idx="${idx}" placeholder="e.g., CBC, Blood Sugar" value="${escapeHtml(t.name)}" />
        </div>
        <div class="field">
          <label>Patient Instructions</label>
          <input type="text" data-test-field="instructions" data-idx="${idx}" placeholder="e.g., 12 hrs fasting" value="${escapeHtml(t.instructions)}" />
        </div>
        <div class="field">
          <label>Status</label>
          <select data-test-field="status" data-idx="${idx}">
            <option ${t.status === 'Ordered' ? 'selected' : ''}>Ordered</option>
            <option ${t.status === 'Completed' ? 'selected' : ''}>Completed</option>
          </select>
        </div>
        <button type="button" class="btn btn-danger btn-sm" data-remove-test="${idx}">Remove</button>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('[data-test-field]').forEach((input) => {
    input.addEventListener('input', (e) => {
      const idx = Number(e.target.dataset.idx);
      const field = e.target.dataset.testField;
      uiState.draft.tests[idx][field] = e.target.value;
      if (field === 'name') {
        renderConsultationBilling();
      }
      renderLivePreview();
    });
  });

  list.querySelectorAll('[data-remove-test]').forEach((btn) => {
    btn.addEventListener('click', () => {
      uiState.draft.tests.splice(Number(btn.dataset.removeTest), 1);
      renderTestsBuilder();
      renderConsultationBilling();
      renderLivePreview();
    });
  });
}

function renderMedsBuilder() {
  const list = document.getElementById('medsBuilderList');
  if (!list) return;
  if (uiState.draft.medicines.length === 0) {
    list.innerHTML = `<div style="font-size:13px;color:var(--text-muted);">No medicines added yet. Click "+ Add Medicine" or a quick-add medicine above.</div>`;
    return;
  }

  const analysis = getConsultationAllergyAnalysis();

  list.innerHTML = uiState.draft.medicines
    .map((m, idx) => {
      const matched = analysis.conflictMap.get(idx);
      return `
      <div class="med-row ${matched ? 'med-row-allergy' : ''}">
        <div class="field">
          <label>Medicine Name</label>
          <input type="text" data-med-field="name" data-idx="${idx}" placeholder="e.g., Paracetamol 500mg" value="${escapeHtml(m.name)}" />
        </div>
        <div class="field">
          <label>Dosage</label>
          <input type="text" data-med-field="dosage" data-idx="${idx}" placeholder="1 Tablet / 5ml" value="${escapeHtml(m.dosage)}" />
        </div>
        <div class="field">
          <label>Schedule (When)</label>
          <select data-med-field="frequency" data-idx="${idx}">
            ${FREQUENCY_OPTIONS.map(
              (opt) => `<option ${m.frequency === opt ? 'selected' : ''}>${escapeHtml(opt)}</option>`
            ).join('')}
          </select>
        </div>
        <div class="field">
          <label>How to Take</label>
          <select data-med-field="howToTake" data-idx="${idx}">
            ${HOW_TO_TAKE_OPTIONS.map(
              (opt) => `<option ${m.howToTake === opt ? 'selected' : ''}>${escapeHtml(opt)}</option>`
            ).join('')}
          </select>
        </div>
        <div class="field">
          <label>Duration</label>
          <input type="text" data-med-field="duration" data-idx="${idx}" placeholder="5 days" value="${escapeHtml(m.duration)}" />
        </div>
        <button type="button" class="btn btn-danger btn-sm" data-remove-med="${idx}">✕</button>
        <div class="field med-row-notes">
          <input type="text" data-med-field="notes" data-idx="${idx}" placeholder="Special instruction (e.g., Complete full course, avoid milk)" value="${escapeHtml(m.notes)}" />
          <div data-med-allergy-note style="margin-top:4px;">
            ${matched ? `<span class="badge badge-red">⚠ Conflicts with allergy: ${escapeHtml(matched.join(', '))}</span>` : ''}
          </div>
        </div>
      </div>
    `;
    })
    .join('');

  list.querySelectorAll('[data-med-field]').forEach((input) => {
    const handler = (e) => {
      const idx = Number(e.target.dataset.idx);
      const field = e.target.dataset.medField;
      uiState.draft.medicines[idx][field] = e.target.value;
      if (field === 'name') {
        renderAllergyAlerts();
      }
      renderLivePreview();
    };
    input.addEventListener('input', handler);
    input.addEventListener('change', handler);
  });

  list.querySelectorAll('[data-remove-med]').forEach((btn) => {
    btn.addEventListener('click', () => {
      uiState.draft.medicines.splice(Number(btn.dataset.removeMed), 1);
      renderMedsBuilder();
      renderAllergyAlerts();
      renderLivePreview();
    });
  });
}

function renderLivePreview() {
  const body = document.getElementById('livePreviewBody');
  if (!body) return;

  const clinic = getActiveClinic();
  const patient = uiState.draft.showQuickPatient
    ? {
        fullName: uiState.draft.quickPatient.fullName || 'New Patient',
        age: uiState.draft.quickPatient.age || '—',
        gender: uiState.draft.quickPatient.gender || '—',
        phone: uiState.draft.quickPatient.phone || '—',
        allergies: uiState.draft.quickPatient.allergies || 'None known',
      }
    : getPatientById(uiState.draft.patientId) || { fullName: 'Select Patient', age: '—', gender: '—', phone: '—', allergies: 'None known' };

  const allergyAnalysis = analyzePatientAllergies(patient.allergies, uiState.draft.medicines);
  const validTests = uiState.draft.tests.filter((t) => t.name.trim());
  const validMeds = uiState.draft.medicines.filter((m) => m.name.trim());

  body.innerHTML = `
    <div style="border-bottom:2px solid var(--primary);padding-bottom:8px;margin-bottom:10px;">
      <div style="font-weight:700;color:var(--primary-ink);">${escapeHtml(clinic.name)}</div>
      <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(clinic.doctorName)} · ${escapeHtml(clinic.specialization)}</div>
    </div>

    <div style="font-size:13px;background:var(--surface-alt);padding:9px 11px;border-radius:8px;border:1px solid var(--border);margin-bottom:10px;">
      <strong>${escapeHtml(patient.fullName)}</strong> · ${escapeHtml(patient.age)}y, ${escapeHtml(patient.gender)}
      <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(patient.phone)}</div>
      ${
        allergyAnalysis.hasAllergies
          ? `<div style="margin-top:5px;"><span class="badge badge-red">Allergy: ${escapeHtml(allergyAnalysis.rawAllergies)}</span></div>`
          : ''
      }
    </div>

    ${
      allergyAnalysis.conflicts.length > 0
        ? `<div class="alert-danger" style="margin-bottom:10px;padding:8px 10px;font-size:12px;">
            <strong>⚠ Allergy Conflict:</strong> ${allergyAnalysis.conflicts
              .map((c) => `${escapeHtml(c.medicineName)} (${escapeHtml(c.matchedAllergy)})`)
              .join(', ')}
          </div>`
        : ''
    }

    <div style="margin-bottom:10px;">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-muted);">Disease / Diagnosis</div>
      <div style="font-weight:600;">${escapeHtml(uiState.draft.disease) || '<span style="color:var(--text-muted);">Not entered yet</span>'}</div>
      ${uiState.draft.symptoms ? `<div style="font-size:12px;color:var(--text-muted);margin-top:2px;">${escapeHtml(uiState.draft.symptoms)}</div>` : ''}
    </div>

    ${
      uiState.draft.uploadedRx
        ? `<div style="margin-bottom:10px;"><span class="badge badge-blue">Uploaded Rx: ${escapeHtml(uiState.draft.uploadedRx.name)}</span></div>`
        : ''
    }

    <div style="margin-bottom:10px;">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-muted);">Required Lab Tests (${validTests.length})</div>
      ${
        validTests.length === 0
          ? `<div style="font-size:12.5px;color:var(--text-muted);">None ordered</div>`
          : `<ul style="margin:4px 0 0 16px;padding:0;font-size:12.5px;">
              ${validTests
                .map(
                  (t) =>
                    `<li><strong>${escapeHtml(t.name)}</strong>${t.instructions ? ` — ${escapeHtml(t.instructions)}` : ''}</li>`
                )
                .join('')}
            </ul>`
      }
    </div>

    <div style="margin-bottom:10px;">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-muted);">Medicines &amp; How to Take (${validMeds.length})</div>
      ${
        validMeds.length === 0
          ? `<div style="font-size:12.5px;color:var(--text-muted);">No medicines added</div>`
          : `<div style="display:flex;flex-direction:column;gap:6px;margin-top:5px;">
              ${validMeds
                .map(
                  (m, idx) => `
                  <div style="font-size:12.5px;padding:7px 9px;background:var(--surface-alt);border:1px solid var(--border);border-radius:7px;">
                    <strong>${idx + 1}. ${escapeHtml(m.name)}</strong> (${escapeHtml(m.dosage)})
                    <div style="color:var(--primary-ink);font-weight:600;margin-top:2px;">
                      ${escapeHtml(m.frequency)} · ${escapeHtml(m.howToTake)} · ${escapeHtml(m.duration)}
                    </div>
                    ${m.notes ? `<div style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(m.notes)}</div>` : ''}
                  </div>
                `
                )
                .join('')}
            </div>`
      }
    </div>

    ${
      uiState.draft.nextAppointmentAt
        ? `
          <div style="padding:8px 10px;background:#f0fdfa;border:1px solid var(--primary-soft);border-radius:8px;font-size:12.5px;margin-bottom:10px;">
            <strong>Next Appointment:</strong> ${escapeHtml(formatDateTime(uiState.draft.nextAppointmentAt))}
            ${uiState.draft.nextAppointmentNotes ? `<div style="color:var(--text-muted);">${escapeHtml(uiState.draft.nextAppointmentNotes)}</div>` : ''}
          </div>
        `
        : ''
    }
    ${(() => {
      const bill = computeDraftBillingSummary();
      if (bill.totalAmount <= 0 && !uiState.draft.editingVisitId) return '';
      return `
        <div style="padding:8px 10px;background:var(--surface-alt);border:1px solid var(--border);border-radius:8px;font-size:12.5px;display:flex;justify-content:space-between;align-items:center;">
          <div>
            <strong>Bill Total: ${escapeHtml(formatCurrency(bill.totalAmount))}</strong>
            <div style="font-size:11.5px;color:var(--text-muted);">
              Consult: ${escapeHtml(formatCurrency(bill.consultationFee))}${
                bill.testsTotal > 0 ? ` · Tests: ${escapeHtml(formatCurrency(bill.testsTotal))}` : ''
              }
            </div>
          </div>
          <span class="badge ${bill.paymentStatus === 'Paid' ? 'badge-green' : 'badge-amber'}">${escapeHtml(bill.paymentStatus)}</span>
        </div>
      `;
    })()}
  `;
}

async function saveDraftConsultation(container) {
  if (uiState.draft.saving) return;

  try {
    let targetPatientId = uiState.draft.patientId;

    if (uiState.draft.showQuickPatient) {
      if (!uiState.draft.quickPatient.fullName.trim() || !uiState.draft.quickPatient.phone.trim()) {
        showToast('Please enter patient full name and phone number.');
        return;
      }
    }

    if (!uiState.draft.showQuickPatient && !targetPatientId) {
      showToast('Please select or add a patient first.');
      return;
    }

    if (!uiState.draft.disease.trim()) {
      showToast('Please enter the disease / diagnosis.');
      return;
    }

    uiState.draft.saving = true;
    renderConsultation(container);

    if (uiState.draft.showQuickPatient) {
      const createdPatient = await createPatient(uiState.draft.quickPatient);
      targetPatientId = createdPatient.id;
    }

    const cleanTests = uiState.draft.tests
      .filter((t) => t.name.trim())
      .map((t) => ({ name: t.name.trim(), instructions: t.instructions.trim(), status: t.status || 'Ordered' }));

    const cleanMeds = uiState.draft.medicines
      .filter((m) => m.name.trim())
      .map((m) => ({
        ...(m.id ? { id: m.id } : {}),
        name: m.name.trim(),
        dosage: m.dosage.trim() || '1 Dose',
        frequency: m.frequency,
        howToTake: m.howToTake,
        duration: m.duration.trim() || '5 days',
        notes: m.notes.trim(),
      }));

    const nextApptIso = uiState.draft.nextAppointmentAt
      ? new Date(uiState.draft.nextAppointmentAt).toISOString()
      : '';
    const wasEditingId = uiState.draft.editingVisitId;
    const billSummary = computeDraftBillingSummary();
    const shouldSaveInvoice =
      billSummary.totalAmount > 0 ||
      billSummary.consultationFee > 0 ||
      billSummary.paymentStatus === 'Paid' ||
      Boolean(wasEditingId && getClinicVisits().find((v) => v.id === wasEditingId)?.invoice);

    const visitPayload = {
      disease: uiState.draft.disease,
      symptoms: uiState.draft.symptoms,
      vitals: uiState.draft.vitals,
      notes: uiState.draft.notes,
      nextAppointmentAt: nextApptIso,
      nextAppointmentNotes: uiState.draft.nextAppointmentNotes,
      uploadedRxId: uiState.draft.uploadedRx ? uiState.draft.uploadedRx.id : null,
      tests: cleanTests,
      medicines: cleanMeds,
      ...(shouldSaveInvoice ? { invoice: billSummary } : {}),
    };

    const visit = wasEditingId
      ? await updateVisit(wasEditingId, visitPayload)
      : await createVisit({ patientId: targetPatientId, ...visitPayload });

    uiState.draft = createEmptyDraft(targetPatientId);
    showToast(wasEditingId ? 'Consultation updated in database!' : 'Consultation saved to database!');
    if (wasEditingId) {
      uiState.currentView = 'visits';
      requestRender();
    } else {
      renderConsultation(container);
    }
    openVisitRxModal(visit.id);
  } catch (err) {
    uiState.draft.saving = false;
    renderConsultation(container);
    showToast(err.message);
  }
}

function bindConsultationEvents(container) {
  container.querySelector('#toggleQuickPatientBtn')?.addEventListener('click', () => {
    uiState.draft.showQuickPatient = !uiState.draft.showQuickPatient;
    renderConsultation(container);
  });

  container.querySelector('#cancelEditVisitBannerBtn')?.addEventListener('click', () => {
    uiState.draft = createEmptyDraft();
    navigate('visits');
  });

  container.querySelector('#editConsultPatientBtn')?.addEventListener('click', () => {
    if (uiState.draft.patientId) openPatientFormModal(uiState.draft.patientId);
  });

  const patSelect = container.querySelector('#consultPatientSelect');
  if (patSelect) {
    patSelect.addEventListener('change', (e) => {
      uiState.draft.patientId = e.target.value;
      renderAllergyAlerts();
      renderConsultationPastReports();
      renderLivePreview();
    });
  }

  if (uiState.draft.showQuickPatient) {
    const bindQp = (id, key) => {
      container.querySelector(id).addEventListener('input', (e) => {
        uiState.draft.quickPatient[key] = e.target.value;
        if (key === 'allergies') {
          renderAllergyAlerts();
        }
        renderLivePreview();
      });
    };
    bindQp('#qpName', 'fullName');
    bindQp('#qpAge', 'age');
    bindQp('#qpGender', 'gender');
    bindQp('#qpPhone', 'phone');
    bindQp('#qpEmail', 'email');
    bindQp('#qpBlood', 'bloodGroup');
    bindQp('#qpAllergies', 'allergies');
  }

  container.querySelector('#diseaseInput').addEventListener('input', (e) => {
    uiState.draft.disease = e.target.value;
    renderLivePreview();
  });

  container.querySelectorAll('[data-disease-chip]').forEach((btn) =>
    btn.addEventListener('click', () => {
      uiState.draft.disease = btn.dataset.diseaseChip;
      container.querySelector('#diseaseInput').value = uiState.draft.disease;
      renderLivePreview();
    })
  );

  container.querySelector('#symptomsInput').addEventListener('input', (e) => {
    uiState.draft.symptoms = e.target.value;
    renderLivePreview();
  });
  container.querySelector('#vitalBp').addEventListener('input', (e) => {
    uiState.draft.vitals.bp = e.target.value;
    renderLivePreview();
  });
  container.querySelector('#vitalTemp').addEventListener('input', (e) => {
    uiState.draft.vitals.temp = e.target.value;
    renderLivePreview();
  });
  container.querySelector('#vitalPulse').addEventListener('input', (e) => {
    uiState.draft.vitals.pulse = e.target.value;
    renderLivePreview();
  });
  container.querySelector('#vitalSpo2').addEventListener('input', (e) => {
    uiState.draft.vitals.spo2 = e.target.value;
    renderLivePreview();
  });
  container.querySelector('#notesInput').addEventListener('input', (e) => {
    uiState.draft.notes = e.target.value;
    renderLivePreview();
  });
  container.querySelector('#nextApptAt').addEventListener('input', (e) => {
    uiState.draft.nextAppointmentAt = e.target.value;
    renderLivePreview();
  });
  container.querySelector('#nextApptNotes').addEventListener('input', (e) => {
    uiState.draft.nextAppointmentNotes = e.target.value;
    renderLivePreview();
  });

  const dropzone = container.querySelector('#rxDropzone');
  const fileInput = container.querySelector('#rxFileInput');

  const handleFile = (file) => {
    if (!file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
    const mime = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : '');
    if (!allowed.includes(mime)) {
      showToast('Please upload a PNG, JPG, WEBP, or PDF file.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      showToast('Maximum prescription file size is 8 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      uiState.draft.uploadingRx = true;
      renderUploadPreview();
      try {
        const uploaded = await uploadPrescriptionFile({
          name: file.name,
          type: mime,
          dataUrl: reader.result,
        });
        uiState.draft.uploadedRx = uploaded;
        showToast(`Uploaded to server: ${uploaded.name}`);
      } catch (err) {
        showToast(err.message);
      } finally {
        uiState.draft.uploadingRx = false;
        renderUploadPreview();
        renderLivePreview();
      }
    };
    reader.readAsDataURL(file);
  };

  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('drag-over');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag-over');
    handleFile(e.dataTransfer.files[0]);
  });
  fileInput.addEventListener('change', (e) => handleFile(e.target.files[0]));

  container.querySelectorAll('[data-test-preset]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const preset = TEST_PRESETS[Number(btn.dataset.testPreset)];
      if (!preset) return;
      if (uiState.draft.tests.some((t) => t.name.toLowerCase() === preset.name.toLowerCase())) {
        showToast(`${preset.name} is already added`);
        return;
      }
      uiState.draft.tests.push({ name: preset.name, instructions: preset.instructions, status: 'Ordered' });
      renderTestsBuilder();
      renderConsultationBilling();
      renderLivePreview();
    })
  );

  container.querySelector('#addTestRowBtn').addEventListener('click', () => {
    uiState.draft.tests.push({ name: '', instructions: '', status: 'Ordered' });
    renderTestsBuilder();
    renderConsultationBilling();
    renderLivePreview();
  });

  container.querySelectorAll('[data-med-preset]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const preset = MEDICINE_PRESETS[Number(btn.dataset.medPreset)];
      if (!preset) return;
      if (uiState.draft.medicines.length === 1 && !uiState.draft.medicines[0].name.trim()) {
        uiState.draft.medicines[0] = { ...preset };
      } else {
        uiState.draft.medicines.push({ ...preset });
      }
      renderMedsBuilder();
      renderAllergyAlerts();
      renderLivePreview();
    })
  );

  container.querySelector('#addMedRowBtn').addEventListener('click', () => {
    uiState.draft.medicines.push({
      name: '',
      dosage: '1 Tablet',
      frequency: FREQUENCY_OPTIONS[0],
      howToTake: HOW_TO_TAKE_OPTIONS[0],
      duration: '5 days',
      notes: '',
    });
    renderMedsBuilder();
    renderAllergyAlerts();
    renderLivePreview();
  });

  container.querySelector('#resetDraftBtn').addEventListener('click', () => {
    if (uiState.draft.editingVisitId) {
      uiState.draft = createEmptyDraft();
      navigate('visits');
      return;
    }
    uiState.draft = createEmptyDraft(uiState.draft.patientId);
    renderConsultation(container);
    showToast('Consultation form cleared');
  });

  container.querySelector('#saveConsultBtn').addEventListener('click', () => saveDraftConsultation(container));
}

export function renderConsultation(container) {
  const patients = getClinicPatients();
  if (!uiState.draft.patientId && !uiState.draft.showQuickPatient && patients.length > 0) {
    uiState.draft.patientId = patients[0].id;
  }
  const isEditing = Boolean(uiState.draft.editingVisitId);
  const editingPatient = isEditing ? getPatientById(uiState.draft.patientId) : null;

  container.innerHTML = `
    ${
      isEditing
        ? `
          <div class="card" style="margin-bottom:16px;border-color:var(--primary);background:#f0fdfa;">
            <div class="card-body" style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 16px;">
              <div>
                <strong>Editing Existing Consultation</strong>
                <div style="font-size:12.5px;color:var(--text-muted);">
                  Changes to vitals, medicines, tests, or next appointment will update this record and sync to the Patient Portal.
                </div>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" id="cancelEditVisitBannerBtn">Cancel Edit</button>
            </div>
          </div>
        `
        : ''
    }
    <div class="consult-layout">
      <div>
        <div class="card">
          <div class="card-header">
            <h2 class="card-title"><span class="step-num">1</span> Patient Details</h2>
            ${
              isEditing
                ? `<span class="badge badge-teal">Locked to Visit Patient</span>`
                : `<button type="button" class="btn btn-secondary btn-sm" id="toggleQuickPatientBtn">
                    ${uiState.draft.showQuickPatient ? 'Select Existing Patient' : '+ Quick Add New Patient'}
                  </button>`
            }
          </div>
          <div class="card-body">
            ${
              isEditing
                ? `
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
                    <div>
                      <strong>${escapeHtml(editingPatient ? editingPatient.fullName : 'Unknown Patient')}</strong>
                      <div style="font-size:12.5px;color:var(--text-muted);">
                        ${
                          editingPatient
                            ? `${escapeHtml(editingPatient.age)}y · ${escapeHtml(editingPatient.gender)} · ${escapeHtml(editingPatient.phone)}${
                                editingPatient.email ? ` · ${escapeHtml(editingPatient.email)}` : ''
                              }`
                            : ''
                        }
                      </div>
                    </div>
                    ${
                      editingPatient
                        ? `<button type="button" class="btn btn-secondary btn-sm" id="editConsultPatientBtn">Edit Patient Info</button>`
                        : ''
                    }
                  </div>
                `
                : uiState.draft.showQuickPatient
                ? `
                  <div class="form-grid-3">
                    <div class="field">
                      <label for="qpName">Patient Full Name *</label>
                      <input id="qpName" type="text" placeholder="e.g., Suresh Patel" value="${escapeHtml(uiState.draft.quickPatient.fullName)}" />
                    </div>
                    <div class="field">
                      <label for="qpAge">Age (Years) *</label>
                      <input id="qpAge" type="number" min="0" max="120" placeholder="e.g., 36" value="${escapeHtml(uiState.draft.quickPatient.age)}" />
                    </div>
                    <div class="field">
                      <label for="qpGender">Gender</label>
                      <select id="qpGender">
                        ${['Male', 'Female', 'Other']
                          .map((g) => `<option ${uiState.draft.quickPatient.gender === g ? 'selected' : ''}>${g}</option>`)
                          .join('')}
                      </select>
                    </div>
                    <div class="field">
                      <label for="qpPhone">Phone Number *</label>
                      <input id="qpPhone" type="tel" placeholder="+91 98..." value="${escapeHtml(uiState.draft.quickPatient.phone)}" />
                    </div>
                    <div class="field">
                      <label for="qpEmail">Patient Email (Optional)</label>
                      <input id="qpEmail" type="email" placeholder="patient@example.com" value="${escapeHtml(uiState.draft.quickPatient.email)}" />
                    </div>
                    <div class="field">
                      <label for="qpBlood">Blood Group</label>
                      <select id="qpBlood">
                        ${['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'Unknown']
                          .map((bg) => `<option ${uiState.draft.quickPatient.bloodGroup === bg ? 'selected' : ''}>${bg}</option>`)
                          .join('')}
                      </select>
                    </div>
                    <div class="field span-2">
                      <label for="qpAllergies">Allergies</label>
                      <input id="qpAllergies" type="text" placeholder="e.g., Penicillin or None" value="${escapeHtml(uiState.draft.quickPatient.allergies)}" />
                    </div>
                  </div>
                `
                : `
                  <div class="field">
                    <label for="consultPatientSelect">Choose Registered Patient</label>
                    <select id="consultPatientSelect">
                      ${
                        patients.length === 0
                          ? `<option value="">No patients yet — click "+ Quick Add New Patient"</option>`
                          : patients
                              .map(
                                (p) =>
                                  `<option value="${escapeHtml(p.id)}" ${p.id === uiState.draft.patientId ? 'selected' : ''}>${escapeHtml(
                                    p.fullName
                                  )} (${escapeHtml(p.age)}y, ${escapeHtml(p.gender)}) — ${escapeHtml(p.phone)}</option>`
                              )
                              .join('')
                      }
                    </select>
                  </div>
                `
            }
            <div id="consultAllergyAlert"></div>
            <div id="consultPastReports"></div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title"><span class="step-num">2</span> Disease / Diagnosis &amp; Clinical Notes</h2>
          </div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field span-2">
                <label for="diseaseInput">Disease / Diagnosis *</label>
                <input id="diseaseInput" type="text" placeholder="e.g., Viral Fever, Type 2 Diabetes, Acute Gastritis" value="${escapeHtml(uiState.draft.disease)}" />
                <div class="chip-row" id="diseasePresetRow">
                  ${DISEASE_PRESETS.map(
                    (d) => `<button type="button" class="chip" data-disease-chip="${escapeHtml(d)}">${escapeHtml(d)}</button>`
                  ).join('')}
                </div>
              </div>
              <div class="field span-2">
                <label for="symptomsInput">Symptoms / Chief Complaints</label>
                <input id="symptomsInput" type="text" placeholder="e.g., Fever since 2 days, headache, dry cough" value="${escapeHtml(uiState.draft.symptoms)}" />
              </div>
            </div>

            <div class="form-grid-4" style="margin-top:12px;">
              <div class="field">
                <label for="vitalBp">BP (mmHg)</label>
                <input id="vitalBp" type="text" placeholder="120/80" value="${escapeHtml(uiState.draft.vitals.bp)}" />
              </div>
              <div class="field">
                <label for="vitalTemp">Temperature</label>
                <input id="vitalTemp" type="text" placeholder="98.6°F" value="${escapeHtml(uiState.draft.vitals.temp)}" />
              </div>
              <div class="field">
                <label for="vitalPulse">Pulse</label>
                <input id="vitalPulse" type="text" placeholder="78 bpm" value="${escapeHtml(uiState.draft.vitals.pulse)}" />
              </div>
              <div class="field">
                <label for="vitalSpo2">SpO2</label>
                <input id="vitalSpo2" type="text" placeholder="99%" value="${escapeHtml(uiState.draft.vitals.spo2)}" />
              </div>
            </div>

            <div class="field" style="margin-top:12px;">
              <label for="notesInput">Doctor Advice / Follow-up Notes</label>
              <textarea id="notesInput" rows="2" placeholder="e.g., Drink plenty of fluids, avoid spicy food, follow up in 5 days.">${escapeHtml(uiState.draft.notes)}</textarea>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title"><span class="step-num">3</span> Upload Prescription (Saved to Clinic File Vault)</h2>
          </div>
          <div class="card-body">
            <div id="rxDropzone" class="dropzone" tabindex="0" role="button" aria-label="Upload prescription file">
              <input id="rxFileInput" type="file" accept="image/png,image/jpeg,image/webp,.pdf" class="hidden" />
              <div class="dropzone-title">Click to upload or drag &amp; drop prescription here</div>
              <div class="dropzone-sub">PNG, JPG, WEBP, or PDF up to 8 MB (accessible to clinic &amp; patient)</div>
            </div>
            <div id="rxUploadPreview"></div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title"><span class="step-num">4</span> Required Lab &amp; Diagnostic Tests</h2>
            <button type="button" class="btn btn-secondary btn-sm" id="addTestRowBtn">+ Add Custom Test</button>
          </div>
          <div class="card-body">
            <div style="font-size:12px;color:var(--text-muted);margin-bottom:6px;">Quick-add common tests:</div>
            <div class="chip-row" style="margin-bottom:14px;">
              ${TEST_PRESETS.map(
                (t, idx) => `<button type="button" class="chip" data-test-preset="${idx}">+ ${escapeHtml(t.name)}</button>`
              ).join('')}
            </div>
            <div id="testsBuilderList" class="builder-list"></div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title"><span class="step-num">5</span> Medicines &amp; How to Take Them</h2>
            <button type="button" class="btn btn-secondary btn-sm" id="addMedRowBtn">+ Add Medicine</button>
          </div>
          <div class="card-body">
            <div style="font-size:12px;color:var(--text-muted);margin-bottom:6px;">Quick-add common medicines:</div>
            <div class="chip-row" style="margin-bottom:14px;">
              ${MEDICINE_PRESETS.map(
                (m, idx) => `<button type="button" class="chip" data-med-preset="${idx}">+ ${escapeHtml(m.name)}</button>`
              ).join('')}
            </div>
            <div id="medsAllergyAlert"></div>
            <div id="medsBuilderList" class="builder-list"></div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title"><span class="step-num">6</span> Next Follow-Up Appointment</h2>
          </div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field">
                <label for="nextApptAt">Next Appointment Date &amp; Time</label>
                <input id="nextApptAt" type="datetime-local" value="${escapeHtml(uiState.draft.nextAppointmentAt)}" />
              </div>
              <div class="field">
                <label for="nextApptNotes">Appointment Purpose / Note</label>
                <input id="nextApptNotes" type="text" placeholder="e.g., Review blood test reports" value="${escapeHtml(uiState.draft.nextAppointmentNotes)}" />
              </div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title"><span class="step-num">7</span> Billing, Consultation Fee &amp; Test Charges</h2>
            <span id="consultBillingTotal" class="badge badge-teal">Total: ${escapeHtml(formatCurrency(computeDraftBillingSummary().totalAmount))}</span>
          </div>
          <div class="card-body" id="consultBillingBody"></div>
        </div>

        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px;">
          <button type="button" class="btn btn-secondary" id="resetDraftBtn">
            ${isEditing ? 'Cancel Edit' : 'Clear Form'}
          </button>
          <button type="button" class="btn btn-primary" id="saveConsultBtn" ${uiState.draft.saving || uiState.draft.uploadingRx ? 'disabled' : ''}>
            ${uiState.draft.saving ? 'Saving...' : isEditing ? 'Update Consultation & View Rx' : 'Save Consultation & Generate Rx'}
          </button>
        </div>
      </div>

      <div class="card sticky-preview">
        <div class="card-header">
          <h2 class="card-title">Live Rx Summary Preview</h2>
          <span class="badge badge-teal">Auto-Updating</span>
        </div>
        <div class="card-body" id="livePreviewBody"></div>
      </div>
    </div>
  `;

  bindConsultationEvents(container);
  renderUploadPreview();
  renderTestsBuilder();
  renderMedsBuilder();
  renderConsultationBilling();
  renderAllergyAlerts();
  renderConsultationPastReports();
  renderLivePreview();
}
