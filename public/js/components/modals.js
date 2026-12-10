import {
  getActiveClinic,
  getClinicVisits,
  getPatientDashboard,
  getPatientById,
  getPatientVisits,
  sendPatientVisitMessage,
  sendDoctorVisitMessage,
  fetchClinicPatientReports,
  createPatient,
  updatePatient,
  deletePatient,
  updateVisit,
  updateVisitVitals,
  deleteVisit,
  saveVisitInvoice,
} from '../store.js';
import {
  escapeHtml,
  formatDate,
  formatDateTime,
  toLocalDateTimeInputValue,
  formatBytes,
  formatCurrency,
  showToast,
  computeVisitAdherence,
  buildPatientWhatsappSummary,
  renderVitalsChartsHtml,
} from '../utils.js';
import { uiState, createEmptyDraft, isClinicalUser, navigate } from '../state.js';

export function openModal(html) {
  const root = document.getElementById('modalRoot');
  root.innerHTML = html;
  root.classList.remove('hidden');
  root.onclick = (e) => {
    if (e.target === root) closeModal();
  };
  root.querySelectorAll('[data-close-modal]').forEach((btn) => btn.addEventListener('click', closeModal));
}

export function closeModal() {
  uiState.activeChatContext = null;
  const root = document.getElementById('modalRoot');
  root.classList.add('hidden');
  root.innerHTML = '';
}

