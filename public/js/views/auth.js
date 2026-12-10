import { login, registerClinic, patientLogin, patientRegister } from '../store.js';
import { showToast } from '../utils.js';
import { uiState, createEmptyDraft } from '../state.js';

function renderDoctorAuthForm() {
  if (uiState.authTab === 'login') {
    return `
      <h2 style="margin:0 0 6px;font-size:20px;">Doctor / Clinic Sign In</h2>
      <p style="margin:0 0 18px;font-size:13px;color:var(--text-muted);">Access your hospital or clinic workspace.</p>
      <form id="loginForm" class="form-grid" style="grid-template-columns:1fr;">
        <div class="field">
          <label for="loginEmail">Work Email</label>
          <input id="loginEmail" type="email" required placeholder="aarav@citycare.demo" />
        </div>
        <div class="field">
          <label for="loginPassword">Password</label>
          <input id="loginPassword" type="password" required placeholder="••••••••" />
        </div>
        <button type="submit" class="btn btn-primary" style="margin-top:4px;">Sign In</button>
      </form>
    `;
  }
  return `
    <h2 style="margin:0 0 6px;font-size:20px;">Create Clinic Workspace</h2>
    <p style="margin:0 0 16px;font-size:13px;color:var(--text-muted);">Launch a dedicated workspace for your clinic or hospital.</p>
    <form id="registerForm" class="form-grid">
      <div class="field span-2">
        <label for="regClinicName">Hospital / Clinic Name *</label>
        <input id="regClinicName" type="text" required placeholder="e.g., Apex Care Clinic" />
      </div>
      <div class="field">
        <label for="regType">Facility Type</label>
        <select id="regType"><option>Clinic</option><option>Hospital</option></select>
      </div>
      <div class="field">
        <label for="regPlan">SaaS Plan</label>
        <select id="regPlan"><option>Starter</option><option>Pro</option><option>Enterprise</option></select>
      </div>
      <div class="field">
        <label for="regDoctorName">Doctor / Admin Name *</label>
        <input id="regDoctorName" type="text" required placeholder="Dr. Neha Kapoor, MD" />
      </div>
      <div class="field">
        <label for="regPhone">Clinic Phone</label>
        <input id="regPhone" type="tel" placeholder="+91 98..." />
      </div>
      <div class="field span-2">
        <label for="regEmail">Admin Email *</label>
        <input id="regEmail" type="email" required placeholder="doctor@apexclinic.com" />
      </div>
      <div class="field span-2">
        <label for="regPassword">Password (min 6 characters) *</label>
        <input id="regPassword" type="password" minlength="6" required placeholder="Create password" />
      </div>
      <div class="span-2">
        <button type="submit" class="btn btn-primary" style="width:100%;">Create Workspace &amp; Sign In</button>
      </div>
    </form>
  `;
}

