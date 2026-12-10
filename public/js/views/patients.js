import { getClinicPatients, getPatientVisits } from '../store.js';
import { escapeHtml } from '../utils.js';
import { uiState, isClinicalUser, navigate } from '../state.js';
import { openPatientFormModal, openPatientHistoryModal } from '../components/modals.js';

export function renderPatients(container) {
  const patients = getClinicPatients();
  const q = uiState.globalQuery.trim().toLowerCase();

  const filtered = patients.filter((p) => {
    if (!q) return true;
    const pVisits = getPatientVisits(p.id);
    const hasDisease = pVisits.some((v) => v.disease.toLowerCase().includes(q));
    return p.fullName.toLowerCase().includes(q) || p.phone.toLowerCase().includes(q) || hasDisease;
  });

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h2 class="card-title">Registered Patients (${filtered.length})</h2>
        <button class="btn btn-primary btn-sm" id="addPatientViewBtn">+ Add New Patient</button>
      </div>
      <div class="table-wrap">
        ${
          filtered.length === 0
            ? `<div class="empty-state">No patients found. Click <strong>+ Add New Patient</strong> to register one.</div>`
            : `<table>
                <thead>
                  <tr>
                    <th>Patient Name</th>
                    <th>Demographics</th>
                    <th>Contact</th>
                    <th>Allergies &amp; Blood</th>
                    <th>Visits &amp; Last Disease</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${filtered
                    .map((p) => {
                      const pVisits = getPatientVisits(p.id);
                      const lastVisit = pVisits[0];
                      return `
                        <tr class="clickable">
                          <td><strong>${escapeHtml(p.fullName)}</strong></td>
                          <td>${escapeHtml(p.age)} yrs · ${escapeHtml(p.gender)}</td>
                          <td>
                            ${escapeHtml(p.phone)}
                            ${p.email ? `<div style="font-size:12px;color:var(--text-muted);">${escapeHtml(p.email)}</div>` : ''}
                            ${
                              p.patientAccountId
                                ? `<span class="badge badge-green" style="margin-top:4px;">Portal Linked</span>`
                                : `<span class="badge badge-slate" style="margin-top:4px;">Not Linked</span>`
                            }
                            ${
                              (p.pastReports || []).length > 0
                                ? `<span class="badge badge-blue" style="margin-top:4px;">${p.pastReports.length} Past Report${p.pastReports.length === 1 ? '' : 's'}</span>`
                                : ''
                            }
                          </td>
                          <td>
                            <span class="badge badge-slate">${escapeHtml(p.bloodGroup)}</span>
                            <span style="font-size:12px;color:var(--text-muted);display:block;margin-top:3px;">Allergy: ${escapeHtml(p.allergies)}</span>
                          </td>
                          <td>
                            <span class="badge badge-teal">${pVisits.length} Visit${pVisits.length === 1 ? '' : 's'}</span>
                            <div style="font-size:12px;color:var(--text-muted);margin-top:3px;">
                              ${lastVisit ? escapeHtml(lastVisit.disease) : 'No diagnosis yet'}
                            </div>
                          </td>
                          <td>
                            <div style="display:flex;gap:6px;flex-wrap:wrap;">
                              <button class="btn btn-secondary btn-sm" data-edit-patient="${escapeHtml(p.id)}">Edit</button>
                              <button class="btn btn-secondary btn-sm" data-open-patient="${escapeHtml(p.id)}">History</button>
                              ${
                                isClinicalUser()
                                  ? `<button class="btn btn-primary btn-sm" data-consult-patient="${escapeHtml(p.id)}">+ Consult</button>`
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
  `;

  container.querySelector('#addPatientViewBtn').addEventListener('click', () => openPatientFormModal());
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
