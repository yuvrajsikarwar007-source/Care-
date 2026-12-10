import {
  getPatientAccount,
  getPatientDashboard,
  togglePatientMedicineAdherence,
  requestPatientAppointment,
  cancelPatientAppointment,
  uploadPatientPastReport,
  deletePatientPastReport,
} from '../store.js';
import {
  escapeHtml,
  formatDate,
  formatDateTime,
  toLocalDateTimeInputValue,
  formatCountdown,
  formatBytes,
  formatCurrency,
  showToast,
  buildMedicineSchedule,
  adherenceDoseKey,
  computeVisitAdherence,
  renderVitalsChartsHtml,
} from '../utils.js';
import { uiState, PATIENT_VIEW_META, appointmentStatusBadgeClass } from '../state.js';
import {
  openModal,
  closeModal,
  openVisitChatModal,
  renderPrintableReceiptModal,
  renderPrintableRxModal,
  openAttachmentModal,
} from '../components/modals.js';

function getNextAppointment(dash) {
  const upcoming = (dash.upcomingAppointments || []).filter(
    (a) => new Date(a.appointmentAt).getTime() >= Date.now() - 24 * 60 * 60 * 1000
  );
  return upcoming[0] || (dash.upcomingAppointments || [])[0] || null;
}

function bindPatientAdherenceCheckboxes(container) {
  container.querySelectorAll('[data-adherence-check]').forEach((checkbox) => {
    checkbox.addEventListener('change', async (e) => {
      const el = e.target;
      const nextTaken = Boolean(el.checked);
      el.disabled = true;
      try {
        await togglePatientMedicineAdherence(el.dataset.visitId, {
          medicineId: el.dataset.medId,
          doseDate: el.dataset.doseDate,
          doseSlot: el.dataset.doseSlot,
          taken: nextTaken,
        });
        showToast(nextTaken ? 'Dose marked as taken' : 'Dose unmarked');
      } catch (err) {
        el.checked = !nextTaken;
        el.disabled = false;
        showToast(err.message);
      }
    });
  });
}

function openPatientRxModal(acc, visit) {
  const clinicObj = {
    name: visit.doctor.clinicName,
    address: visit.doctor.clinicAddress,
    phone: visit.doctor.clinicPhone,
    doctorName: visit.doctor.name,
    specialization: visit.doctor.specialization,
    regNo: visit.doctor.regNo,
  };
  const patObj = {
    fullName: acc.fullName,
    age: acc.age,
    gender: acc.gender,
    phone: acc.phone,
  };
  renderPrintableRxModal(clinicObj, patObj, visit);
}

function openPatientReceiptModal(acc, visit) {
  const clinicObj = {
    name: visit.doctor.clinicName,
    address: visit.doctor.clinicAddress,
    phone: visit.doctor.clinicPhone,
    doctorName: visit.doctor.name,
    specialization: visit.doctor.specialization,
    regNo: visit.doctor.regNo,
  };
  const patObj = {
    fullName: acc.fullName,
    age: acc.age,
    gender: acc.gender,
    phone: acc.phone,
  };
  renderPrintableReceiptModal(clinicObj, patObj, visit);
}

function openPatientRescheduleModal({ visitId, clinicId, currentAt, disease }) {
  openModal(`
    <div class="modal-card" style="max-width:500px;">
      <div class="modal-header">
        <strong>Request Appointment Reschedule</strong>
        <button class="btn btn-secondary btn-sm" data-close-modal>Close</button>
      </div>
      <div class="modal-body">
        <div style="font-size:13px;color:var(--text-muted);margin-bottom:12px;">
          <strong>Related Visit:</strong> ${escapeHtml(disease)}<br/>
          <strong>Current Slot:</strong> ${escapeHtml(formatDateTime(currentAt))}
        </div>
        <form id="patRescheduleForm" class="form-grid" style="grid-template-columns:1fr;">
          <div class="field">
            <label for="prNewAt">Preferred New Date &amp; Time *</label>
            <input id="prNewAt" type="datetime-local" required value="${escapeHtml(toLocalDateTimeInputValue(currentAt))}" />
          </div>
          <div class="field">
            <label for="prReason">Reason for Rescheduling</label>
            <input id="prReason" type="text" placeholder="e.g., Unavailable on original date, prefer morning" />
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px;">
            <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
            <button type="submit" class="btn btn-primary">Send Reschedule Request</button>
          </div>
        </form>
      </div>
    </div>
  `);

  document.getElementById('patRescheduleForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawDate = document.getElementById('prNewAt').value;
    if (!rawDate) return;
    try {
      await requestPatientAppointment({
        clinicId,
        visitId,
        requestedAt: new Date(rawDate).toISOString(),
        reason: document.getElementById('prReason').value.trim() || 'Patient requested reschedule',
        requestType: 'Reschedule',
      });
      closeModal();
      showToast('Reschedule request sent to your clinic!');
    } catch (err) {
      showToast(err.message);
    }
  });
}

