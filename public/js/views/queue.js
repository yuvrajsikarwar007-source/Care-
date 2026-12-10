import {
  getClinicPatients,
  getClinicAppointments,
  createClinicAppointment,
  updateClinicAppointment,
  deleteClinicAppointment,
} from '../store.js';
import {
  escapeHtml,
  formatDateTime,
  toLocalDateTimeInputValue,
  formatCountdown,
  showToast,
} from '../utils.js';
import { uiState, isClinicalUser, appointmentStatusBadgeClass, navigate } from '../state.js';
import { openModal, closeModal } from '../components/modals.js';

export function openClinicAppointmentModal(mode = 'Walk-in') {
  const patients = getClinicPatients();
  const isWalkin = mode === 'Walk-in';
  const defaultDate = toLocalDateTimeInputValue(new Date().toISOString());

  openModal(`
    <div class="modal-card" style="max-width:540px;">
      <div class="modal-header">
        <strong>${isWalkin ? 'Walk-in Check-in (Today’s Queue)' : 'Schedule Clinic Appointment'}</strong>
        <button class="btn btn-secondary btn-sm" data-close-modal>Close</button>
      </div>
      <div class="modal-body">
        ${
          patients.length === 0
            ? `<div class="empty-state">No registered patients yet. Add a patient first in Patients Directory.</div>`
            : `
              <form id="clinicApptModalForm" class="form-grid" style="grid-template-columns:1fr;">
                <div class="field">
                  <label for="caPatient">Select Patient *</label>
                  <select id="caPatient" required>
                    ${patients
                      .map(
                        (p) =>
                          `<option value="${escapeHtml(p.id)}">${escapeHtml(p.fullName)} (${escapeHtml(p.age)}y, ${escapeHtml(p.phone)})</option>`
                      )
                      .join('')}
                  </select>
                </div>
                <div class="field">
                  <label for="caDate">Date &amp; Time *</label>
                  <input id="caDate" type="datetime-local" required value="${escapeHtml(defaultDate)}" />
                </div>
                <div class="field">
                  <label for="caReason">Reason / Chief Complaint</label>
                  <input id="caReason" type="text" placeholder="e.g., Walk-in fever checkup" />
                </div>
                <div class="field">
                  <label for="caNotes">Reception / Triage Note</label>
                  <input id="caNotes" type="text" placeholder="e.g., Priority, BP checked at desk" />
                </div>
                <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px;">
                  <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
                  <button type="submit" class="btn btn-primary">${isWalkin ? 'Check In & Assign Token' : 'Schedule Appointment'}</button>
                </div>
              </form>
            `
        }
      </div>
    </div>
  `);

  document.getElementById('clinicApptModalForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawDate = document.getElementById('caDate').value;
    try {
      const created = await createClinicAppointment({
        patientId: document.getElementById('caPatient').value,
        requestedAt: rawDate ? new Date(rawDate).toISOString() : new Date().toISOString(),
        reason: document.getElementById('caReason').value.trim(),
        clinicNotes: document.getElementById('caNotes').value.trim(),
        requestType: isWalkin ? 'Walk-in' : 'Confirmed',
        status: isWalkin ? 'Checked In' : 'Confirmed',
      });
      closeModal();
      showToast(
        created.queueNumber
          ? `Checked in — Queue Token #${created.queueNumber}`
          : 'Appointment scheduled'
      );
    } catch (err) {
      showToast(err.message);
    }
  });
}

