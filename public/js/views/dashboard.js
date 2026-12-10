import {
  getActiveClinic,
  getClinicPatients,
  getClinicVisits,
  getClinicAppointments,
  getPatientById,
  getPatientVisits,
  saveVisitInvoice,
} from '../store.js';
import {
  escapeHtml,
  formatDate,
  formatCurrency,
  showToast,
  computeVisitAdherence,
} from '../utils.js';
import { uiState, isClinicalUser, navigate } from '../state.js';
import {
  openPatientFormModal,
  openPatientHistoryModal,
  openVisitChatModal,
  openVisitRxModal,
  openVitalsEditorModal,
  openVisitReceiptModal,
  openInvoiceEditorModal,
} from '../components/modals.js';
import { openClinicAppointmentModal } from './queue.js';

export function renderDashboard(container) {
  const clinic = getActiveClinic();
  const patients = getClinicPatients();
  const visits = getClinicVisits();
  const appointments = getClinicAppointments();
  const query = uiState.globalQuery.trim().toLowerCase();

  const pendingReqCount = appointments.filter((a) => a.status === 'Requested').length;
  const checkedInCount = appointments.filter((a) => a.status === 'Checked In' || a.status === 'In Consultation').length;

  const filteredVisits = visits.filter((v) => {
    if (!query) return true;
    const p = getPatientById(v.patientId);
    return (
      v.disease.toLowerCase().includes(query) ||
      (p && p.fullName.toLowerCase().includes(query)) ||
      (p && p.phone.toLowerCase().includes(query))
    );
  });

  const pendingTestsCount = visits.reduce(
    (sum, v) => sum + v.tests.filter((t) => t.status !== 'Completed').length,
    0
  );
  const paidRevenue = visits.reduce(
    (sum, v) => sum + (v.invoice?.paymentStatus === 'Paid' ? v.invoice.totalAmount : 0),
    0
  );
  const pendingBilling = visits.reduce(
    (sum, v) => sum + (v.invoice && v.invoice.paymentStatus !== 'Paid' ? v.invoice.totalAmount : 0),
    0
  );
  const pendingInvoicesCount = visits.filter(
    (v) => v.invoice && v.invoice.paymentStatus !== 'Paid'
  ).length;

  container.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">Clinic Patients</div>
        <div class="stat-value">${patients.length}</div>
        <div class="stat-hint">Registered in ${escapeHtml(clinic.type)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Total Consultations</div>
        <div class="stat-value">${visits.length}</div>
        <div class="stat-hint">Saved diagnoses &amp; Rx records</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Pending Lab Tests</div>
        <div class="stat-value">${pendingTestsCount}</div>
        <div class="stat-hint">Ordered &amp; awaiting results</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Billing Revenue</div>
        <div class="stat-value" style="font-size:21px;">${escapeHtml(formatCurrency(paidRevenue))}</div>
        <div class="stat-hint">${escapeHtml(formatCurrency(pendingBilling))} pending (${pendingInvoicesCount} bill${pendingInvoicesCount === 1 ? '' : 's'})</div>
      </div>
    </div>

    <div class="card" style="margin-bottom:18px;">
      <div class="card-body" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:13px 18px;">
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
          <strong>Today's Queue &amp; Patient Requests:</strong>
          <span class="badge ${checkedInCount > 0 ? 'badge-teal' : 'badge-slate'}">${checkedInCount} Waiting / In Consult</span>
          <span class="badge ${pendingReqCount > 0 ? 'badge-amber' : 'badge-slate'}">${pendingReqCount} Pending Booking/Reschedule</span>
        </div>
        <div style="display:flex;gap:8px;">
          <button class="btn btn-secondary btn-sm" id="dashWalkinBtn">+ Walk-in Check-in</button>
          <button class="btn btn-primary btn-sm" id="dashOpenQueueBtn">Open Queue &amp; Check-in</button>
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Recent Consultations</h2>
          <button class="btn btn-secondary btn-sm" data-action="go-visits">View All</button>
        </div>
        <div class="table-wrap">
          ${
            filteredVisits.length === 0
              ? `<div class="empty-state">No consultations match your filter. Click <strong>+ New Consultation</strong> to record one.</div>`
              : `<table>
                  <thead>
                    <tr>
                      <th>Patient</th>
                      <th>Disease / Diagnosis</th>
                      <th>Tests &amp; Meds</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${filteredVisits
                      .slice(0, 6)
                      .map((v) => {
                        const p = getPatientById(v.patientId);
                        const pendingTests = v.tests.filter((t) => t.status !== 'Completed').length;
                        return `
                          <tr class="clickable">
                            <td>
                              <strong>${escapeHtml(p ? p.fullName : 'Unknown')}</strong><br />
                              <span style="font-size:12px;color:var(--text-muted);">${formatDate(v.visitDate)}</span>
                            </td>
                            <td>
                              <div>${escapeHtml(v.disease)}</div>
                              ${
                                v.uploadedRx
                                  ? `<span class="badge badge-blue" style="margin-top:4px;">Rx Attached</span>`
                                  : ''
                              }
                              ${
                                v.invoice
                                  ? `<div style="margin-top:4px;">
                                      <button
                                        class="badge ${v.invoice.paymentStatus === 'Paid' ? 'badge-green' : 'badge-amber'}"
                                        style="border:none;cursor:pointer;"
                                        title="Click to toggle Paid / Pending"
                                        data-dash-toggle-pay="${escapeHtml(v.id)}"
                                      >
                                        ${escapeHtml(formatCurrency(v.invoice.totalAmount))} · ${escapeHtml(v.invoice.paymentStatus)}
                                      </button>
                                    </div>`
                                  : ''
                              }
                            </td>
                            <td>
                              <span class="badge ${pendingTests > 0 ? 'badge-amber' : 'badge-green'}">
                                ${v.tests.length} Test${v.tests.length === 1 ? '' : 's'}
                              </span>
                              <span class="badge badge-teal" style="margin-top:4px;">
                                ${v.medicines.length} Med${v.medicines.length === 1 ? '' : 's'}
                              </span>
                              ${
                                v.medicines.length > 0
                                  ? (() => {
                                      const adh = computeVisitAdherence(v);
                                      return `<span class="badge ${adh.takenCount > 0 ? 'badge-green' : 'badge-slate'}" style="margin-top:4px;">
                                        Adherence: ${adh.takenCount}/${adh.totalCount} (${adh.percent}%)
                                      </span>`;
                                    })()
                                  : ''
                              }
                            </td>
                            <td>
                              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                                <button class="btn btn-secondary btn-sm" data-open-visit="${escapeHtml(v.id)}">View Rx</button>
                                <button class="btn btn-secondary btn-sm" data-edit-vitals="${escapeHtml(v.id)}">Vitals</button>
                                <button class="btn btn-secondary btn-sm" data-open-receipt="${escapeHtml(v.id)}">${v.invoice ? 'Receipt' : '+ Bill'}</button>
                                ${
                                  isClinicalUser()
                                    ? `
                                      <button class="btn btn-secondary btn-sm" data-doc-chat="${escapeHtml(v.id)}">
                                        Q&amp;A (${(v.messages || []).length})${
                                          (v.messages || []).length > 0 &&
                                          v.messages[v.messages.length - 1].senderRole === 'patient'
                                            ? ' ●'
                                            : ''
                                        }
                                      </button>
                                      <button class="btn btn-secondary btn-sm" data-edit-visit="${escapeHtml(v.id)}">Edit</button>
                                    `
                                    : ''
                                }
                              </div>
                            </td>
                          </tr>
                        `;
                      })
                      .join('')}
                  </tbody>
                </table>`
          }
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Quick Patient Queue</h2>
          <button class="btn btn-secondary btn-sm" data-action="open-add-patient">+ Add Patient</button>
        </div>
        <div class="card-body" style="padding:12px 16px;">
          ${
            patients.length === 0
              ? `<div class="empty-state">No patients registered in this clinic yet.</div>`
              : patients
                  .slice(0, 6)
                  .map((p) => {
                    const pVisits = getPatientVisits(p.id);
                    const lastVisit = pVisits[0];
                    return `
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border);">
                        <div>
                          <div style="font-weight:600;">${escapeHtml(p.fullName)} <span style="color:var(--text-muted);font-weight:400;font-size:12.5px;">(${escapeHtml(p.age)}y · ${escapeHtml(p.gender)})</span></div>
                          <div style="font-size:12px;color:var(--text-muted);">
                            ${escapeHtml(p.phone)} · ${
                      lastVisit ? `Last: ${escapeHtml(lastVisit.disease)}` : 'No visits yet'
                    }
                          </div>
                        </div>
                        <div style="display:flex;gap:6px;flex-shrink:0;">
                          <button class="btn btn-secondary btn-sm" data-edit-patient="${escapeHtml(p.id)}">Edit</button>
                          <button class="btn btn-secondary btn-sm" data-open-patient="${escapeHtml(p.id)}">History</button>
                          ${
                            isClinicalUser()
                              ? `<button class="btn btn-primary btn-sm" data-consult-patient="${escapeHtml(p.id)}">Consult</button>`
                              : ''
                          }
                        </div>
                      </div>
                    `;
                  })
                  .join('')
          }
        </div>
      </div>
    </div>
  `;

  container.querySelector('#dashOpenQueueBtn')?.addEventListener('click', () => navigate('queue'));
  container.querySelector('#dashWalkinBtn')?.addEventListener('click', () => openClinicAppointmentModal('Walk-in'));
  container.querySelector('[data-action="go-visits"]')?.addEventListener('click', () => navigate('visits'));
  container.querySelector('[data-action="open-add-patient"]')?.addEventListener('click', () => openPatientFormModal());
  container.querySelectorAll('[data-open-visit]').forEach((btn) =>
    btn.addEventListener('click', () => openVisitRxModal(btn.dataset.openVisit))
  );
  container.querySelectorAll('[data-edit-vitals]').forEach((btn) =>
    btn.addEventListener('click', () => openVitalsEditorModal(btn.dataset.editVitals))
  );
  container.querySelectorAll('[data-open-receipt]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const v = getClinicVisits().find((item) => item.id === btn.dataset.openReceipt);
      if (v?.invoice) openVisitReceiptModal(v.id);
      else if (v) openInvoiceEditorModal(v.id);
    })
  );
  container.querySelectorAll('[data-dash-toggle-pay]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      try {
        const updated = await saveVisitInvoice(btn.dataset.dashTogglePay, {}, 'PATCH');
        showToast(`Invoice marked ${updated.paymentStatus}`);
      } catch (err) {
        showToast(err.message);
      }
    })
  );
  container.querySelectorAll('[data-doc-chat]').forEach((btn) =>
    btn.addEventListener('click', () => openVisitChatModal(btn.dataset.docChat, 'doctor'))
  );
  container.querySelectorAll('[data-edit-visit]').forEach((btn) =>
    btn.addEventListener('click', () => navigate('consultation', { editVisitId: btn.dataset.editVisit }))
  );
  container.querySelectorAll('[data-edit-patient]').forEach((btn) =>
    btn.addEventListener('click', () => openPatientFormModal(btn.dataset.editPatient))
  );
  container.querySelectorAll('[data-open-patient]').forEach((btn) =>
    btn.addEventListener('click', () => openPatientHistoryModal(btn.dataset.openPatient))
  );
  container.querySelectorAll('[data-consult-patient]').forEach((btn) =>
    btn.addEventListener('click', () => navigate('consultation', { patientId: btn.dataset.consultPatient }))
  );
}