function renderPatientAuthForm() {
  if (uiState.authTab === 'login') {
    return `
      <h2 style="margin:0 0 6px;font-size:20px;">Patient Sign In</h2>
      <p style="margin:0 0 18px;font-size:13px;color:var(--text-muted);">Sign in with your email and password to view your doctors, disease, tests, medicine schedule &amp; next appointment.</p>
      <form id="patientLoginForm" class="form-grid" style="grid-template-columns:1fr;">
        <div class="field">
          <label for="pLoginEmail">Email Address</label>
          <input id="pLoginEmail" type="email" required placeholder="rohan@patient.demo" />
        </div>
        <div class="field">
          <label for="pLoginPassword">Password</label>
          <input id="pLoginPassword" type="password" required placeholder="••••••••" />
        </div>
        <button type="submit" class="btn btn-primary" style="margin-top:4px;">Sign In to My Health Portal</button>
      </form>
    `;
  }
  return `
    <h2 style="margin:0 0 6px;font-size:20px;">Create Patient Account</h2>
    <p style="margin:0 0 14px;font-size:13px;color:var(--text-muted);">Use the phone number or email registered at your clinic to automatically load your prescriptions &amp; appointments.</p>
    <form id="patientRegisterForm" class="form-grid">
      <div class="field span-2">
        <label for="pRegName">Full Name *</label>
        <input id="pRegName" type="text" required placeholder="e.g., Rohan Kulkarni" />
      </div>
      <div class="field">
        <label for="pRegEmail">Email Address *</label>
        <input id="pRegEmail" type="email" required placeholder="you@example.com" />
      </div>
      <div class="field">
        <label for="pRegPhone">Phone Number *</label>
        <input id="pRegPhone" type="tel" required placeholder="+91 98..." />
      </div>
      <div class="field">
        <label for="pRegAge">Age</label>
        <input id="pRegAge" type="number" min="0" max="120" placeholder="32" />
      </div>
      <div class="field">
        <label for="pRegGender">Gender</label>
        <select id="pRegGender"><option>Male</option><option>Female</option><option>Other</option></select>
      </div>
      <div class="field span-2">
        <label for="pRegPassword">Password (min 6 characters) *</label>
        <input id="pRegPassword" type="password" minlength="6" required placeholder="Create password" />
      </div>
      <div class="span-2">
        <button type="submit" class="btn btn-primary" style="width:100%;">Create Patient Account &amp; Sign In</button>
      </div>
    </form>
  `;
}

function bindAuthEvents(screen) {
  screen.querySelectorAll('[data-auth-portal]').forEach((btn) =>
    btn.addEventListener('click', () => {
      uiState.authPortal = btn.dataset.authPortal;
      renderAuthScreen();
    })
  );

  screen.querySelectorAll('[data-auth-tab]').forEach((btn) =>
    btn.addEventListener('click', () => {
      uiState.authTab = btn.dataset.authTab;
      renderAuthScreen();
    })
  );

  screen.querySelectorAll('[data-demo-doctor]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      try {
        await login(btn.dataset.demoDoctor, 'demo1234');
        uiState.draft = createEmptyDraft();
        uiState.currentView = 'dashboard';
        showToast('Signed in to demo clinic workspace');
      } catch (err) {
        showToast(err.message);
      }
    })
  );

  screen.querySelectorAll('[data-demo-patient]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      try {
        await patientLogin(btn.dataset.demoPatient, 'demo1234');
        uiState.patientView = 'overview';
        showToast('Signed in to Patient Portal');
      } catch (err) {
        showToast(err.message);
      }
    })
  );

  screen.querySelector('#loginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await login(
        screen.querySelector('#loginEmail').value.trim(),
        screen.querySelector('#loginPassword').value
      );
      uiState.draft = createEmptyDraft();
      uiState.currentView = 'dashboard';
      showToast('Signed in successfully');
    } catch (err) {
      showToast(err.message);
    }
  });

  screen.querySelector('#registerForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await registerClinic({
        clinicName: screen.querySelector('#regClinicName').value.trim(),
        type: screen.querySelector('#regType').value,
        plan: screen.querySelector('#regPlan').value,
        doctorName: screen.querySelector('#regDoctorName').value.trim(),
        phone: screen.querySelector('#regPhone').value.trim(),
        email: screen.querySelector('#regEmail').value.trim(),
        password: screen.querySelector('#regPassword').value,
      });
      uiState.draft = createEmptyDraft();
      uiState.currentView = 'dashboard';
      showToast('Clinic workspace created!');
    } catch (err) {
      showToast(err.message);
    }
  });

  screen.querySelector('#patientLoginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await patientLogin(
        screen.querySelector('#pLoginEmail').value.trim(),
        screen.querySelector('#pLoginPassword').value
      );
      uiState.patientView = 'overview';
      showToast('Welcome to your Patient Health Portal');
    } catch (err) {
      showToast(err.message);
    }
  });

  screen.querySelector('#patientRegisterForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await patientRegister({
        fullName: screen.querySelector('#pRegName').value.trim(),
        email: screen.querySelector('#pRegEmail').value.trim(),
        phone: screen.querySelector('#pRegPhone').value.trim(),
        age: screen.querySelector('#pRegAge').value,
        gender: screen.querySelector('#pRegGender').value,
        password: screen.querySelector('#pRegPassword').value,
      });
      uiState.patientView = 'overview';
      showToast('Patient account created!');
    } catch (err) {
      showToast(err.message);
    }
  });
}