function openEditClinicAppointmentModal(appt) {
  openModal(`
    <div class="modal-card" style="max-width:520px;">
      <div class="modal-header">
        <strong>Adjust Appointment: ${escapeHtml(appt.patient?.fullName || 'Patient')}</strong>
        <button class="btn btn-secondary btn-sm" data-close-modal>Close</button>
      </div>
      <div class="modal-body">
        <form id="editClinicApptForm" class="form-grid" style="grid-template-columns:1fr;">
          <div class="field">
            <label for="ecaDate">Date &amp; Time *</label>
            <input id="ecaDate" type="datetime-local" required value="${escapeHtml(toLocalDateTimeInputValue(appt.requestedAt))}" />
          </div>
          <div class="field">
            <label for="ecaStatus">Status</label>
            <select id="ecaStatus">
              ${['Requested', 'Confirmed', 'Checked In', 'In Consultation', 'Completed', 'Cancelled']
                .map((s) => `<option ${appt.status === s ? 'selected' : ''}>${s}</option>`)
                .join('')}
            </select>
          </div>
          <div class="field">
            <label for="ecaNotes">Clinic Note (Visible to Patient)</label>
            <input id="ecaNotes" type="text" placeholder="e.g., Confirmed for 11:00 AM slot" value="${escapeHtml(appt.clinicNotes || '')}" />
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px;">
            <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
            <button type="submit" class="btn btn-primary">Save Appointment</button>
          </div>
        </form>
      </div>
    </div>
  `);

  document.getElementById('editClinicApptForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawDate = document.getElementById('ecaDate').value;
    try {
      await updateClinicAppointment(appt.id, {
        requestedAt: new Date(rawDate).toISOString(),
        status: document.getElementById('ecaStatus').value,
        clinicNotes: document.getElementById('ecaNotes').value.trim(),
      });
      closeModal();
      showToast('Appointment updated');
    } catch (err) {
      showToast(err.message);
    }
  });
}