export function openPatientFormModal(patientId = null) {
  const existing = patientId ? getPatientById(patientId) : null;
  const isEdit = Boolean(existing);
  const genders = ['Female', 'Male', 'Other'];
  const bloodGroups = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'Unknown'];
  const currentGender = existing?.gender || 'Female';
  const currentBlood = existing?.bloodGroup || 'O+';

  openModal(`
    <div class="modal-card" style="max-width:560px;">
      <div class="modal-header">
        <strong>${isEdit ? `Edit Patient: ${escapeHtml(existing.fullName)}` : 'Register New Patient'}</strong>
        <button class="btn btn-secondary btn-sm" data-close-modal>Close</button>
      </div>
      <div class="modal-body">
        ${
          isEdit
            ? `<div style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px;">
                Updating the phone number or email automatically links or refreshes this patient's Patient Portal access.
              </div>`
            : ''
        }
        <form id="patientModalForm" class="form-grid">
          <div class="field span-2">
            <label for="mpName">Full Name *</label>
            <input id="mpName" type="text" required placeholder="e.g., Meera Krishnan" value="${escapeHtml(existing?.fullName || '')}" />
          </div>
          <div class="field">
            <label for="mpAge">Age *</label>
            <input id="mpAge" type="number" min="0" max="120" required placeholder="32" value="${escapeHtml(existing ? String(existing.age) : '')}" />
          </div>
          <div class="field">
            <label for="mpGender">Gender</label>
            <select id="mpGender">
              ${genders.map((g) => `<option ${currentGender === g ? 'selected' : ''}>${g}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="mpPhone">Phone *</label>
            <input id="mpPhone" type="tel" required placeholder="+91 98..." value="${escapeHtml(existing?.phone || '')}" />
          </div>
          <div class="field">
            <label for="mpEmail">Patient Email (For Portal Link)</label>
            <input id="mpEmail" type="email" placeholder="meera@example.com" value="${escapeHtml(existing?.email || '')}" />
          </div>
          <div class="field">
            <label for="mpBlood">Blood Group</label>
            <select id="mpBlood">
              ${bloodGroups.map((bg) => `<option ${currentBlood === bg ? 'selected' : ''}>${bg}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="mpAllergies">Known Allergies</label>
            <input id="mpAllergies" type="text" placeholder="e.g., Sulfa drugs, None known" value="${escapeHtml(existing?.allergies || '')}" />
          </div>
          <div class="span-2" style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:6px;">
            <div>
              ${isEdit && isClinicalUser() ? `<button type="button" class="btn btn-danger btn-sm" id="deletePatientModalBtn">Delete Patient</button>` : ''}
            </div>
            <div style="display:flex;gap:8px;">
              <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
              <button type="submit" class="btn btn-primary">${isEdit ? 'Save Changes' : 'Save Patient'}</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `);

  document.getElementById('patientModalForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      fullName: document.getElementById('mpName').value,
      age: document.getElementById('mpAge').value,
      gender: document.getElementById('mpGender').value,
      phone: document.getElementById('mpPhone').value,
      email: document.getElementById('mpEmail').value,
      bloodGroup: document.getElementById('mpBlood').value,
      allergies: document.getElementById('mpAllergies').value,
    };
    try {
      if (isEdit) {
        const updated = await updatePatient(existing.id, payload);
        closeModal();
        showToast(
          updated.patientAccountId
            ? `Updated ${updated.fullName} (linked to Patient Portal)`
            : `Updated ${updated.fullName}`
        );
      } else {
        const p = await createPatient(payload);
        closeModal();
        showToast(`Patient ${p.fullName} saved`);
      }
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('deletePatientModalBtn')?.addEventListener('click', async () => {
    if (!window.confirm(`Delete ${existing.fullName} and all of their consultations from this clinic?`)) {
      return;
    }
    try {
      await deletePatient(existing.id);
      if (uiState.draft.patientId === existing.id) {
        uiState.draft = createEmptyDraft();
      }
      closeModal();
      showToast(`Deleted patient ${existing.fullName}`);
    } catch (err) {
      showToast(err.message);
    }
  });
}

export function openRescheduleVisitModal(visitId) {
  const visit = getClinicVisits().find((v) => v.id === visitId);
  if (!visit) return;
  const patient = getPatientById(visit.patientId);

  openModal(`
    <div class="modal-card" style="max-width:500px;">
      <div class="modal-header">
        <strong>Reschedule Next Appointment</strong>
        <button class="btn btn-secondary btn-sm" data-close-modal>Close</button>
      </div>
      <div class="modal-body">
        <div style="margin-bottom:12px;font-size:13px;color:var(--text-muted);">
          <strong>${escapeHtml(patient ? patient.fullName : 'Patient')}</strong> · ${escapeHtml(visit.disease)}
        </div>
        <form id="rescheduleVisitForm" class="form-grid" style="grid-template-columns:1fr;">
          <div class="field">
            <label for="rsApptAt">Next Appointment Date &amp; Time</label>
            <input id="rsApptAt" type="datetime-local" value="${escapeHtml(toLocalDateTimeInputValue(visit.nextAppointmentAt))}" />
          </div>
          <div class="field">
            <label for="rsApptNotes">Appointment Purpose / Note</label>
            <input id="rsApptNotes" type="text" placeholder="e.g., Review lab reports" value="${escapeHtml(visit.nextAppointmentNotes || '')}" />
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:6px;">
            <button type="button" class="btn btn-secondary btn-sm" id="clearApptBtn">Clear Appointment</button>
            <div style="display:flex;gap:8px;">
              <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
              <button type="submit" class="btn btn-primary">Save Appointment</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `);

  document.getElementById('clearApptBtn').addEventListener('click', async () => {
    try {
      await updateVisit(visit.id, { nextAppointmentAt: '', nextAppointmentNotes: '' });
      closeModal();
      showToast('Follow-up appointment cleared');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('rescheduleVisitForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawDate = document.getElementById('rsApptAt').value;
    const nextAppointmentAt = rawDate ? new Date(rawDate).toISOString() : '';
    const nextAppointmentNotes = document.getElementById('rsApptNotes').value.trim();
    try {
      await updateVisit(visit.id, { nextAppointmentAt, nextAppointmentNotes });
      closeModal();
      showToast(nextAppointmentAt ? 'Appointment rescheduled!' : 'Follow-up appointment cleared');
    } catch (err) {
      showToast(err.message);
    }
  });
}

export async function confirmDeleteVisit(visitId) {
  const visit = getClinicVisits().find((v) => v.id === visitId);
  if (!visit) return;
  if (!window.confirm(`Delete consultation "${visit.disease}" (${formatDate(visit.visitDate)})?`)) {
    return;
  }
  try {
    await deleteVisit(visit.id);
    closeModal();
    showToast('Consultation deleted');
  } catch (err) {
    showToast(err.message);
  }
}

export function openPatientHistoryModal(patientId) {
  const patient = getPatientById(patientId);
  if (!patient) return;
  const visits = getPatientVisits(patientId);
  const pastReports = patient.pastReports || [];

  openModal(`
    <div class="modal-card">
      <div class="modal-header">
        <div>
          <strong>${escapeHtml(patient.fullName)}</strong>
          <span style="font-size:12.5px;color:var(--text-muted);margin-left:8px;">
            ${escapeHtml(patient.age)}y · ${escapeHtml(patient.gender)} · ${escapeHtml(patient.phone)}${
              patient.email ? ` · ${escapeHtml(patient.email)}` : ''
            } · Blood: ${escapeHtml(patient.bloodGroup)}
          </span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-secondary btn-sm" id="modalEditPatientBtn">Edit Patient</button>
          ${isClinicalUser() ? `<button class="btn btn-primary btn-sm" id="modalStartConsultBtn">+ New Consultation</button>` : ''}
          <button class="btn btn-secondary btn-sm" data-close-modal>Close</button>
        </div>
      </div>
      <div class="modal-body">
        <div style="margin-bottom:14px;font-size:13px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
          <span><strong>Known Allergies:</strong> <span class="badge badge-red">${escapeHtml(patient.allergies)}</span></span>
          <span class="badge ${patient.patientAccountId ? 'badge-green' : 'badge-slate'}">
            ${patient.patientAccountId ? 'Patient Portal Linked' : 'Not Linked to Patient Portal'}
          </span>
        </div>

        <div style="margin-bottom:16px;padding:12px;border:1px solid var(--border);border-radius:10px;background:#fff;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
            <strong style="font-size:13.5px;">Patient-Uploaded Past Reports &amp; Prior Rx (${pastReports.length})</strong>
            <button class="btn btn-secondary btn-sm" id="modalRefreshReportsBtn">Refresh</button>
          </div>
          ${
            pastReports.length === 0
              ? `<div style="font-size:12.5px;color:var(--text-muted);">No outside reports uploaded by this patient yet.</div>`
              : pastReports
                  .map(
                    (r) => `
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;margin-bottom:6px;background:var(--surface-alt);font-size:12.5px;">
                      <div>
                        <strong>${escapeHtml(r.title)}</strong>
                        <span class="badge badge-blue" style="margin-left:6px;">${escapeHtml(r.category)}</span>
                        <div style="font-size:11.5px;color:var(--text-muted);">
                          ${r.reportDate ? `${escapeHtml(formatDate(r.reportDate))} · ` : ''}${escapeHtml(r.name)} (${escapeHtml(formatBytes(r.size))})${
                            r.notes ? ` · ${escapeHtml(r.notes)}` : ''
                          }
                        </div>
                      </div>
                      <button class="btn btn-secondary btn-sm" data-modal-view-report="${escapeHtml(r.id)}">View</button>
                    </div>
                  `
                  )
                  .join('')
          }
        </div>
        ${
          visits.length > 0
            ? `
        <div style="margin-bottom:16px;padding:12px;border:1px solid var(--border);border-radius:10px;background:#fff;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;">
            <strong style="font-size:13.5px;">Vitals History Trends</strong>
            <span class="badge badge-teal">${visits.length} Visit${visits.length === 1 ? '' : 's'}</span>
          </div>
          ${renderVitalsChartsHtml(visits)}
        </div>`
            : ''
        }
        ${
          visits.length === 0
            ? `<div class="empty-state">No consultations recorded for this patient yet.</div>`
            : visits
                .map(
                  (v) => `
                  <div style="border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:12px;background:var(--surface-alt);">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
                      <div>
                        <strong style="font-size:15px;">${escapeHtml(v.disease)}</strong>
                        <div style="font-size:12px;color:var(--text-muted);">${formatDateTime(v.visitDate)}</div>
                      </div>
                      <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        <button class="btn btn-secondary btn-sm" data-modal-vitals="${escapeHtml(v.id)}">Vitals</button>
                        <button class="btn btn-secondary btn-sm" data-modal-bill="${escapeHtml(v.id)}">${v.invoice ? 'Receipt / Bill' : '+ Bill'}</button>
                        <button class="btn btn-secondary btn-sm" data-modal-rx="${escapeHtml(v.id)}">Print / View Rx</button>
                        ${
                          isClinicalUser()
                            ? `
                              <button class="btn btn-secondary btn-sm" data-modal-chat="${escapeHtml(v.id)}">Q&amp;A (${(v.messages || []).length})</button>
                              <button class="btn btn-secondary btn-sm" data-modal-edit-visit="${escapeHtml(v.id)}">Edit</button>
                              <button class="btn btn-secondary btn-sm" data-modal-reschedule="${escapeHtml(v.id)}">Reschedule</button>
                            `
                            : ''
                        }
                      </div>
                    </div>
                    ${v.symptoms ? `<div style="font-size:13px;margin-top:8px;"><strong>Symptoms:</strong> ${escapeHtml(v.symptoms)}</div>` : ''}
                    ${
                      v.tests.length > 0
                        ? `<div style="font-size:13px;margin-top:8px;"><strong>Tests Required:</strong> ${v.tests
                            .map((t) => `${escapeHtml(t.name)} (${escapeHtml(t.status)})`)
                            .join(', ')}</div>`
                        : ''
                    }
                    ${
                      v.medicines.length > 0
                        ? (() => {
                            const adh = computeVisitAdherence(v);
                            const medNameById = new Map(v.medicines.map((m) => [m.id, m.name]));
                            const recentTaken = (v.adherence || []).slice(0, 4);
                            return `
                              <div style="font-size:13px;margin-top:8px;"><strong>Medicines:</strong> ${v.medicines
                                .map((m) => `${escapeHtml(m.name)} — ${escapeHtml(m.frequency)}, ${escapeHtml(m.howToTake)}`)
                                .join(' | ')}</div>
                              <div style="margin-top:8px;padding:8px 10px;background:#fff;border:1px solid var(--border);border-radius:8px;">
                                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12.5px;">
                                  <strong>Medicine Adherence Tracker</strong>
                                  <span class="badge ${adh.takenCount > 0 ? 'badge-green' : 'badge-slate'}">
                                    ${adh.takenCount} / ${adh.totalCount} doses taken (${adh.percent}%)
                                  </span>
                                </div>
                                ${
                                  recentTaken.length > 0
                                    ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:5px;">
                                        Recent doses taken: ${recentTaken
                                          .map(
                                            (a) =>
                                              `${escapeHtml(a.doseDate)} (${escapeHtml(a.doseSlot)}: ${escapeHtml(
                                                medNameById.get(a.medicineId) || 'Medicine'
                                              )})`
                                          )
                                          .join(' · ')}
                                      </div>`
                                    : `<div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">Patient has not checked off any doses yet.</div>`
                                }
                              </div>
                            `;
                          })()
                        : ''
                    }
                    ${
                      v.nextAppointmentAt
                        ? `<div style="font-size:12.5px;margin-top:8px;color:var(--primary-ink);"><strong>Next Appointment:</strong> ${escapeHtml(formatDateTime(v.nextAppointmentAt))}</div>`
                        : ''
                    }
                    ${
                      v.invoice
                        ? `<div style="font-size:12.5px;margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                            <strong>Invoice (${escapeHtml(v.invoice.invoiceNumber)}):</strong> ${escapeHtml(formatCurrency(v.invoice.totalAmount))}
                            <span class="badge ${v.invoice.paymentStatus === 'Paid' ? 'badge-green' : 'badge-amber'}">${escapeHtml(v.invoice.paymentStatus)}</span>
                          </div>`
                        : ''
                    }
                    ${
                      v.uploadedRx
                        ? `<div style="margin-top:8px;"><span class="badge badge-blue">Uploaded Rx: ${escapeHtml(v.uploadedRx.name)}</span></div>`
                        : ''
                    }
                  </div>
                `
                )
                .join('')
        }
      </div>
    </div>
  `);

  document.getElementById('modalEditPatientBtn').addEventListener('click', () => {
    openPatientFormModal(patient.id);
  });
  document.getElementById('modalRefreshReportsBtn')?.addEventListener('click', async () => {
    try {
      await fetchClinicPatientReports(patient.id);
      openPatientHistoryModal(patient.id);
      showToast('Past reports refreshed');
    } catch (err) {
      showToast(err.message);
    }
  });
  document.querySelectorAll('[data-modal-view-report]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const rep = pastReports.find((r) => r.id === btn.dataset.modalViewReport);
      if (rep) openAttachmentModal(rep);
    })
  );
  document.getElementById('modalStartConsultBtn')?.addEventListener('click', () => {
    closeModal();
    navigate('consultation', { patientId: patient.id });
  });
  document.querySelectorAll('[data-modal-vitals]').forEach((btn) =>
    btn.addEventListener('click', () => openVitalsEditorModal(btn.dataset.modalVitals))
  );
  document.querySelectorAll('[data-modal-edit-visit]').forEach((btn) =>
    btn.addEventListener('click', () => {
      closeModal();
      navigate('consultation', { editVisitId: btn.dataset.modalEditVisit });
    })
  );
  document.querySelectorAll('[data-modal-reschedule]').forEach((btn) =>
    btn.addEventListener('click', () => openRescheduleVisitModal(btn.dataset.modalReschedule))
  );
  document.querySelectorAll('[data-modal-chat]').forEach((btn) =>
    btn.addEventListener('click', () => openVisitChatModal(btn.dataset.modalChat, 'doctor'))
  );
  document.querySelectorAll('[data-modal-bill]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const v = getClinicVisits().find((item) => item.id === btn.dataset.modalBill);
      if (v?.invoice) openVisitReceiptModal(v.id);
      else if (v) openInvoiceEditorModal(v.id);
    })
  );
  document.querySelectorAll('[data-modal-rx]').forEach((btn) =>
    btn.addEventListener('click', () => openVisitRxModal(btn.dataset.modalRx))
  );
}

function getVisitForChat(visitId, role) {
  if (role === 'patient') {
    const dash = getPatientDashboard();
    return (dash?.visits || []).find((v) => v.id === visitId) || null;
  }
  return getClinicVisits().find((v) => v.id === visitId) || null;
}

function renderChatMessagesHtml(messages, viewerRole) {
  if (!messages || messages.length === 0) {
    return `<div class="empty-state" style="padding:24px 12px;">
      No follow-up questions yet. ${
        viewerRole === 'patient'
          ? 'Ask your doctor a question about your medicines, dosage, or symptoms below.'
          : 'When the patient sends a post-visit question, it will appear here in real time.'
      }
    </div>`;
  }
  return messages
    .map((m) => {
      const isSelf = m.senderRole === viewerRole;
      return `
        <div class="chat-bubble ${isSelf ? 'chat-self' : 'chat-other'}">
          <div class="chat-meta">
            <strong>${escapeHtml(m.senderName)}</strong>
            <span>${escapeHtml(formatDateTime(m.createdAt))}</span>
          </div>
          <div class="chat-text">${escapeHtml(m.message)}</div>
        </div>
      `;
    })
    .join('');
}

export function refreshOpenVisitChat() {
  if (!uiState.activeChatContext) return;
  const listEl = document.getElementById('visitChatMessages');
  if (!listEl) {
    uiState.activeChatContext = null;
    return;
  }
  const visit = getVisitForChat(uiState.activeChatContext.visitId, uiState.activeChatContext.role);
  if (!visit) return;
  listEl.innerHTML = renderChatMessagesHtml(visit.messages || [], uiState.activeChatContext.role);
  listEl.scrollTop = listEl.scrollHeight;
}

export function openVisitChatModal(visitId, role) {
  const visit = getVisitForChat(visitId, role);
  if (!visit) return;
  const patient = role === 'doctor' ? getPatientById(visit.patientId) : null;
  uiState.activeChatContext = { visitId, role };

  openModal(`
    <div class="modal-card" style="max-width:640px;">
      <div class="modal-header">
        <div>
          <strong>Follow-Up Q&amp;A · ${escapeHtml(visit.disease)}</strong>
          <div style="font-size:12px;color:var(--text-muted);">
            ${
              role === 'patient'
                ? `${escapeHtml(visit.doctor?.name || 'Doctor')} (${escapeHtml(visit.doctor?.clinicName || '')})`
                : `Patient: ${escapeHtml(patient?.fullName || 'Patient')} · Visit on ${escapeHtml(formatDate(visit.visitDate))}`
            }
          </div>
        </div>
        <button class="btn btn-secondary btn-sm" data-close-modal>Close</button>
      </div>
      <div class="modal-body" id="visitChatModalBody">
        <div id="visitChatMessages" class="chat-thread">
          ${renderChatMessagesHtml(visit.messages || [], role)}
        </div>
        <form id="visitChatForm" style="display:flex;gap:8px;margin-top:12px;">
          <input
            id="visitChatInput"
            type="text"
            required
            maxlength="2000"
            style="flex:1;padding:9px 11px;border:1px solid var(--border-strong);border-radius:8px;"
            placeholder="${
              role === 'patient'
                ? 'e.g., Should I stop this tablet if fever goes down?'
                : 'Write a reply to your patient...'
            }"
          />
          <button type="submit" class="btn btn-primary" id="visitChatSendBtn">Send</button>
        </form>
      </div>
    </div>
  `);

  const listEl = document.getElementById('visitChatMessages');
  if (listEl) listEl.scrollTop = listEl.scrollHeight;
  document.getElementById('visitChatInput')?.focus();

  document.getElementById('visitChatForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('visitChatInput');
    const sendBtn = document.getElementById('visitChatSendBtn');
    const text = input?.value.trim();
    if (!text) return;

    if (sendBtn) sendBtn.disabled = true;
    try {
      if (role === 'patient') {
        await sendPatientVisitMessage(visitId, text);
      } else {
        await sendDoctorVisitMessage(visitId, text);
      }
      if (input) input.value = '';
      refreshOpenVisitChat();
      input?.focus();
    } catch (err) {
      showToast(err.message);
    } finally {
      if (sendBtn) sendBtn.disabled = false;
    }
  });
}

export function openVisitRxModal(visitId) {
  const clinic = getActiveClinic();
  const visit = getClinicVisits().find((v) => v.id === visitId);
  if (!visit) return;
  const patient = getPatientById(visit.patientId) || {
    fullName: 'Unknown Patient',
    age: '—',
    gender: '—',
    phone: '—',
    bloodGroup: '—',
  };
  renderPrintableRxModal(clinic, patient, visit);
}

export function openVitalsEditorModal(visitId) {
  const visit = getClinicVisits().find((v) => v.id === visitId);
  if (!visit) return;
  const patient = getPatientById(visit.patientId);
  const vitals = visit.vitals || {};

  openModal(`
    <div class="modal-card" style="max-width:500px;">
      <div class="modal-header">
        <strong>Enter / Update Patient Vitals</strong>
        <button class="btn btn-secondary btn-sm" data-close-modal>Close</button>
      </div>
      <div class="modal-body">
        <div style="font-size:13px;color:var(--text-muted);margin-bottom:12px;">
          <strong>${escapeHtml(patient ? patient.fullName : 'Patient')}</strong> · ${escapeHtml(visit.disease)} (${escapeHtml(formatDate(visit.visitDate))})
        </div>
        <form id="vitalsEditorForm" class="form-grid">
          <div class="field">
            <label for="veBp">BP (mmHg)</label>
            <input id="veBp" type="text" placeholder="120/80" value="${escapeHtml(vitals.bp || '')}" />
          </div>
          <div class="field">
            <label for="veTemp">Temperature</label>
            <input id="veTemp" type="text" placeholder="98.6°F" value="${escapeHtml(vitals.temp || '')}" />
          </div>
          <div class="field">
            <label for="vePulse">Pulse Rate</label>
            <input id="vePulse" type="text" placeholder="78 bpm" value="${escapeHtml(vitals.pulse || '')}" />
          </div>
          <div class="field">
            <label for="veSpo2">SpO2</label>
            <input id="veSpo2" type="text" placeholder="99%" value="${escapeHtml(vitals.spo2 || '')}" />
          </div>
          <div class="span-2" style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px;">
            <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
            <button type="submit" class="btn btn-primary">Save Vitals</button>
          </div>
        </form>
      </div>
    </div>
  `);

  document.getElementById('vitalsEditorForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await updateVisitVitals(visitId, {
        bp: document.getElementById('veBp').value.trim(),
        temp: document.getElementById('veTemp').value.trim(),
        pulse: document.getElementById('vePulse').value.trim(),
        spo2: document.getElementById('veSpo2').value.trim(),
      });
      closeModal();
      showToast('Vitals updated!');
    } catch (err) {
      showToast(err.message);
    }
  });
}

export function openVisitReceiptModal(visitId) {
  const clinic = getActiveClinic();
  const visit = getClinicVisits().find((v) => v.id === visitId);
  if (!visit) return;
  if (!visit.invoice) {
    openInvoiceEditorModal(visitId);
    return;
  }
  const patient = getPatientById(visit.patientId) || {
    fullName: 'Unknown Patient',
    age: '—',
    gender: '—',
    phone: '—',
  };
  renderPrintableReceiptModal(clinic, patient, visit, true);
}

export function openInvoiceEditorModal(visitId) {
  const visit = getClinicVisits().find((v) => v.id === visitId);
  if (!visit) return;
  const patient = getPatientById(visit.patientId);
  const inv = visit.invoice || {
    consultationFee: 500,
    testCharges: (visit.tests || []).map((t) => ({ testName: t.name, amount: 0 })),
    otherCharges: 0,
    discount: 0,
    paymentStatus: 'Pending',
    paymentMethod: 'Cash',
    notes: '',
  };

  const existingTestChargesMap = new Map(
    (inv.testCharges || []).map((tc) => [tc.testName.toLowerCase(), tc.amount])
  );
  const mergedTestCharges = (visit.tests || []).map((t) => ({
    testName: t.name,
    amount: existingTestChargesMap.get(t.name.toLowerCase()) ?? 0,
  }));
  for (const tc of inv.testCharges || []) {
    if (!mergedTestCharges.some((m) => m.testName.toLowerCase() === tc.testName.toLowerCase())) {
      mergedTestCharges.push(tc);
    }
  }

  openModal(`
    <div class="modal-card" style="max-width:600px;">
      <div class="modal-header">
        <strong>${visit.invoice ? `Edit Bill · ${escapeHtml(visit.invoice.invoiceNumber)}` : 'Create Visit Invoice'}</strong>
        <button class="btn btn-secondary btn-sm" data-close-modal>Close</button>
      </div>
      <div class="modal-body">
        <div style="font-size:13px;color:var(--text-muted);margin-bottom:12px;">
          <strong>${escapeHtml(patient ? patient.fullName : 'Patient')}</strong> · ${escapeHtml(visit.disease)} (${escapeHtml(formatDate(visit.visitDate))})
        </div>
        <form id="invoiceEditorForm" class="form-grid">
          <div class="field">
            <label for="ieConsultFee">Consultation Fee (₹)</label>
            <input id="ieConsultFee" type="number" min="0" step="10" required value="${escapeHtml(String(inv.consultationFee ?? 0))}" />
          </div>
          <div class="field">
            <label for="ieOther">Other Charges (₹)</label>
            <input id="ieOther" type="number" min="0" step="10" value="${escapeHtml(String(inv.otherCharges ?? 0))}" />
          </div>
          <div class="field">
            <label for="ieDiscount">Discount (₹)</label>
            <input id="ieDiscount" type="number" min="0" step="10" value="${escapeHtml(String(inv.discount ?? 0))}" />
          </div>
          <div class="field">
            <label for="ieStatus">Payment Status</label>
            <select id="ieStatus">
              <option ${inv.paymentStatus === 'Pending' ? 'selected' : ''}>Pending</option>
              <option ${inv.paymentStatus === 'Paid' ? 'selected' : ''}>Paid</option>
            </select>
          </div>
          ${
            mergedTestCharges.length > 0
              ? `
                <div class="span-2" style="padding:10px 12px;background:var(--surface-alt);border:1px solid var(--border);border-radius:8px;">
                  <div style="font-size:12px;font-weight:700;color:var(--text-muted);margin-bottom:8px;">Lab Test Charges</div>
                  <div class="form-grid">
                    ${mergedTestCharges
                      .map(
                        (tc, idx) => `
                        <div class="field">
                          <label>${escapeHtml(tc.testName)} (₹)</label>
                          <input type="number" min="0" step="10" data-ie-test="${idx}" value="${escapeHtml(String(tc.amount ?? 0))}" />
                        </div>
                      `
                      )
                      .join('')}
                  </div>
                </div>
              `
              : ''
          }
          <div class="field">
            <label for="ieMethod">Payment Method</label>
            <select id="ieMethod">
              ${['Cash', 'UPI', 'Card', 'Insurance', 'Online']
                .map((m) => `<option ${inv.paymentMethod === m ? 'selected' : ''}>${m}</option>`)
                .join('')}
            </select>
          </div>
          <div class="field">
            <label for="ieNotes">Receipt Notes</label>
            <input id="ieNotes" type="text" placeholder="e.g., Paid at reception" value="${escapeHtml(inv.notes || '')}" />
          </div>
          <div class="span-2" style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:6px;padding-top:10px;border-top:1px solid var(--border);">
            <strong id="ieTotalPreview" style="font-size:16px;color:var(--primary-ink);">Total: —</strong>
            <div style="display:flex;gap:8px;">
              <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
              <button type="submit" class="btn btn-primary">Save &amp; View Receipt</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `);

  const calcTotal = () => {
    const cf = Math.max(0, Number(document.getElementById('ieConsultFee').value) || 0);
    const oc = Math.max(0, Number(document.getElementById('ieOther').value) || 0);
    const dc = Math.max(0, Number(document.getElementById('ieDiscount').value) || 0);
    let tt = 0;
    document.querySelectorAll('[data-ie-test]').forEach((el) => {
      tt += Math.max(0, Number(el.value) || 0);
    });
    const total = Math.max(0, cf + tt + oc - dc);
    document.getElementById('ieTotalPreview').textContent = `Total: ${formatCurrency(total)}`;
  };
  calcTotal();
  document.getElementById('invoiceEditorForm').addEventListener('input', calcTotal);

  document.getElementById('invoiceEditorForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const testCharges = mergedTestCharges.map((tc, idx) => {
      const input = document.querySelector(`[data-ie-test="${idx}"]`);
      return {
        testName: tc.testName,
        amount: Math.max(0, Number(input?.value) || 0),
      };
    });
    try {
      await saveVisitInvoice(
        visitId,
        {
          consultationFee: Math.max(0, Number(document.getElementById('ieConsultFee').value) || 0),
          testCharges,
          otherCharges: Math.max(0, Number(document.getElementById('ieOther').value) || 0),
          discount: Math.max(0, Number(document.getElementById('ieDiscount').value) || 0),
          paymentStatus: document.getElementById('ieStatus').value,
          paymentMethod: document.getElementById('ieMethod').value,
          notes: document.getElementById('ieNotes').value.trim(),
        },
        'PUT'
      );
      showToast('Invoice saved!');
      openVisitReceiptModal(visitId);
    } catch (err) {
      showToast(err.message);
    }
  });
}

export function renderPrintableReceiptModal(clinic, patient, visit, canEdit = false) {
  const inv = visit.invoice;
  if (!inv) return;

  openModal(`
    <div class="modal-card">
      <div class="modal-header no-print">
        <strong>Medical Bill &amp; Payment Receipt</strong>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${canEdit ? `<button class="btn btn-secondary btn-sm" id="editReceiptBtn">Edit Bill</button>` : ''}
          <button class="btn btn-primary btn-sm" id="printReceiptBtn">Print / Save PDF</button>
          <button class="btn btn-secondary btn-sm" data-close-modal>Close</button>
        </div>
      </div>
      <div class="modal-body">
        <div class="rx-sheet receipt-sheet">
          <div class="rx-header">
            <div>
              <div class="rx-clinic-name">${escapeHtml(clinic.name)}</div>
              <div style="font-size:12.5px;color:var(--text-muted);">${escapeHtml(clinic.address || '')} · ${escapeHtml(clinic.phone || '')}</div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:15px;font-weight:800;">OFFICIAL RECEIPT</div>
              <div style="font-size:12.5px;color:var(--text-muted);">${escapeHtml(inv.invoiceNumber)}</div>
              <div style="margin-top:4px;">
                <span class="badge ${inv.paymentStatus === 'Paid' ? 'badge-green' : 'badge-amber'}">
                  ${escapeHtml(inv.paymentStatus.toUpperCase())}
                </span>
              </div>
            </div>
          </div>

          <div class="rx-patient-strip">
            <div><strong>Patient:</strong> ${escapeHtml(patient.fullName)}</div>
            <div><strong>Phone:</strong> ${escapeHtml(patient.phone)}</div>
            <div><strong>Doctor:</strong> ${escapeHtml(visit.doctor?.name || clinic.doctorName)}</div>
            <div><strong>Visit Date:</strong> ${escapeHtml(formatDate(visit.visitDate))}</div>
          </div>

          <div style="font-size:13px;margin-bottom:10px;">
            <strong>Diagnosis / Consultation:</strong> ${escapeHtml(visit.disease)}
          </div>

          <table style="border:1px solid var(--border);margin-bottom:12px;">
            <thead>
              <tr>
                <th>#</th>
                <th>Description</th>
                <th style="text-align:right;">Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>1</td>
                <td>Doctor Consultation Fee</td>
                <td style="text-align:right;font-weight:600;">${escapeHtml(formatCurrency(inv.consultationFee))}</td>
              </tr>
              ${(inv.testCharges || [])
                .map(
                  (tc, idx) => `
                  <tr>
                    <td>${idx + 2}</td>
                    <td>Lab Test: ${escapeHtml(tc.testName)}</td>
                    <td style="text-align:right;font-weight:600;">${escapeHtml(formatCurrency(tc.amount))}</td>
                  </tr>
                `
                )
                .join('')}
              ${
                inv.otherCharges > 0
                  ? `<tr>
                      <td>${(inv.testCharges || []).length + 2}</td>
                      <td>Other / Procedure Charges</td>
                      <td style="text-align:right;font-weight:600;">${escapeHtml(formatCurrency(inv.otherCharges))}</td>
                    </tr>`
                  : ''
              }
              ${
                inv.discount > 0
                  ? `<tr>
                      <td>—</td>
                      <td>Discount</td>
                      <td style="text-align:right;color:var(--success);font-weight:600;">-${escapeHtml(formatCurrency(inv.discount))}</td>
                    </tr>`
                  : ''
              }
              <tr style="background:var(--surface-alt);">
                <td colspan="2" style="font-weight:800;font-size:15px;">Total Payable</td>
                <td style="text-align:right;font-weight:800;font-size:16px;color:var(--primary-ink);">${escapeHtml(formatCurrency(inv.totalAmount))}</td>
              </tr>
            </tbody>
          </table>

          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:12.5px;color:var(--text-muted);flex-wrap:wrap;">
            <div>
              <strong>Payment Method:</strong> ${escapeHtml(inv.paymentMethod)}
              ${inv.paidAt ? ` · <strong>Paid On:</strong> ${escapeHtml(formatDateTime(inv.paidAt))}` : ''}
            </div>
            ${inv.notes ? `<div><strong>Note:</strong> ${escapeHtml(inv.notes)}</div>` : ''}
          </div>
        </div>
      </div>
    </div>
  `);

  document.getElementById('printReceiptBtn')?.addEventListener('click', () => window.print());
  document.getElementById('editReceiptBtn')?.addEventListener('click', () => openInvoiceEditorModal(visit.id));
}

export function renderPrintableRxModal(clinic, patient, visit) {
  openModal(`
    <div class="modal-card">
      <div class="modal-header no-print">
        <strong>Digital Prescription &amp; Patient Summary</strong>
        <div style="display:flex;gap:8px;">
          <button class="btn btn-secondary btn-sm" id="copyRxWhatsappBtn">Copy WhatsApp Text</button>
          <button class="btn btn-primary btn-sm" id="printRxBtn">Print / Save PDF</button>
          <button class="btn btn-secondary btn-sm" data-close-modal>Close</button>
        </div>
      </div>
      <div class="modal-body">
        <div class="rx-sheet">
          <div class="rx-header">
            <div>
              <div class="rx-clinic-name">${escapeHtml(clinic.name)}</div>
              <div style="font-size:12.5px;color:var(--text-muted);">${escapeHtml(clinic.address || '')} · ${escapeHtml(clinic.phone || '')}</div>
            </div>
            <div style="text-align:right;">
              <div style="font-weight:700;">${escapeHtml(visit.doctor?.name || clinic.doctorName)}</div>
              <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(visit.doctor?.specialization || clinic.specialization)}</div>
              <div style="font-size:11.5px;color:var(--text-muted);">Reg: ${escapeHtml(clinic.regNo || '—')}</div>
            </div>
          </div>

          <div class="rx-patient-strip">
            <div><strong>Patient:</strong> ${escapeHtml(patient.fullName)}</div>
            <div><strong>Age / Sex:</strong> ${escapeHtml(patient.age)}y / ${escapeHtml(patient.gender)}</div>
            <div><strong>Phone:</strong> ${escapeHtml(patient.phone)}</div>
            <div><strong>Date:</strong> ${formatDate(visit.visitDate)}</div>
          </div>

          <div class="rx-section-title">Diagnosis / Disease</div>
          <div style="font-size:15px;font-weight:700;">${escapeHtml(visit.disease)}</div>
          ${visit.symptoms ? `<div style="font-size:13px;color:var(--text-muted);margin-top:3px;">Symptoms: ${escapeHtml(visit.symptoms)}</div>` : ''}
          ${
            visit.vitals && (visit.vitals.bp || visit.vitals.temp || visit.vitals.pulse || visit.vitals.spo2)
              ? `<div style="font-size:12.5px;margin-top:6px;">
                  <strong>Vitals:</strong>
                  ${visit.vitals.bp ? `BP: ${escapeHtml(visit.vitals.bp)} · ` : ''}
                  ${visit.vitals.temp ? `Temp: ${escapeHtml(visit.vitals.temp)} · ` : ''}
                  ${visit.vitals.pulse ? `Pulse: ${escapeHtml(visit.vitals.pulse)} · ` : ''}
                  ${visit.vitals.spo2 ? `SpO2: ${escapeHtml(visit.vitals.spo2)}` : ''}
                </div>`
              : ''
          }

          ${
            visit.tests.length > 0
              ? `
                <div class="rx-section-title">Required Lab &amp; Diagnostic Tests</div>
                <table style="border:1px solid var(--border);margin-bottom:8px;">
                  <thead>
                    <tr>
                      <th>Test Name</th>
                      <th>Preparation / Instructions</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${visit.tests
                      .map(
                        (t) => `
                        <tr>
                          <td><strong>${escapeHtml(t.name)}</strong></td>
                          <td>${escapeHtml(t.instructions || '—')}</td>
                          <td>${escapeHtml(t.status)}</td>
                        </tr>
                      `
                      )
                      .join('')}
                  </tbody>
                </table>
              `
              : ''
          }

          <div class="rx-section-title">Rx — Medicines &amp; How to Take Them</div>
          ${
            visit.medicines.length === 0
              ? `<div style="font-size:13px;color:var(--text-muted);">No digital medicines listed (see attached prescription).</div>`
              : `<table style="border:1px solid var(--border);">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Medicine</th>
                      <th>Dosage</th>
                      <th>Schedule</th>
                      <th>How to Take</th>
                      <th>Duration</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${visit.medicines
                      .map(
                        (m, idx) => `
                        <tr>
                          <td>${idx + 1}</td>
                          <td>
                            <strong>${escapeHtml(m.name)}</strong>
                            ${m.notes ? `<div style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(m.notes)}</div>` : ''}
                          </td>
                          <td>${escapeHtml(m.dosage)}</td>
                          <td>${escapeHtml(m.frequency)}</td>
                          <td><strong>${escapeHtml(m.howToTake)}</strong></td>
                          <td>${escapeHtml(m.duration)}</td>
                        </tr>
                      `
                      )
                      .join('')}
                  </tbody>
                </table>`
          }

          ${
            visit.notes
              ? `<div class="rx-section-title">Doctor Advice</div><div style="font-size:13px;">${escapeHtml(visit.notes)}</div>`
              : ''
          }

          ${
            visit.nextAppointmentAt
              ? `
                <div class="rx-section-title">Next Follow-Up Appointment</div>
                <div style="font-size:13.5px;font-weight:700;color:var(--primary-ink);">
                  ${escapeHtml(formatDateTime(visit.nextAppointmentAt))}
                  ${visit.nextAppointmentNotes ? ` — <span style="font-weight:400;color:var(--text);">${escapeHtml(visit.nextAppointmentNotes)}</span>` : ''}
                </div>
              `
              : ''
          }

          ${
            visit.uploadedRx
              ? `
                <div class="rx-section-title">Uploaded Prescription Attachment</div>
                <div style="font-size:12.5px;margin-bottom:6px;">File: <strong>${escapeHtml(visit.uploadedRx.name)}</strong></div>
                ${
                  visit.uploadedRx.type.startsWith('image/')
                    ? `<img src="${escapeHtml(visit.uploadedRx.url)}" alt="Uploaded prescription" style="max-width:100%;max-height:360px;border:1px solid var(--border);border-radius:8px;" />`
                    : `<a class="btn btn-secondary btn-sm" href="${escapeHtml(visit.uploadedRx.url)}" target="_blank" rel="noopener">Open Attached PDF</a>`
                }
              `
              : ''
          }
        </div>
      </div>
    </div>
  `);

  document.getElementById('printRxBtn').addEventListener('click', () => window.print());
  document.getElementById('copyRxWhatsappBtn').addEventListener('click', async () => {
    const text = buildPatientWhatsappSummary(clinic, patient, visit);
    try {
      await navigator.clipboard.writeText(text);
      showToast('Patient instructions copied for WhatsApp / SMS!');
    } catch {
      showToast('Copy failed — use Print / Save PDF instead.');
    }
  });
}

export function openAttachmentModal(rx) {
  const isImg = rx.type.startsWith('image/');
  openModal(`
    <div class="modal-card" style="max-width:720px;">
      <div class="modal-header">
        <strong>Uploaded Prescription: ${escapeHtml(rx.name)}</strong>
        <button class="btn btn-secondary btn-sm" data-close-modal>Close</button>
      </div>
      <div class="modal-body" style="text-align:center;">
        ${
          isImg
            ? `<img src="${escapeHtml(rx.url)}" alt="Prescription preview" style="max-width:100%;max-height:72vh;border-radius:8px;border:1px solid var(--border);" />`
            : `<iframe src="${escapeHtml(rx.url)}" title="PDF Prescription" style="width:100%;height:70vh;border:1px solid var(--border);border-radius:8px;"></iframe>`
        }
      </div>
    </div>
  `);
}

export async function copyVisitSummary(visitId) {
  const clinic = getActiveClinic();
  const visit = getClinicVisits().find((v) => v.id === visitId);
  if (!visit) return;
  const patient = getPatientById(visit.patientId) || { fullName: 'Patient', age: '—', gender: '—' };
  const text = buildPatientWhatsappSummary(clinic, patient, visit);
  try {
    await navigator.clipboard.writeText(text);
    showToast('Patient instructions copied for WhatsApp / SMS!');
  } catch {
    showToast('Copy failed — use Print / View Rx instead.');
  }
}