export function renderAuthScreen() {
  const screen = document.getElementById('authScreen');
  const isDoctor = uiState.authPortal === 'doctor';

  screen.innerHTML = `
    <div class="auth-shell">
      <div class="auth-hero">
        <div>
          <div style="display:flex;align-items:center;gap:12px;">
            <div class="brand-logo" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </div>
            <div>
              <div style="font-size:20px;font-weight:800;color:#fff;">CarePulse HMS</div>
              <div style="font-size:12px;color:#94a3b8;">Clinic SaaS &amp; Patient Health Portal</div>
            </div>
          </div>

          <ul class="auth-feature-list">
            <li>✓ <strong>For Hospitals &amp; Doctors:</strong> Write patient disease, upload Rx, order lab tests, medicine timing &amp; next appointment.</li>
            <li>✓ <strong>For Patients:</strong> Create your account with email &amp; password to view doctors met, diagnosis, recommended tests, daily medicine times &amp; next visit.</li>
            <li>✓ <strong>Automatic Record Linking:</strong> Patient accounts automatically link to clinic visits matching your phone number or email.</li>
          </ul>
        </div>

        <div class="auth-demo-box">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#94a3b8;margin-bottom:8px;">
            ${isDoctor ? 'Instant Demo Clinic Logins' : 'Instant Demo Patient Logins'}
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${
              isDoctor
                ? `
                  <button type="button" class="btn btn-secondary btn-sm" style="justify-content:space-between;" data-demo-doctor="aarav@citycare.demo">
                    <span><strong>CityCare Clinic</strong> · Dr. Aarav Mehta</span>
                    <span class="badge badge-teal">Pro</span>
                  </button>
                  <button type="button" class="btn btn-secondary btn-sm" style="justify-content:space-between;" data-demo-doctor="priya@sunrise.demo">
                    <span><strong>Sunrise Hospital</strong> · Dr. Priya Nair</span>
                    <span class="badge badge-blue">Enterprise</span>
                  </button>
                `
                : `
                  <button type="button" class="btn btn-secondary btn-sm" style="justify-content:space-between;" data-demo-patient="rohan@patient.demo">
                    <span><strong>Rohan Kulkarni</strong> · Viral Fever &amp; Rx</span>
                    <span class="badge badge-teal">Patient</span>
                  </button>
                  <button type="button" class="btn btn-secondary btn-sm" style="justify-content:space-between;" data-demo-patient="ananya@patient.demo">
                    <span><strong>Ananya Verma</strong> · Diabetes Follow-up</span>
                    <span class="badge badge-blue">Patient</span>
                  </button>
                `
            }
          </div>
        </div>
      </div>

      <div class="auth-panel">
        <div class="role-switcher" role="tablist" aria-label="Choose portal">
          <button type="button" class="role-pill ${isDoctor ? 'active' : ''}" data-auth-portal="doctor">
            Doctor / Clinic Portal
          </button>
          <button type="button" class="role-pill ${!isDoctor ? 'active' : ''}" data-auth-portal="patient">
            Patient Portal
          </button>
        </div>

        <div class="auth-tabs">
          <button type="button" class="btn btn-sm ${uiState.authTab === 'login' ? 'btn-primary' : 'btn-secondary'}" data-auth-tab="login">
            Sign In
          </button>
          <button type="button" class="btn btn-sm ${uiState.authTab === 'register' ? 'btn-primary' : 'btn-secondary'}" data-auth-tab="register">
            ${isDoctor ? 'Register New Clinic / Hospital' : 'Create Patient Account'}
          </button>
        </div>

        ${
          isDoctor
            ? renderDoctorAuthForm()
            : renderPatientAuthForm()
        }
      </div>
    </div>
  `;

  bindAuthEvents(screen);
}