export function renderQueue(container) {
  const appointments = getClinicAppointments();
  const q = uiState.globalQuery.trim().toLowerCase();
  const todayKey = new Date().toISOString().slice(0, 10);

  const requestedList = appointments.filter((a) => a.status === 'Requested');
  const waitingList = appointments.filter((a) => a.status === 'Checked In');
  const inConsultList = appointments.filter((a) => a.status === 'In Consultation');
  const confirmedList = appointments.filter((a) => a.status === 'Confirmed');

  const filtered = appointments.filter((a) => {
    const matchesSearch =
      !q ||
      (a.patient?.fullName || '').toLowerCase().includes(q) ||
      (a.patient?.phone || '').toLowerCase().includes(q) ||
      (a.reason || '').toLowerCase().includes(q);
    if (!matchesSearch) return false;

    if (uiState.queueFilter === 'requests') return a.status === 'Requested';
    if (uiState.queueFilter === 'today') {
      return (
        a.status === 'Checked In' ||
        a.status === 'In Consultation' ||
        (String(a.requestedAt || '').slice(0, 10) === todayKey && a.status !== 'Cancelled')
      );
    }
    if (uiState.queueFilter === 'active') return a.status !== 'Completed' && a.status !== 'Cancelled';
    return true;
  });

  container.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">Pending Requests</div>
        <div class="stat-value">${requestedList.length}</div>
        <div class="stat-hint">Booking &amp; reschedule approvals</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Waiting (Checked In)</div>
        <div class="stat-value">${waitingList.length}</div>
        <div class="stat-hint">Assigned daily queue token</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">In Consultation</div>
        <div class="stat-value">${inConsultList.length}</div>
        <div class="stat-hint">Currently with doctor</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Confirmed Slots</div>
        <div class="stat-value">${confirmedList.length}</div>
        <div class="stat-hint">Ready for check-in</div>
      </div>
    </div>

    ${
      requestedList.length > 0
        ? `
          <div class="card" style="margin-bottom:18px;border-color:#fcd34d;">
            <div class="card-header" style="background:#fffbeb;">
              <h2 class="card-title">Patient Booking &amp; Reschedule Requests (${requestedList.length})</h2>
              <span class="badge badge-amber">Action Required</span>
            </div>
            <div class="card-body">
              ${requestedList
                .map(
                  (a) => `
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px;border:1px solid var(--border);border-radius:10px;margin-bottom:10px;background:#fff;flex-wrap:wrap;">
                    <div>
                      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                        <strong>${escapeHtml(a.patient?.fullName || 'Patient')}</strong>
                        <span class="badge ${a.requestType === 'Reschedule' ? 'badge-amber' : 'badge-blue'}">${escapeHtml(a.requestType)}</span>
                        <span style="font-size:12.5px;color:var(--text-muted);">${escapeHtml(a.patient?.phone || '')}</span>
                      </div>
                      <div style="font-size:13.5px;font-weight:600;color:var(--primary-ink);margin-top:4px;">
                        Requested: ${escapeHtml(formatDateTime(a.requestedAt))}
                      </div>
                      ${
                        a.visit
                          ? `<div style="font-size:12px;color:var(--text-muted);">Original visit: ${escapeHtml(
                              a.visit.disease
                            )}${a.visit.nextAppointmentAt ? ` (was ${escapeHtml(formatDateTime(a.visit.nextAppointmentAt))})` : ''}</div>`
                          : ''
                      }
                      ${a.reason ? `<div style="font-size:12.5px;margin-top:3px;"><strong>Reason:</strong> ${escapeHtml(a.reason)}</div>` : ''}
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      <button class="btn btn-primary btn-sm" data-appt-action="confirm" data-appt-id="${escapeHtml(a.id)}">Confirm</button>
                      <button class="btn btn-secondary btn-sm" data-appt-action="checkin" data-appt-id="${escapeHtml(a.id)}">Confirm &amp; Check In</button>
                      <button class="btn btn-secondary btn-sm" data-appt-action="edit" data-appt-id="${escapeHtml(a.id)}">Adjust Time</button>
                      <button class="btn btn-danger btn-sm" data-appt-action="cancel" data-appt-id="${escapeHtml(a.id)}">Decline</button>
                    </div>
                  </div>
                `
                )
                .join('')}
            </div>
          </div>
        `
        : ''
    }

    <div class="card">
      <div class="card-header">
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          <h2 class="card-title" style="margin-right:8px;">Queue &amp; Check-in Board (${filtered.length})</h2>
          <button class="btn btn-sm ${uiState.queueFilter === 'active' ? 'btn-primary' : 'btn-secondary'}" data-qfilter="active">Active</button>
          <button class="btn btn-sm ${uiState.queueFilter === 'today' ? 'btn-primary' : 'btn-secondary'}" data-qfilter="today">Today's Queue</button>
          <button class="btn btn-sm ${uiState.queueFilter === 'requests' ? 'btn-primary' : 'btn-secondary'}" data-qfilter="requests">Requests</button>
          <button class="btn btn-sm ${uiState.queueFilter === 'all' ? 'btn-primary' : 'btn-secondary'}" data-qfilter="all">All History</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-secondary btn-sm" id="scheduleApptBtn">+ Schedule Slot</button>
          <button class="btn btn-primary btn-sm" id="walkinCheckinBtn">+ Walk-in Check-in</button>
        </div>
      </div>
      <div class="table-wrap">
        ${
          filtered.length === 0
            ? `<div class="empty-state">No appointments in this queue view. Click <strong>+ Walk-in Check-in</strong> or <strong>+ Schedule Slot</strong> to add one.</div>`
            : `<table>
                <thead>
                  <tr>
                    <th>Token &amp; Status</th>
                    <th>Patient</th>
                    <th>Scheduled / Requested</th>
                    <th>Type &amp; Reason</th>
                    <th>Queue Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${filtered
                    .map(
                      (a) => `
                      <tr>
                        <td>
                          ${
                            a.queueNumber
                              ? `<div style="font-size:16px;font-weight:800;color:var(--primary-ink);">#${escapeHtml(a.queueNumber)}</div>`
                              : `<div style="font-size:12px;color:var(--text-muted);">No token</div>`
                          }
                          <span class="badge ${appointmentStatusBadgeClass(a.status)}" style="margin-top:4px;">${escapeHtml(a.status)}</span>
                        </td>
                        <td>
                          <strong>${escapeHtml(a.patient?.fullName || 'Unknown')}</strong>
                          <div style="font-size:12px;color:var(--text-muted);">
                            ${escapeHtml(a.patient?.phone || '—')}${a.patient ? ` · ${escapeHtml(a.patient.age)}y, ${escapeHtml(a.patient.gender)}` : ''}
                          </div>
                        </td>
                        <td>
                          <div style="font-weight:600;">${escapeHtml(formatDateTime(a.requestedAt))}</div>
                          <div style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(formatCountdown(a.requestedAt))}</div>
                        </td>
                        <td>
                          <span class="badge badge-slate">${escapeHtml(a.requestType)}</span>
                          ${a.reason ? `<div style="font-size:12.5px;margin-top:4px;">${escapeHtml(a.reason)}</div>` : ''}
                          ${a.clinicNotes ? `<div style="font-size:11.5px;color:var(--primary-ink);margin-top:2px;">Note: ${escapeHtml(a.clinicNotes)}</div>` : ''}
                        </td>
                        <td>
                          <div style="display:flex;gap:5px;flex-wrap:wrap;">
                            ${
                              a.status === 'Requested'
                                ? `<button class="btn btn-primary btn-sm" data-appt-action="confirm" data-appt-id="${escapeHtml(a.id)}">Confirm</button>`
                                : ''
                            }
                            ${
                              a.status === 'Requested' || a.status === 'Confirmed'
                                ? `<button class="btn btn-primary btn-sm" data-appt-action="checkin" data-appt-id="${escapeHtml(a.id)}">Check In</button>`
                                : ''
                            }
                            ${
                              a.status === 'Checked In'
                                ? `<button class="btn btn-primary btn-sm" data-appt-action="start-consult" data-appt-id="${escapeHtml(a.id)}">Start Consult</button>`
                                : ''
                            }
                            ${
                              a.status === 'In Consultation' && a.patientId && isClinicalUser()
                                ? `<button class="btn btn-primary btn-sm" data-appt-action="write-rx" data-appt-id="${escapeHtml(a.id)}">+ Write Rx</button>`
                                : ''
                            }
                            ${
                              a.status === 'Checked In' || a.status === 'In Consultation'
                                ? `<button class="btn btn-secondary btn-sm" data-appt-action="complete" data-appt-id="${escapeHtml(a.id)}">Complete</button>`
                                : ''
                            }
                            ${
                              a.status !== 'Completed' && a.status !== 'Cancelled'
                                ? `
                                  <button class="btn btn-secondary btn-sm" data-appt-action="edit" data-appt-id="${escapeHtml(a.id)}">Edit</button>
                                  <button class="btn btn-danger btn-sm" data-appt-action="cancel" data-appt-id="${escapeHtml(a.id)}">Cancel</button>
                                `
                                : `<button class="btn btn-danger btn-sm" data-appt-action="delete" data-appt-id="${escapeHtml(a.id)}">Delete</button>`
                            }
                          </div>
                        </td>
                      </tr>
                    `
                    )
                    .join('')}
                </tbody>
              </table>`
        }
      </div>
    </div>
  `;

  container.querySelectorAll('[data-qfilter]').forEach((btn) =>
    btn.addEventListener('click', () => {
      uiState.queueFilter = btn.dataset.qfilter;
      renderQueue(container);
    })
  );

  container.querySelector('#walkinCheckinBtn').addEventListener('click', () => openClinicAppointmentModal('Walk-in'));
  container.querySelector('#scheduleApptBtn').addEventListener('click', () => openClinicAppointmentModal('Confirmed'));

  container.querySelectorAll('[data-appt-action]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const action = btn.dataset.apptAction;
      const apptId = btn.dataset.apptId;
      const appt = getClinicAppointments().find((x) => x.id === apptId);
      if (!appt) return;

      try {
        if (action === 'confirm') {
          await updateClinicAppointment(apptId, { status: 'Confirmed' });
          showToast('Appointment confirmed');
        } else if (action === 'checkin') {
          const updated = await updateClinicAppointment(apptId, { status: 'Checked In' });
          showToast(`Checked in — Queue Token #${updated.queueNumber || ''}`);
        } else if (action === 'start-consult') {
          await updateClinicAppointment(apptId, { status: 'In Consultation' });
          showToast('Moved to In Consultation');
        } else if (action === 'write-rx') {
          if (appt.patientId) navigate('consultation', { patientId: appt.patientId });
        } else if (action === 'complete') {
          await updateClinicAppointment(apptId, { status: 'Completed' });
          showToast('Appointment marked Completed');
        } else if (action === 'cancel') {
          await updateClinicAppointment(apptId, { status: 'Cancelled' });
          showToast('Appointment cancelled');
        } else if (action === 'delete') {
          await deleteClinicAppointment(apptId);
          showToast('Appointment deleted');
        } else if (action === 'edit') {
          openEditClinicAppointmentModal(appt);
        }
      } catch (err) {
        showToast(err.message);
      }
    })
  );
}