function renderPatientOverview(container, acc, dash) {
  const visits = dash.visits || [];
  const doctors = dash.doctorsMet || [];
  const nextAppt = getNextAppointment(dash);
  const latestVisit = visits[0] || null;

  const allTests = visits.flatMap((v) =>
    (v.tests || []).map((t) => ({ ...t, disease: v.disease, doctorName: v.doctor.name, visitDate: v.visitDate }))
  );
  const todaySchedule = latestVisit ? buildMedicineSchedule(latestVisit)[0] : null;
  const paidBillsTotal = visits.reduce(
    (sum, v) => sum + (v.invoice?.paymentStatus === 'Paid' ? v.invoice.totalAmount : 0),
    0
  );
  const pendingBillsTotal = visits.reduce(
    (sum, v) => sum + (v.invoice && v.invoice.paymentStatus !== 'Paid' ? v.invoice.totalAmount : 0),
    0
  );

  container.innerHTML = `
    ${
      nextAppt
        ? `
          <div class="appt-banner">
            <div>
              <div class="appt-banner-label">Your Next Doctor Appointment (${escapeHtml(formatCountdown(nextAppt.appointmentAt))})</div>
              <div class="appt-banner-date">${escapeHtml(formatDateTime(nextAppt.appointmentAt))}</div>
              <div style="font-size:14px;">
                <strong>${escapeHtml(nextAppt.doctor.name)}</strong> (${escapeHtml(nextAppt.doctor.specialization)}) · ${escapeHtml(nextAppt.doctor.clinicName)}
              </div>
              <div style="font-size:12.5px;opacity:0.9;margin-top:4px;">
                ${escapeHtml(nextAppt.doctor.clinicAddress || '')} ${nextAppt.doctor.clinicPhone ? `· ${escapeHtml(nextAppt.doctor.clinicPhone)}` : ''}
                ${nextAppt.notes ? `<br/><strong>Note:</strong> ${escapeHtml(nextAppt.notes)}` : ''}
              </div>
            </div>
            <div style="display:flex;gap:8px;">
              <button class="btn btn-secondary btn-sm" id="bookApptBannerBtn">+ Book Appointment</button>
              <button class="btn btn-secondary btn-sm" id="viewAllApptsBtn">All Appointments</button>
            </div>
          </div>
        `
        : `
          <div class="card" style="margin-bottom:18px;">
            <div class="card-body" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
              <div>
                <strong>No upcoming appointment scheduled yet</strong>
                <div style="font-size:13px;color:var(--text-muted);">Book an appointment with a clinic or check back after your doctor schedules a follow-up.</div>
              </div>
              <button class="btn btn-primary btn-sm" id="bookApptBannerBtn">+ Book Appointment</button>
            </div>
          </div>
        `
    }

    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">Doctors Met</div>
        <div class="stat-value">${doctors.length}</div>
        <div class="stat-hint">Across linked clinics</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Consultations</div>
        <div class="stat-value">${visits.length}</div>
        <div class="stat-hint">Diagnosed visits</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Recommended Tests</div>
        <div class="stat-value">${allTests.length}</div>
        <div class="stat-hint">${allTests.filter((t) => t.status !== 'Completed').length} pending</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Billing &amp; Invoices</div>
        <div class="stat-value" style="font-size:21px;">${escapeHtml(formatCurrency(paidBillsTotal + pendingBillsTotal))}</div>
        <div class="stat-hint">
          ${escapeHtml(formatCurrency(paidBillsTotal))} paid · ${escapeHtml(formatCurrency(pendingBillsTotal))} pending
        </div>
      </div>
    </div>

    ${
      visits.length === 0
        ? `
          <div class="card">
            <div class="card-body empty-state">
              <strong>No clinic records linked to ${escapeHtml(acc.phone)} / ${escapeHtml(acc.email)} yet.</strong>
              <p style="margin:6px 0 0;">Once your doctor creates a consultation using your phone number or email, your disease, doctor info, tests, medicines &amp; appointment will appear here automatically.</p>
            </div>
          </div>
        `
        : `
          <div class="grid-2">
            <div class="card">
              <div class="card-header">
                <h2 class="card-title">Latest Diagnosis &amp; Doctor Met</h2>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button class="btn btn-secondary btn-sm" id="openLatestChatBtn">
                    Follow-Up Q&amp;A (${(latestVisit.messages || []).length})
                  </button>
                  ${
                    latestVisit.invoice
                      ? `<button class="btn btn-secondary btn-sm" id="openLatestReceiptBtn">Receipt</button>`
                      : ''
                  }
                  <button class="btn btn-secondary btn-sm" id="openLatestRxBtn">Print / View Rx</button>
                </div>
              </div>
              <div class="card-body">
                <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(formatDateTime(latestVisit.visitDate))}</div>
                <div style="font-size:18px;font-weight:700;margin:4px 0 6px;color:var(--primary-ink);">${escapeHtml(latestVisit.disease)}</div>
                ${latestVisit.symptoms ? `<div style="font-size:13px;margin-bottom:10px;"><strong>Symptoms:</strong> ${escapeHtml(latestVisit.symptoms)}</div>` : ''}

                <div style="background:var(--surface-alt);border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:12px;">
                  <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-muted);">Doctor You Met</div>
                  <div style="font-weight:700;margin-top:3px;">${escapeHtml(latestVisit.doctor.name)}</div>
                  <div style="font-size:12.5px;color:var(--text-muted);">
                    ${escapeHtml(latestVisit.doctor.specialization)} · Reg: ${escapeHtml(latestVisit.doctor.regNo || '—')}
                  </div>
                  <div style="font-size:12.5px;margin-top:4px;">
                    <strong>${escapeHtml(latestVisit.doctor.clinicName)}</strong> — ${escapeHtml(latestVisit.doctor.clinicAddress || '')} (${escapeHtml(latestVisit.doctor.clinicPhone || '')})
                  </div>
                  ${
                    latestVisit.invoice
                      ? `<div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px;">
                          <span><strong>Bill (${escapeHtml(latestVisit.invoice.invoiceNumber)}):</strong> ${escapeHtml(formatCurrency(latestVisit.invoice.totalAmount))}</span>
                          <span class="badge ${latestVisit.invoice.paymentStatus === 'Paid' ? 'badge-green' : 'badge-amber'}">${escapeHtml(latestVisit.invoice.paymentStatus)}</span>
                        </div>`
                      : ''
                  }
                </div>

                <div style="font-size:12px;font-weight:700;text-transform:uppercase;color:var(--text-muted);margin-bottom:6px;">Recommended Tests</div>
                ${
                  latestVisit.tests.length === 0
                    ? `<div style="font-size:13px;color:var(--text-muted);">No tests recommended.</div>`
                    : latestVisit.tests
                        .map(
                          (t) => `
                          <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid var(--border);font-size:13px;">
                            <div>
                              <strong>${escapeHtml(t.name)}</strong>
                              ${t.instructions ? `<div style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(t.instructions)}</div>` : ''}
                            </div>
                            <span class="badge ${t.status === 'Completed' ? 'badge-green' : 'badge-amber'}">${escapeHtml(t.status)}</span>
                          </div>
                        `
                        )
                        .join('')
                }
              </div>
            </div>

            <div class="card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Daily Medicine Schedule</h2>
                  ${
                    todaySchedule && todaySchedule.items.length > 0
                      ? (() => {
                          const adh = computeVisitAdherence(latestVisit);
                          return `<div style="font-size:12px;color:var(--text-muted);margin-top:2px;">Overall adherence: <strong>${adh.takenCount}/${adh.totalCount}</strong> doses (${adh.percent}%)</div>`;
                        })()
                      : ''
                  }
                </div>
                <button class="btn btn-primary btn-sm" id="openFullScheduleBtn">Full Date &amp; Time Plan</button>
              </div>
              <div class="card-body">
                ${
                  !todaySchedule || todaySchedule.items.length === 0
                    ? `<div class="empty-state">No medicines prescribed yet.</div>`
                    : (() => {
                        const adh = computeVisitAdherence(latestVisit);
                        return `
                          <div style="font-size:12px;color:var(--text-muted);margin-bottom:10px;">
                            Day 1 (${escapeHtml(todaySchedule.dateLabel)}) — Check off each dose as you take it:
                          </div>
                          ${todaySchedule.items
                            .map((item) => {
                              const isTaken = adh.takenSet.has(
                                adherenceDoseKey(item.medicineId, item.dateKey, item.slot)
                              );
                              return `
                                <div class="overview-dose-card ${isTaken ? 'dose-taken' : ''}">
                                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                                    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                                      <span class="badge badge-teal">${escapeHtml(item.slot)} · ${escapeHtml(item.time)}</span>
                                      <span class="badge badge-blue">${escapeHtml(item.howToTake)}</span>
                                    </div>
                                    <label class="adherence-check">
                                      <input
                                        type="checkbox"
                                        ${isTaken ? 'checked' : ''}
                                        data-adherence-check
                                        data-visit-id="${escapeHtml(latestVisit.id)}"
                                        data-med-id="${escapeHtml(item.medicineId)}"
                                        data-dose-date="${escapeHtml(item.dateKey)}"
                                        data-dose-slot="${escapeHtml(item.slot)}"
                                      />
                                      <span>${isTaken ? 'Taken' : 'Mark taken'}</span>
                                    </label>
                                  </div>
                                  <div style="font-weight:700;margin-top:6px;">${escapeHtml(item.medicineName)} — ${escapeHtml(item.dosage)}</div>
                                  ${item.notes ? `<div style="font-size:12px;color:var(--text-muted);margin-top:2px;">${escapeHtml(item.notes)}</div>` : ''}
                                </div>
                              `;
                            })
                            .join('')}
                        `;
                      })()
                }
              </div>
            </div>
          </div>

          <div class="card" style="margin-top:16px;">
            <div class="card-header">
              <div>
                <h2 class="card-title">Vitals Trend Charts</h2>
                <div style="font-size:12px;color:var(--text-muted);">Blood pressure, temperature, pulse &amp; SpO2 across your clinic visits</div>
              </div>
              <span class="badge badge-teal">${visits.length} Visit${visits.length === 1 ? '' : 's'}</span>
            </div>
            <div class="card-body">
              ${renderVitalsChartsHtml(visits)}
            </div>
          </div>
        `
    }
  `;

  container.querySelector('#viewAllApptsBtn')?.addEventListener('click', () => {
    uiState.patientView = 'appointments';
    renderPatientPortal();
  });
  container.querySelector('#bookApptBannerBtn')?.addEventListener('click', () => {
    uiState.patientView = 'appointments';
    renderPatientPortal();
  });
  container.querySelector('#openFullScheduleBtn')?.addEventListener('click', () => {
    uiState.patientView = 'schedule';
    renderPatientPortal();
  });
  container.querySelector('#openLatestRxBtn')?.addEventListener('click', () => {
    if (latestVisit) openPatientRxModal(acc, latestVisit);
  });
  container.querySelector('#openLatestReceiptBtn')?.addEventListener('click', () => {
    if (latestVisit) openPatientReceiptModal(acc, latestVisit);
  });
  container.querySelector('#openLatestChatBtn')?.addEventListener('click', () => {
    if (latestVisit) openVisitChatModal(latestVisit.id, 'patient');
  });
  bindPatientAdherenceCheckboxes(container);
}

