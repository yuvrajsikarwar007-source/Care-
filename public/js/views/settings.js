import { SAAS_PLANS } from '../data.js';
import {
  getActiveClinic,
  getCurrentUser,
  getTeamMembers,
  updateActiveClinic,
  addTeamMember,
} from '../store.js';
import { escapeHtml, showToast } from '../utils.js';
import { isAdminUser } from '../state.js';

export function renderSettings(container) {
  const clinic = getActiveClinic();
  const user = getCurrentUser();
  const members = getTeamMembers();
  const canEditClinic = isAdminUser();
  const disAttr = canEditClinic ? '' : 'disabled';

  container.innerHTML = `
    <div class="grid-2">
      <div>
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Hospital / Clinic Letterhead Settings</h2>
            ${canEditClinic ? '<span class="badge badge-teal">Admin</span>' : '<span class="badge badge-slate">Admin Only</span>'}
          </div>
          <div class="card-body">
            ${
              canEditClinic
                ? ''
                : `<div style="font-size:12.5px;color:var(--text-muted);margin-bottom:10px;">Only clinic admins can update clinic profile settings or switch SaaS plans.</div>`
            }
            <form id="clinicSettingsForm" class="form-grid">
              <div class="field span-2">
                <label for="setClinicName">Hospital / Clinic Name</label>
                <input id="setClinicName" type="text" required ${disAttr} value="${escapeHtml(clinic.name)}" />
              </div>
              <div class="field">
                <label for="setClinicType">Facility Type</label>
                <select id="setClinicType" ${disAttr}>
                  <option ${clinic.type === 'Clinic' ? 'selected' : ''}>Clinic</option>
                  <option ${clinic.type === 'Hospital' ? 'selected' : ''}>Hospital</option>
                </select>
              </div>
              <div class="field">
                <label for="setDoctorName">Primary Doctor Name</label>
                <input id="setDoctorName" type="text" required ${disAttr} value="${escapeHtml(clinic.doctorName)}" />
              </div>
              <div class="field">
                <label for="setSpec">Specialization</label>
                <input id="setSpec" type="text" ${disAttr} value="${escapeHtml(clinic.specialization)}" />
              </div>
              <div class="field">
                <label for="setReg">Medical Reg. Number</label>
                <input id="setReg" type="text" ${disAttr} value="${escapeHtml(clinic.regNo)}" />
              </div>
              <div class="field">
                <label for="setPhone">Clinic Phone</label>
                <input id="setPhone" type="text" ${disAttr} value="${escapeHtml(clinic.phone)}" />
              </div>
              <div class="field">
                <label for="setAddress">Clinic Address</label>
                <input id="setAddress" type="text" ${disAttr} value="${escapeHtml(clinic.address)}" />
              </div>
              ${
                canEditClinic
                  ? `<div class="span-2" style="display:flex;justify-content:flex-end;margin-top:6px;">
                      <button type="submit" class="btn btn-primary">Save Clinic Profile</button>
                    </div>`
                  : ''
              }
            </form>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Clinic Team (${members.length})</h2>
          </div>
          <div class="card-body">
            <div style="margin-bottom:14px;">
              ${members
                .map(
                  (m) => `
                  <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);">
                    <div>
                      <strong>${escapeHtml(m.name)}</strong>
                      <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(m.email)}${m.specialization ? ` · ${escapeHtml(m.specialization)}` : ''}</div>
                    </div>
                    <span class="badge badge-slate">${escapeHtml(m.role)}</span>
                  </div>
                `
                )
                .join('')}
            </div>

            ${
              user.role === 'admin'
                ? `
                  <form id="addMemberForm" class="form-grid">
                    <div class="field">
                      <label for="tmName">Doctor / Staff Name *</label>
                      <input id="tmName" type="text" required placeholder="Dr. Sanjay Rao" />
                    </div>
                    <div class="field">
                      <label for="tmRole">Role</label>
                      <select id="tmRole"><option value="doctor">Doctor</option><option value="staff">Staff / Reception</option><option value="admin">Admin</option></select>
                    </div>
                    <div class="field">
                      <label for="tmSpec">Specialization</label>
                      <input id="tmSpec" type="text" placeholder="e.g., Pediatrics" />
                    </div>
                    <div class="field">
                      <label for="tmEmail">Email *</label>
                      <input id="tmEmail" type="email" required placeholder="sanjay@clinic.com" />
                    </div>
                    <div class="field span-2">
                      <label for="tmPass">Password (min 6 chars) *</label>
                      <input id="tmPass" type="password" minlength="6" required placeholder="Password" />
                    </div>
                    <div class="span-2" style="display:flex;justify-content:flex-end;">
                      <button type="submit" class="btn btn-secondary btn-sm">+ Add Team Member</button>
                    </div>
                  </form>
                `
                : `<div style="font-size:12.5px;color:var(--text-muted);">Only clinic admins can add doctors or staff accounts.</div>`
            }
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">SaaS Subscription Plan</h2>
          <span class="badge badge-teal">Active: ${escapeHtml(clinic.plan)}</span>
        </div>
        <div class="card-body" style="display:flex;flex-direction:column;gap:12px;">
          ${Object.entries(SAAS_PLANS)
            .map(([key, plan]) => {
              const isCurrent = clinic.plan === key;
              return `
                <div style="border:2px solid ${isCurrent ? 'var(--primary)' : 'var(--border)'};border-radius:10px;padding:13px;background:${isCurrent ? '#f0fdfa' : '#fff'};">
                  <div style="display:flex;justify-content:space-between;align-items:center;">
                    <div>
                      <strong>${escapeHtml(plan.name)}</strong>
                      <span style="margin-left:8px;color:var(--primary-ink);font-weight:700;">${escapeHtml(plan.price)}</span>
                    </div>
                    ${
                      isCurrent
                        ? `<span class="badge badge-green">Current Plan</span>`
                        : canEditClinic
                        ? `<button class="btn btn-secondary btn-sm" data-select-plan="${escapeHtml(key)}">Switch to ${escapeHtml(key)}</button>`
                        : `<span class="badge badge-slate">Admin Only</span>`
                    }
                  </div>
                  <div style="font-size:12.5px;color:var(--text-muted);margin-top:6px;">
                    ${plan.features.map((f) => `✓ ${escapeHtml(f)}`).join(' · ')}
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    </div>
  `;

  container.querySelector('#clinicSettingsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await updateActiveClinic({
        name: container.querySelector('#setClinicName').value.trim(),
        type: container.querySelector('#setClinicType').value,
        doctorName: container.querySelector('#setDoctorName').value.trim(),
        specialization: container.querySelector('#setSpec').value.trim(),
        regNo: container.querySelector('#setReg').value.trim(),
        phone: container.querySelector('#setPhone').value.trim(),
        address: container.querySelector('#setAddress').value.trim(),
      });
      showToast('Clinic profile saved to database');
    } catch (err) {
      showToast(err.message);
    }
  });

  container.querySelector('#addMemberForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const m = await addTeamMember({
        name: container.querySelector('#tmName').value.trim(),
        role: container.querySelector('#tmRole').value,
        specialization: container.querySelector('#tmSpec').value.trim(),
        email: container.querySelector('#tmEmail').value.trim(),
        password: container.querySelector('#tmPass').value,
      });
      showToast(`Added ${m.name} to clinic team`);
    } catch (err) {
      showToast(err.message);
    }
  });

  container.querySelectorAll('[data-select-plan]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      try {
        await updateActiveClinic({ plan: btn.dataset.selectPlan });
        showToast(`Switched workspace to ${btn.dataset.selectPlan} plan`);
      } catch (err) {
        showToast(err.message);
      }
    })
  );
}
