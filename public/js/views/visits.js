import {
  getClinicVisits,
  getPatientById,
  toggleVisitTestStatus,
  saveVisitInvoice,
} from '../store.js';
import {
  escapeHtml,
  formatDateTime,
  formatCurrency,
  showToast,
  computeVisitAdherence,
} from '../utils.js';
import { uiState, isClinicalUser, navigate } from '../state.js';
import {
  openRescheduleVisitModal,
  confirmDeleteVisit,
  openVisitChatModal,
  openVisitRxModal,
  openVitalsEditorModal,
  openVisitReceiptModal,
  openInvoiceEditorModal,
  openAttachmentModal,
  copyVisitSummary,
} from '../components/modals.js';

export function renderVisits(container) {
  const visits = getClinicVisits();
  const q = uiState.globalQuery.trim().toLowerCase();

  const filtered = visits.filter((v) => {
    const p = getPatientById(v.patientId);
    const matchesSearch =
      !q ||
      v.disease.toLowerCase().includes(q) ||
      (p && p.fullName.toLowerCase().includes(q)) ||
      v.medicines.some((m) => m.name.toLowerCase().includes(q)) ||
      v.tests.some((t) => t.name.toLowerCase().includes(q));

    if (!matchesSearch) return false;
    if (uiState.visitFilter === 'rx') return Boolean(v.uploadedRx);
    if (uiState.visitFilter === 'pendingTests') return v.tests.some((t) => t.status !== 'Completed');
    return true;
  });

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h2 class="card-title">Consultations, Tests &amp; Prescriptions (${filtered.length})</h2>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-sm ${uiState.visitFilter === 'all' ? 'btn-primary' : 'btn-secondary'}" data-vfilter="all">All</button>
          <button class="btn btn-sm ${uiState.visitFilter === 'pendingTests' ? 'btn-primary' : 'btn-secondary'}" data-vfilter="pendingTests">Pending Lab Tests</button>
          <button class="btn btn-sm ${uiState.visitFilter === 'rx' ? 'btn-primary' : 'btn-secondary'}" data-vfilter="rx">With Uploaded Rx</button>
        </div>
      </div>
      <div class="table-wrap">
        ${
          filtered.length === 0
            ? `<div class="empty-state">No consultation records match your filter.</div>`
            : `<table>
                <thead>
                  <tr>
                    <th>Date &amp; Patient</th>
                    <th>Disease / Diagnosis</th>
                    <th>Required Tests</th>
                    <th>Medicines &amp; Instructions</th>
                    <th>Billing &amp; Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${filtered
                    .map((v) => {
                      const p = getPatientById(v.patientId);
                      return `
                        <tr>
                          <td>
                            <strong>${escapeHtml(p ? p.fullName : 'Unknown')}</strong>
                            <div style="font-size:12px;color:var(--text-muted);">${formatDateTime(v.visitDate)}</div>
                            ${
                              v.nextAppointmentAt
                                ? `<div style="font-size:11.5px;color:var(--primary-ink);margin-top:3px;">Next: ${escapeHtml(formatDateTime(v.nextAppointmentAt))}</div>`
                                : ''
                            }
                          </td>
                          <td>
                            <div style="font-weight:600;">${escapeHtml(v.disease)}</div>
                            ${
                              v.uploadedRx
                                ? `<button class="badge badge-blue" style="border:none;cursor:pointer;margin-top:5px;" data-view-upload="${escapeHtml(v.id)}">View Uploaded Rx</button>`
                                : `<span style="font-size:12px;color:var(--text-muted);">Digital Rx only</span>`
                            }
                          </td>
                          <td>
                            ${
                              v.tests.length === 0
                                ? `<span style="color:var(--text-muted);font-size:12.5px;">None</span>`
                                : v.tests
                                    .map(
                                      (t) => `
                                      <div style="margin-bottom:4px;">
                                        <button
                                          class="badge ${t.status === 'Completed' ? 'badge-green' : 'badge-amber'}"
                                          style="border:none;cursor:pointer;"
                                          title="Click to toggle Ordered / Completed"
                                          data-toggle-test="${escapeHtml(v.id)}::${escapeHtml(t.id)}"
                                        >
                                          ${escapeHtml(t.name)} · ${escapeHtml(t.status)}
                                        </button>
                                      </div>
                                    `
                                    )
                                    .join('')
                            }
                          </td>
                          <td>
                            ${
                              v.medicines.length === 0
                                ? `<span style="color:var(--text-muted);font-size:12.5px;">None</span>`
                                : `
                                  ${(() => {
                                    const adh = computeVisitAdherence(v);
                                    return `<div style="margin-bottom:6px;">
                                      <span class="badge ${adh.takenCount > 0 ? 'badge-green' : 'badge-slate'}">
                                        Patient Adherence: ${adh.takenCount}/${adh.totalCount} (${adh.percent}%)
                                      </span>
                                    </div>`;
                                  })()}
                                  ${v.medicines
                                    .map(
                                      (m) => `
                                      <div style="font-size:12.5px;margin-bottom:4px;">
                                        <strong>${escapeHtml(m.name)}</strong> (${escapeHtml(m.frequency)}, ${escapeHtml(m.howToTake)})
                                      </div>
                                    `
                                    )
                                    .join('')}
                                `
                            }
                          </td>
                          <td>
                            ${
                              v.invoice
                                ? `
                                  <div style="font-weight:700;font-size:14px;">${escapeHtml(formatCurrency(v.invoice.totalAmount))}</div>
                                  <div style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(v.invoice.invoiceNumber)}</div>
                                  <button
                                    class="badge ${v.invoice.paymentStatus === 'Paid' ? 'badge-green' : 'badge-amber'}"
                                    style="border:none;cursor:pointer;margin-top:5px;"
                                    title="Click to toggle Paid / Pending"
                                    data-toggle-invoice="${escapeHtml(v.id)}"
                                  >
                                    ${escapeHtml(v.invoice.paymentStatus)} · ${escapeHtml(v.invoice.paymentMethod)}
                                  </button>
                                  <div style="display:flex;gap:5px;margin-top:6px;">
                                    <button class="btn btn-secondary btn-sm" data-open-receipt="${escapeHtml(v.id)}">Receipt</button>
                                    <button class="btn btn-secondary btn-sm" data-edit-invoice="${escapeHtml(v.id)}">Bill</button>
                                  </div>
                                `
                                : `
                                  <span style="font-size:12px;color:var(--text-muted);">No bill yet</span>
                                  <div style="margin-top:6px;">
                                    <button class="btn btn-secondary btn-sm" data-edit-invoice="${escapeHtml(v.id)}">+ Create Bill</button>
                                  </div>
                                `
                            }
                          </td>
                          <td>
                            <div style="display:flex;flex-direction:column;gap:5px;">
                              <button class="btn btn-primary btn-sm" data-open-visit="${escapeHtml(v.id)}">Print / View Rx</button>
                              <button class="btn btn-secondary btn-sm" data-edit-vitals="${escapeHtml(v.id)}">Enter / Edit Vitals</button>
                              ${
                                isClinicalUser()
                                  ? `
                                    <button class="btn btn-secondary btn-sm" data-doc-chat="${escapeHtml(v.id)}">
                                      Follow-Up Q&amp;A (${(v.messages || []).length})${
                                        (v.messages || []).length > 0 &&
                                        v.messages[v.messages.length - 1].senderRole === 'patient'
                                          ? ' · New'
                                          : ''
                                      }
                                    </button>
                                    <div style="display:flex;gap:5px;">
                                      <button class="btn btn-secondary btn-sm" style="flex:1;" data-edit-visit="${escapeHtml(v.id)}">Edit</button>
                                      <button class="btn btn-secondary btn-sm" style="flex:1;" data-reschedule-visit="${escapeHtml(v.id)}">Reschedule</button>
                                    </div>
                                    <div style="display:flex;gap:5px;">
                                      <button class="btn btn-secondary btn-sm" style="flex:1;" data-copy-visit="${escapeHtml(v.id)}">Copy WhatsApp</button>
                                      <button class="btn btn-danger btn-sm" data-delete-visit="${escapeHtml(v.id)}">Delete</button>
                                    </div>
                                  `
                                  : `<button class="btn btn-secondary btn-sm" data-copy-visit="${escapeHtml(v.id)}">Copy WhatsApp</button>`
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
  `;

  container.querySelectorAll('[data-vfilter]').forEach((btn) =>
    btn.addEventListener('click', () => {
      uiState.visitFilter = btn.dataset.vfilter;
      renderVisits(container);
    })
  );
  container.querySelectorAll('[data-open-visit]').forEach((btn) =>
    btn.addEventListener('click', () => openVisitRxModal(btn.dataset.openVisit))
  );
  container.querySelectorAll('[data-edit-vitals]').forEach((btn) =>
    btn.addEventListener('click', () => openVitalsEditorModal(btn.dataset.editVitals))
  );
  container.querySelectorAll('[data-open-receipt]').forEach((btn) =>
    btn.addEventListener('click', () => openVisitReceiptModal(btn.dataset.openReceipt))
  );
  container.querySelectorAll('[data-edit-invoice]').forEach((btn) =>
    btn.addEventListener('click', () => openInvoiceEditorModal(btn.dataset.editInvoice))
  );
  container.querySelectorAll('[data-toggle-invoice]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      try {
        const updated = await saveVisitInvoice(btn.dataset.toggleInvoice, {}, 'PATCH');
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
  container.querySelectorAll('[data-reschedule-visit]').forEach((btn) =>
    btn.addEventListener('click', () => openRescheduleVisitModal(btn.dataset.rescheduleVisit))
  );
  container.querySelectorAll('[data-delete-visit]').forEach((btn) =>
    btn.addEventListener('click', () => confirmDeleteVisit(btn.dataset.deleteVisit))
  );
  container.querySelectorAll('[data-copy-visit]').forEach((btn) =>
    btn.addEventListener('click', () => copyVisitSummary(btn.dataset.copyVisit))
  );
  container.querySelectorAll('[data-toggle-test]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const [visitId, testId] = btn.dataset.toggleTest.split('::');
      try {
        await toggleVisitTestStatus(visitId, testId);
        showToast('Lab test status updated');
      } catch (err) {
        showToast(err.message);
      }
    })
  );
  container.querySelectorAll('[data-view-upload]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const v = getClinicVisits().find((item) => item.id === btn.dataset.viewUpload);
      if (v && v.uploadedRx) openAttachmentModal(v.uploadedRx);
    })
  );
}