function renderPatientDoctors(container, dash) {
  const doctors = dash.doctorsMet || [];
  if (doctors.length === 0) {
    container.innerHTML = `<div class="card"><div class="card-body empty-state">No doctor consultations linked to your account yet.</div></div>`;
    return;
  }

  container.innerHTML = `
    <div class="doctor-grid">
      ${doctors
        .map(
          (d) => `
          <div class="doctor-card">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
              <div>
                <div style="font-size:17px;font-weight:700;color:var(--primary-ink);">${escapeHtml(d.name)}</div>
                <div style="font-size:13px;color:var(--text-muted);">${escapeHtml(d.specialization)}</div>
              </div>
              <span class="badge badge-teal">${d.visitCount} Visit${d.visitCount === 1 ? '' : 's'}</span>
            </div>
            <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);font-size:13px;display:flex;flex-direction:column;gap:5px;">
              <div><strong>Clinic / Hospital:</strong> ${escapeHtml(d.clinicName)} (${escapeHtml(d.clinicType)})</div>
              <div><strong>Medical Reg. No:</strong> ${escapeHtml(d.regNo || '—')}</div>
              <div><strong>Clinic Phone:</strong> ${escapeHtml(d.clinicPhone || '—')}</div>
              <div><strong>Address:</strong> ${escapeHtml(d.clinicAddress || '—')}</div>
              <div><strong>Last Visit:</strong> ${escapeHtml(formatDate(d.lastVisitDate))} — <em>${escapeHtml(d.lastDisease)}</em></div>
            </div>
          </div>
        `
        )
        .join('')}
    </div>
  `;
}

function renderPatientSchedule(container, dash) {
  const visits = dash.visits || [];
  const visitsWithMeds = visits.filter((v) => v.medicines && v.medicines.length > 0);

  if (visitsWithMeds.length === 0) {
    container.innerHTML = `<div class="card"><div class="card-body empty-state">No medicine prescriptions found yet.</div></div>`;
    return;
  }

  container.innerHTML = visitsWithMeds
    .map((v) => {
      const days = buildMedicineSchedule(v);
      const adh = computeVisitAdherence(v);
      return `
        <div class="card" style="margin-bottom:18px;">
          <div class="card-header">
            <div>
              <h2 class="card-title">${escapeHtml(v.disease)}</h2>
              <div style="font-size:12px;color:var(--text-muted);">
                Prescribed by ${escapeHtml(v.doctor.name)} (${escapeHtml(v.doctor.clinicName)}) on ${escapeHtml(formatDate(v.visitDate))}
              </div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <span class="badge ${adh.takenCount > 0 ? 'badge-green' : 'badge-slate'}">
                Adherence: ${adh.takenCount} / ${adh.totalCount} (${adh.percent}%)
              </span>
              <span class="badge badge-teal">${v.medicines.length} Medicine${v.medicines.length === 1 ? '' : 's'}</span>
            </div>
          </div>
          <div class="card-body">
            <div class="adherence-progress-wrap" aria-label="Medicine adherence progress">
              <div class="adherence-progress-bar">
                <div class="adherence-progress-fill" style="width:${adh.percent}%;"></div>
              </div>
              <span style="font-size:12px;color:var(--text-muted);">${adh.percent}% completed</span>
            </div>
            ${days
              .map((day) => {
                const dayTaken = day.items.filter((item) =>
                  adh.takenSet.has(adherenceDoseKey(item.medicineId, item.dateKey, item.slot))
                ).length;
                return `
                <div class="schedule-day-card">
                  <div class="schedule-day-header">
                    <span>${escapeHtml(day.dateLabel)}</span>
                    <span class="badge ${dayTaken === day.items.length && day.items.length > 0 ? 'badge-green' : 'badge-slate'}">
                      ${dayTaken} / ${day.items.length} Taken
                    </span>
                  </div>
                  ${day.items
                    .map((item) => {
                      const isTaken = adh.takenSet.has(
                        adherenceDoseKey(item.medicineId, item.dateKey, item.slot)
                      );
                      return `
                      <div class="schedule-slot-row ${isTaken ? 'dose-taken' : ''}">
                        <div>
                          <span class="badge badge-teal">${escapeHtml(item.slot)}</span>
                          <div style="font-size:12px;color:var(--text-muted);margin-top:3px;">${escapeHtml(item.time)}</div>
                        </div>
                        <div>
                          <strong>${escapeHtml(item.medicineName)}</strong>
                          <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(item.dosage)} · ${item.totalDays}-day course</div>
                        </div>
                        <div>
                          <span class="badge badge-blue">${escapeHtml(item.howToTake)}</span>
                        </div>
                        <div style="font-size:12.5px;color:var(--text-muted);">
                          ${escapeHtml(item.notes || 'Take as prescribed')}
                        </div>
                        <div>
                          <label class="adherence-check">
                            <input
                              type="checkbox"
                              ${isTaken ? 'checked' : ''}
                              data-adherence-check
                              data-visit-id="${escapeHtml(v.id)}"
                              data-med-id="${escapeHtml(item.medicineId)}"
                              data-dose-date="${escapeHtml(item.dateKey)}"
                              data-dose-slot="${escapeHtml(item.slot)}"
                            />
                            <span>${isTaken ? 'Taken' : 'Mark taken'}</span>
                          </label>
                        </div>
                      </div>
                    `;
                    })
                    .join('')}
                </div>
              `;
              })
              .join('')}
          </div>
        </div>
      `;
    })
    .join('');

  bindPatientAdherenceCheckboxes(container);
}

function renderPatientRecords(container, acc, dash) {
  const visits = dash.visits || [];
  const pastReports = dash.pastReports || [];

  container.innerHTML = `
    <div class="card" style="margin-bottom:18px;">
      <div class="card-header">
        <div>
          <h2 class="card-title">Upload Past Reports &amp; Prior Prescriptions</h2>
          <div style="font-size:12px;color:var(--text-muted);">Share outside lab tests, scans, or previous prescriptions so your linked doctors can review them during consultation.</div>
        </div>
        <span class="badge badge-teal">${pastReports.length} Uploaded</span>
      </div>
      <div class="card-body">
        <form id="patientUploadReportForm" class="form-grid-3" style="margin-bottom:16px;">
          <div class="field">
            <label for="prTitle">Report / Prescription Title *</label>
            <input id="prTitle" type="text" required placeholder="e.g., CBC Lab Report or Old Rx" />
          </div>
          <div class="field">
            <label for="prCategory">Category</label>
            <select id="prCategory">
              <option>Lab Report</option>
              <option>Prior Prescription</option>
              <option>Imaging / Scan</option>
              <option>Discharge Summary</option>
              <option>Other</option>
            </select>
          </div>
          <div class="field">
            <label for="prDate">Report Date</label>
            <input id="prDate" type="date" />
          </div>
          <div class="field span-2">
            <label for="prNotes">Notes for Doctor (Optional)</label>
            <input id="prNotes" type="text" placeholder="e.g., Done at Metropolis Diagnostics last week" />
          </div>
          <div class="field">
            <label for="prFile">File (PNG, JPG, WEBP, PDF · max 8 MB) *</label>
            <input id="prFile" type="file" accept="image/png,image/jpeg,image/webp,.pdf" required />
          </div>
          <div style="grid-column:1 / -1;display:flex;justify-content:flex-end;">
            <button type="submit" class="btn btn-primary" id="prUploadSubmitBtn">Upload Past Report</button>
          </div>
        </form>

        ${
          pastReports.length === 0
            ? `<div style="font-size:13px;color:var(--text-muted);padding:8px 0;">No past reports uploaded yet. Upload your previous reports above for your doctor to see.</div>`
            : `<div style="display:flex;flex-direction:column;gap:8px;">
                ${pastReports
                  .map(
                    (r) => `
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 12px;border:1px solid var(--border);border-radius:9px;background:var(--surface-alt);flex-wrap:wrap;">
                      <div>
                        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                          <strong>${escapeHtml(r.title)}</strong>
                          <span class="badge badge-blue">${escapeHtml(r.category)}</span>
                          ${r.reportDate ? `<span class="badge badge-slate">${escapeHtml(formatDate(r.reportDate))}</span>` : ''}
                        </div>
                        <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
                          ${escapeHtml(r.name)} · ${escapeHtml(formatBytes(r.size))}${r.notes ? ` · ${escapeHtml(r.notes)}` : ''}
                        </div>
                      </div>
                      <div style="display:flex;gap:6px;">
                        <button type="button" class="btn btn-secondary btn-sm" data-view-pat-report="${escapeHtml(r.id)}">View</button>
                        <button type="button" class="btn btn-danger btn-sm" data-del-pat-report="${escapeHtml(r.id)}">Delete</button>
                      </div>
                    </div>
                  `
                  )
                  .join('')}
              </div>`
        }
      </div>
    </div>

    ${
      visits.length > 0
        ? `
    <div class="card" style="margin-bottom:16px;">
      <div class="card-header">
        <div>
          <h2 class="card-title">Vitals History Trends</h2>
          <div style="font-size:12px;color:var(--text-muted);">BP, temperature, pulse &amp; SpO2 tracked chronologically across visits</div>
        </div>
        <span class="badge badge-teal">${visits.length} Visit${visits.length === 1 ? '' : 's'}</span>
      </div>
      <div class="card-body">
        ${renderVitalsChartsHtml(visits)}
      </div>
    </div>`
        : ''
    }

    ${
      visits.length === 0
        ? `<div class="card"><div class="card-body empty-state">No clinic consultation records found yet.</div></div>`
        : visits
            .map(
              (v) => `
      <div class="card" style="margin-bottom:16px;">
        <div class="card-header">
          <div>
            <h2 class="card-title">${escapeHtml(v.disease)}</h2>
            <div style="font-size:12px;color:var(--text-muted);">
              ${escapeHtml(formatDateTime(v.visitDate))} · ${escapeHtml(v.doctor.name)} (${escapeHtml(v.doctor.clinicName)})
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-secondary btn-sm" data-pat-chat="${escapeHtml(v.id)}">
              Follow-Up Q&amp;A (${(v.messages || []).length})
            </button>
            ${
              v.invoice
                ? `<button class="btn btn-secondary btn-sm" data-pat-receipt="${escapeHtml(v.id)}">Print Receipt</button>`
                : ''
            }
            ${
              v.uploadedRx
                ? `<button class="btn btn-secondary btn-sm" data-pat-upload="${escapeHtml(v.id)}">View Uploaded Rx</button>`
                : ''
            }
            <button class="btn btn-primary btn-sm" data-pat-print="${escapeHtml(v.id)}">Print / View Summary</button>
          </div>
        </div>
        <div class="card-body">
          ${v.symptoms ? `<div style="font-size:13.5px;margin-bottom:8px;"><strong>Symptoms:</strong> ${escapeHtml(v.symptoms)}</div>` : ''}
          ${
            v.vitals && (v.vitals.bp || v.vitals.temp || v.vitals.pulse || v.vitals.spo2)
              ? `<div style="font-size:13px;margin-bottom:10px;color:var(--text-muted);">
                  <strong>Vitals:</strong>
                  ${v.vitals.bp ? `BP ${escapeHtml(v.vitals.bp)} · ` : ''}
                  ${v.vitals.temp ? `Temp ${escapeHtml(v.vitals.temp)} · ` : ''}
                  ${v.vitals.pulse ? `Pulse ${escapeHtml(v.vitals.pulse)} · ` : ''}
                  ${v.vitals.spo2 ? `SpO2 ${escapeHtml(v.vitals.spo2)}` : ''}
                </div>`
              : ''
          }

          <div class="grid-2">
            <div>
              <div style="font-size:12px;font-weight:700;text-transform:uppercase;color:var(--text-muted);margin-bottom:6px;">Recommended Lab Tests</div>
              ${
                v.tests.length === 0
                  ? `<div style="font-size:13px;color:var(--text-muted);">None ordered</div>`
                  : v.tests
                      .map(
                        (t) => `
                        <div style="padding:7px 10px;border:1px solid var(--border);border-radius:8px;margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
                          <div>
                            <strong>${escapeHtml(t.name)}</strong>
                            ${t.instructions ? `<div style="font-size:12px;color:var(--text-muted);">${escapeHtml(t.instructions)}</div>` : ''}
                          </div>
                          <span class="badge ${t.status === 'Completed' ? 'badge-green' : 'badge-amber'}">${escapeHtml(t.status)}</span>
                        </div>
                      `
                      )
                      .join('')
              }
            </div>

            <div>
              <div style="font-size:12px;font-weight:700;text-transform:uppercase;color:var(--text-muted);margin-bottom:6px;">Medicines &amp; How to Take</div>
              ${
                v.medicines.length === 0
                  ? `<div style="font-size:13px;color:var(--text-muted);">None listed</div>`
                  : v.medicines
                      .map(
                        (m) => `
                        <div style="padding:7px 10px;border:1px solid var(--border);border-radius:8px;margin-bottom:6px;background:var(--surface-alt);">
                          <strong>${escapeHtml(m.name)}</strong> (${escapeHtml(m.dosage)})
                          <div style="font-size:12.5px;color:var(--primary-ink);font-weight:600;">
                            ${escapeHtml(m.frequency)} · ${escapeHtml(m.howToTake)} · ${escapeHtml(m.duration)}
                          </div>
                          ${m.notes ? `<div style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(m.notes)}</div>` : ''}
                        </div>
                      `
                      )
                      .join('')
              }
            </div>
          </div>

          ${v.notes ? `<div style="margin-top:10px;font-size:13px;"><strong>Doctor Advice:</strong> ${escapeHtml(v.notes)}</div>` : ''}
          ${
            v.nextAppointmentAt
              ? `<div style="margin-top:10px;font-size:13px;"><span class="badge badge-teal">Next Appointment: ${escapeHtml(formatDateTime(v.nextAppointmentAt))}</span> ${escapeHtml(v.nextAppointmentNotes || '')}</div>`
              : ''
          }
          ${
            v.invoice
              ? `<div style="margin-top:10px;padding:9px 12px;background:#fff;border:1px solid var(--border);border-radius:8px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;font-size:13px;">
                  <div>
                    <strong>Invoice ${escapeHtml(v.invoice.invoiceNumber)}:</strong>
                    ${escapeHtml(formatCurrency(v.invoice.totalAmount))}
                    <span class="badge ${v.invoice.paymentStatus === 'Paid' ? 'badge-green' : 'badge-amber'}" style="margin-left:6px;">
                      ${escapeHtml(v.invoice.paymentStatus)}
                    </span>
                    <span style="font-size:12px;color:var(--text-muted);margin-left:6px;">
                      (Consult: ${escapeHtml(formatCurrency(v.invoice.consultationFee))}${
                        v.invoice.testsTotal > 0 ? ` + Tests: ${escapeHtml(formatCurrency(v.invoice.testsTotal))}` : ''
                      })
                    </span>
                  </div>
                  <button type="button" class="btn btn-secondary btn-sm" data-pat-receipt="${escapeHtml(v.id)}">View / Print Receipt</button>
                </div>`
              : ''
          }
          ${
            (v.messages || []).length > 0
              ? (() => {
                  const lastMsg = v.messages[v.messages.length - 1];
                  return `<div style="margin-top:10px;padding:8px 10px;background:var(--surface-alt);border:1px solid var(--border);border-radius:8px;font-size:12.5px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                    <div>
                      <strong>Latest Q&amp;A (${escapeHtml(lastMsg.senderName)}):</strong> ${escapeHtml(lastMsg.message)}
                    </div>
                    <button type="button" class="btn btn-secondary btn-sm" data-pat-chat="${escapeHtml(v.id)}">Reply</button>
                  </div>`;
                })()
              : ''
          }
        </div>
      </div>
    `
            )
            .join('')
    }
  `;

  container.querySelector('#patientUploadReportForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fileInput = container.querySelector('#prFile');
    const file = fileInput?.files?.[0];
    if (!file) {
      showToast('Please select a file to upload.');
      return;
    }
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
    const mime = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : '');
    if (!allowed.includes(mime)) {
      showToast('Please upload a PNG, JPG, WEBP, or PDF file.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      showToast('Maximum file size is 8 MB.');
      return;
    }

    const submitBtn = container.querySelector('#prUploadSubmitBtn');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Uploading...';
    }

    const reader = new FileReader();
    reader.onload = async () => {
      try {
        await uploadPatientPastReport({
          title: container.querySelector('#prTitle').value.trim(),
          category: container.querySelector('#prCategory').value,
          reportDate: container.querySelector('#prDate').value,
          notes: container.querySelector('#prNotes').value.trim(),
          name: file.name,
          type: mime,
          dataUrl: reader.result,
        });
        showToast('Past report uploaded and shared with your linked doctors!');
      } catch (err) {
        showToast(err.message);
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Upload Past Report';
        }
      }
    };
    reader.readAsDataURL(file);
  });

  container.querySelectorAll('[data-view-pat-report]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const rep = pastReports.find((r) => r.id === btn.dataset.viewPatReport);
      if (rep) openAttachmentModal(rep);
    })
  );

  container.querySelectorAll('[data-del-pat-report]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      try {
        await deletePatientPastReport(btn.dataset.delPatReport);
        showToast('Past report removed');
      } catch (err) {
        showToast(err.message);
      }
    })
  );

  container.querySelectorAll('[data-pat-chat]').forEach((btn) =>
    btn.addEventListener('click', () => openVisitChatModal(btn.dataset.patChat, 'patient'))
  );
  container.querySelectorAll('[data-pat-upload]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const visit = visits.find((item) => item.id === btn.dataset.patUpload);
      if (visit && visit.uploadedRx) openAttachmentModal(visit.uploadedRx);
    })
  );
  container.querySelectorAll('[data-pat-print]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const visit = visits.find((item) => item.id === btn.dataset.patPrint);
      if (visit) openPatientRxModal(acc, visit);
    })
  );
  container.querySelectorAll('[data-pat-receipt]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const visit = visits.find((item) => item.id === btn.dataset.patReceipt);
      if (visit) openPatientReceiptModal(acc, visit);
    })
  );
}

function renderPatientAppointments(container, dash) {
  const appts = dash.upcomingAppointments || [];
  const requests = dash.appointments || [];
  const clinics = dash.availableClinics || [];
  const defaultClinicId =
    (dash.doctorsMet && dash.doctorsMet[0]?.clinicId) || (clinics[0] && clinics[0].id) || '';
  const tomorrowDefault = toLocalDateTimeInputValue(new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());

  container.innerHTML = `
    <div class="card" style="margin-bottom:18px;">
      <div class="card-header">
        <div>
          <h2 class="card-title">Book New Appointment</h2>
          <div style="font-size:12px;color:var(--text-muted);">Choose a clinic/doctor and your preferred date &amp; time. Your request goes straight to the clinic queue.</div>
        </div>
      </div>
      <div class="card-body">
        ${
          clinics.length === 0
            ? `<div class="empty-state">No clinics available to book yet.</div>`
            : `
              <form id="patientBookApptForm" class="form-grid-3">
                <div class="field">
                  <label for="pbClinic">Clinic &amp; Doctor *</label>
                  <select id="pbClinic" required>
                    ${clinics
                      .map(
                        (c) =>
                          `<option value="${escapeHtml(c.id)}" ${c.id === defaultClinicId ? 'selected' : ''}>${escapeHtml(
                            c.name
                          )} — ${escapeHtml(c.doctorName)} (${escapeHtml(c.specialization || c.type)})</option>`
                      )
                      .join('')}
                  </select>
                </div>
                <div class="field">
                  <label for="pbDate">Preferred Date &amp; Time *</label>
                  <input id="pbDate" type="datetime-local" required value="${escapeHtml(tomorrowDefault)}" />
                </div>
                <div class="field">
                  <label for="pbReason">Symptoms / Reason for Visit</label>
                  <input id="pbReason" type="text" placeholder="e.g., Fever follow-up, routine checkup" />
                </div>
                <div style="grid-column:1 / -1;display:flex;justify-content:flex-end;">
                  <button type="submit" class="btn btn-primary">Request Appointment</button>
                </div>
              </form>
            `
        }
      </div>
    </div>

    <div class="card" style="margin-bottom:18px;">
      <div class="card-header">
        <h2 class="card-title">My Appointment &amp; Reschedule Requests (${requests.length})</h2>
      </div>
      <div class="card-body">
        ${
          requests.length === 0
            ? `<div class="empty-state">No booking or reschedule requests yet. Use the form above to request an appointment.</div>`
            : requests
                .map((r) => {
                  const canCancel = r.status === 'Requested' || r.status === 'Confirmed';
                  return `
                    <div style="border:1px solid var(--border);border-radius:10px;padding:13px 15px;margin-bottom:10px;background:var(--surface-alt);display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
                      <div>
                        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                          <span class="badge ${appointmentStatusBadgeClass(r.status)}">${escapeHtml(r.status)}</span>
                          <span class="badge badge-slate">${escapeHtml(r.requestType)}</span>
                          ${
                            r.queueNumber
                              ? `<span class="badge badge-teal">Queue Token #${escapeHtml(r.queueNumber)}</span>`
                              : ''
                          }
                        </div>
                        <div style="font-size:16px;font-weight:700;margin-top:6px;">
                          ${escapeHtml(formatDateTime(r.requestedAt))}
                        </div>
                        <div style="font-size:13px;margin-top:2px;">
                          <strong>${escapeHtml(r.clinic?.name || 'Clinic')}</strong> · ${escapeHtml(
                            r.clinic?.doctorName || 'Doctor'
                          )}
                        </div>
                        ${r.reason ? `<div style="font-size:12.5px;color:var(--text-muted);margin-top:4px;"><strong>Reason:</strong> ${escapeHtml(r.reason)}</div>` : ''}
                        ${r.clinicNotes ? `<div style="font-size:12.5px;color:var(--primary-ink);margin-top:3px;"><strong>Clinic Note:</strong> ${escapeHtml(r.clinicNotes)}</div>` : ''}
                      </div>
                      <div style="display:flex;gap:6px;">
                        ${
                          canCancel
                            ? `<button class="btn btn-danger btn-sm" data-cancel-pat-appt="${escapeHtml(r.id)}">Cancel</button>`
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

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">Doctor-Scheduled Follow-Up Visits (${appts.length})</h2>
      </div>
      <div class="card-body">
        ${
          appts.length === 0
            ? `<div class="empty-state">No follow-up appointments scheduled by your doctor yet.</div>`
            : appts
                .map(
                  (a) => `
                  <div style="border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap;">
                    <div>
                      <span class="badge badge-teal">${escapeHtml(formatCountdown(a.appointmentAt))}</span>
                      <h3 style="margin:8px 0 4px;font-size:18px;">${escapeHtml(formatDateTime(a.appointmentAt))}</h3>
                      <div style="font-weight:600;">${escapeHtml(a.doctor.name)} · ${escapeHtml(a.doctor.specialization)}</div>
                      <div style="font-size:13px;color:var(--text-muted);margin-top:3px;">
                        ${escapeHtml(a.doctor.clinicName)} — ${escapeHtml(a.doctor.clinicAddress || '')} (${escapeHtml(a.doctor.clinicPhone || '')})
                      </div>
                      <div style="font-size:13px;margin-top:8px;">
                        <strong>Related Diagnosis:</strong> ${escapeHtml(a.disease)}
                        ${a.notes ? `<br/><strong>Instructions:</strong> ${escapeHtml(a.notes)}` : ''}
                      </div>
                    </div>
                    <button
                      class="btn btn-secondary btn-sm"
                      data-pat-reschedule="${escapeHtml(a.visitId)}"
                      data-clinic-id="${escapeHtml(a.clinicId)}"
                      data-current-at="${escapeHtml(a.appointmentAt)}"
                      data-disease="${escapeHtml(a.disease)}"
                    >
                      Request Reschedule
                    </button>
                  </div>
                `
                )
                .join('')
        }
      </div>
    </div>
  `;

  container.querySelector('#patientBookApptForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawDate = container.querySelector('#pbDate').value;
    if (!rawDate) {
      showToast('Please select a date and time.');
      return;
    }
    try {
      await requestPatientAppointment({
        clinicId: container.querySelector('#pbClinic').value,
        requestedAt: new Date(rawDate).toISOString(),
        reason: container.querySelector('#pbReason').value.trim(),
        requestType: 'Booking',
      });
      showToast('Appointment request sent to clinic!');
    } catch (err) {
      showToast(err.message);
    }
  });

  container.querySelectorAll('[data-cancel-pat-appt]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      try {
        await cancelPatientAppointment(btn.dataset.cancelPatAppt);
        showToast('Appointment request cancelled');
      } catch (err) {
        showToast(err.message);
      }
    })
  );

  container.querySelectorAll('[data-pat-reschedule]').forEach((btn) =>
    btn.addEventListener('click', () => {
      openPatientRescheduleModal({
        visitId: btn.dataset.patReschedule,
        clinicId: btn.dataset.clinicId,
        currentAt: btn.dataset.currentAt,
        disease: btn.dataset.disease,
      });
    })
  );
}

export function renderPatientPortal() {
  const acc = getPatientAccount();
  const dash = getPatientDashboard();
  if (!acc || !dash) return;

  document.getElementById('patientPortalName').textContent = acc.fullName;
  document.getElementById('patientPortalMeta').innerHTML = `
    <span>${escapeHtml(acc.email)}</span>
    <span class="badge badge-teal">${escapeHtml(acc.bloodGroup || 'Patient')}</span>
  `;

  document.querySelectorAll('[data-pview]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.pview === uiState.patientView);
  });

  const meta = PATIENT_VIEW_META[uiState.patientView] || PATIENT_VIEW_META.overview;
  document.getElementById('patientPageTitle').textContent = meta.title;
  document.getElementById('patientPageSubtitle').textContent = meta.subtitle;

  const container = document.getElementById('patientMainContent');
  if (uiState.patientView === 'overview') renderPatientOverview(container, acc, dash);
  else if (uiState.patientView === 'doctors') renderPatientDoctors(container, dash);
  else if (uiState.patientView === 'schedule') renderPatientSchedule(container, dash);
  else if (uiState.patientView === 'records') renderPatientRecords(container, acc, dash);
  else if (uiState.patientView === 'appointments') renderPatientAppointments(container, dash);
}
