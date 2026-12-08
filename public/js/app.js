import {
  DISEASE_PRESETS,
  TEST_PRESETS,
  MEDICINE_PRESETS,
  FREQUENCY_OPTIONS,
  HOW_TO_TAKE_OPTIONS,
  SAAS_PLANS,
} from './data.js';
import {
  subscribe,
  getState,
  getActiveClinic,
  getCurrentUser,
  getClinicPatients,
  getClinicVisits,
  getClinicAppointments,
  getTeamMembers,
  getPatientAccount,
  getPatientDashboard,
  getPatientById,
  getPatientVisits,
  bootstrapSession,
  login,
  registerClinic,
  logout,
  patientLogin,
  patientRegister,
  patientLogout,
  refreshPatientDashboard,
  togglePatientMedicineAdherence,
  sendPatientVisitMessage,
  sendDoctorVisitMessage,
  requestPatientAppointment,
  cancelPatientAppointment,
  uploadPatientPastReport,
  deletePatientPastReport,
  fetchClinicPatientReports,
  createClinicAppointment,
  updateClinicAppointment,
  deleteClinicAppointment,
  updateActiveClinic,
  addTeamMember,
  createPatient,
  updatePatient,
  deletePatient,
  uploadPrescriptionFile,
  createVisit,
  updateVisit,
  updateVisitVitals,
  deleteVisit,
  toggleVisitTestStatus,
  saveVisitInvoice,
} from './store.js';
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
  analyzePatientAllergies,
  buildPatientWhatsappSummary,
  renderVitalsChartsHtml,
  hydrateIcons,
} from './utils.js';

let currentView = 'dashboard';
let patientView = 'overview';
let authPortal = 'doctor'; // 'doctor' | 'patient'
let authTab = 'login'; // 'login' | 'register'
let globalQuery = '';
let visitFilter = 'all';
let queueFilter = 'active';
let activeChatContext = null; // { visitId, role }
let pendingLiveRender = false;

function getUserRole() {
  return getCurrentUser()?.role || 'doctor';
}

function isAdminUser() {
  return getUserRole() === 'admin';
}

function isClinicalUser() {
  return ['admin', 'doctor'].includes(getUserRole());
}

let draft = createEmptyDraft();

function createEmptyDraft(patientId = '') {
  return {
    editingVisitId: null,
    patientId,
    showQuickPatient: false,
    quickPatient: {
      fullName: '',
      age: '',
      gender: 'Male',
      phone: '',
      email: '',
      bloodGroup: 'O+',
      allergies: '',
    },
    disease: '',
    symptoms: '',
    vitals: { bp: '', temp: '', pulse: '', spo2: '' },
    notes: '',
    nextAppointmentAt: '',
    nextAppointmentNotes: '',
    uploadedRx: null,
    uploadingRx: false,
    saving: false,
    tests: [],
    medicines: [
      {
        name: '',
        dosage: '1 Tablet',
        frequency: FREQUENCY_OPTIONS[0],
        howToTake: HOW_TO_TAKE_OPTIONS[0],
        duration: '5 days',
        notes: '',
      },
    ],
    invoice: {
      consultationFee: '',
      testCharges: [],
      otherCharges: '',
      discount: '',
      paymentStatus: 'Pending',
      paymentMethod: 'Cash',
      notes: '',
    },
  };
}

const VIEW_META = {
  dashboard: {
    title: 'Clinic Overview',
    subtitle: 'Active patients, recent diagnoses, pending lab tests & uploaded prescriptions',
  },
  queue: {
    title: "Today's Queue & Appointments",
    subtitle: 'Manage walk-in check-ins, daily queue tokens, booking requests & reschedule approvals',
  },
  consultation: {
    title: 'New Patient Consultation',
    subtitle: 'Record disease, upload prescription, order lab tests, medicine schedule & next appointment',
  },
  patients: {
    title: 'Patients Directory',
    subtitle: 'Search patient records and view complete disease, test & medicine history',
  },
  visits: {
    title: 'Visits & Prescriptions Log',
    subtitle: 'Browse consultations, toggle lab test statuses, print or share Rx summaries',
  },
  settings: {
    title: 'Clinic, Team & SaaS Plan',
    subtitle: 'Manage hospital/clinic letterhead, invite doctors/staff & switch subscription tier',
  },
};

const PATIENT_VIEW_META = {
  overview: {
    title: 'My Health Overview',
    subtitle: 'Your next appointment, doctors met, active disease, tests & today’s medicine schedule',
  },
  doctors: {
    title: 'Doctors I Met',
    subtitle: 'Complete details of the doctors and clinics/hospitals you consulted',
  },
  schedule: {
    title: 'Medicine Schedule (By Time & Date)',
    subtitle: 'Exact dates and daily times to take your prescribed medicines',
  },
  records: {
    title: 'Diseases, Lab Tests & Prescriptions',
    subtitle: 'Your diagnosis history, recommended tests, uploaded Rx & printable summaries',
  },
  appointments: {
    title: 'Appointments & Booking',
    subtitle: 'Book a clinic appointment, request a reschedule, and check your live queue status',
  },
};

/* ---------------- Auth Screen (Doctor & Patient) ---------------- */

function renderAuthScreen() {
  const screen = document.getElementById('authScreen');
  const isDoctor = authPortal === 'doctor';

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
          <button type="button" class="btn btn-sm ${authTab === 'login' ? 'btn-primary' : 'btn-secondary'}" data-auth-tab="login">
            Sign In
          </button>
          <button type="button" class="btn btn-sm ${authTab === 'register' ? 'btn-primary' : 'btn-secondary'}" data-auth-tab="register">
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

function renderDoctorAuthForm() {
  if (authTab === 'login') {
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
  if (authTab === 'login') {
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
      authPortal = btn.dataset.authPortal;
      renderAuthScreen();
    })
  );

  screen.querySelectorAll('[data-auth-tab]').forEach((btn) =>
    btn.addEventListener('click', () => {
      authTab = btn.dataset.authTab;
      renderAuthScreen();
    })
  );

  screen.querySelectorAll('[data-demo-doctor]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      try {
        await login(btn.dataset.demoDoctor, 'demo1234');
        draft = createEmptyDraft();
        currentView = 'dashboard';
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
        patientView = 'overview';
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
      draft = createEmptyDraft();
      currentView = 'dashboard';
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
      draft = createEmptyDraft();
      currentView = 'dashboard';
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
      patientView = 'overview';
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
      patientView = 'overview';
      showToast('Patient account created!');
    } catch (err) {
      showToast(err.message);
    }
  });
}

/* ---------------- Patient Portal UI ---------------- */

function renderPatientPortal() {
  const acc = getPatientAccount();
  const dash = getPatientDashboard();
  if (!acc || !dash) return;

  document.getElementById('patientPortalName').textContent = acc.fullName;
  document.getElementById('patientPortalMeta').innerHTML = `
    <span>${escapeHtml(acc.email)}</span>
    <span class="badge badge-teal">${escapeHtml(acc.bloodGroup || 'Patient')}</span>
  `;

  document.querySelectorAll('[data-pview]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.pview === patientView);
  });

  const meta = PATIENT_VIEW_META[patientView] || PATIENT_VIEW_META.overview;
  document.getElementById('patientPageTitle').textContent = meta.title;
  document.getElementById('patientPageSubtitle').textContent = meta.subtitle;

  const container = document.getElementById('patientMainContent');
  if (patientView === 'overview') renderPatientOverview(container, acc, dash);
  else if (patientView === 'doctors') renderPatientDoctors(container, dash);
  else if (patientView === 'schedule') renderPatientSchedule(container, dash);
  else if (patientView === 'records') renderPatientRecords(container, acc, dash);
  else if (patientView === 'appointments') renderPatientAppointments(container, dash);
}

function getNextAppointment(dash) {
  const upcoming = (dash.upcomingAppointments || []).filter(
    (a) => new Date(a.appointmentAt).getTime() >= Date.now() - 24 * 60 * 60 * 1000
  );
  return upcoming[0] || (dash.upcomingAppointments || [])[0] || null;
}

function renderPatientOverview(container, acc, dash) {
  const visits = dash.visits || [];
  const doctors = dash.doctorsMet || [];
  const nextAppt = getNextAppointment(dash);
  const latestVisit = visits[0] || null;

  const allTests = visits.flatMap((v) =>
    (v.tests || []).map((t) => ({ ...t, disease: v.disease, doctorName: v.doctor.name, visitDate: v.visitDate }))
  );
  const totalMeds = visits.reduce((sum, v) => sum + (v.medicines?.length || 0), 0);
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
    patientView = 'appointments';
    renderPatientPortal();
  });
  container.querySelector('#bookApptBannerBtn')?.addEventListener('click', () => {
    patientView = 'appointments';
    renderPatientPortal();
  });
  container.querySelector('#openFullScheduleBtn')?.addEventListener('click', () => {
    patientView = 'schedule';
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

function appointmentStatusBadgeClass(status) {
  if (status === 'Requested') return 'badge-amber';
  if (status === 'Confirmed') return 'badge-blue';
  if (status === 'Checked In' || status === 'In Consultation') return 'badge-teal';
  if (status === 'Completed') return 'badge-green';
  if (status === 'Cancelled') return 'badge-red';
  return 'badge-slate';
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

/* ---------------- Doctor Sidebar & Topbar ---------------- */

function renderSidebar() {
  const clinic = getActiveClinic();
  const user = getCurrentUser();
  if (!clinic || !user) return;

  const patients = getClinicPatients();
  const plan = SAAS_PLANS[clinic.plan] || SAAS_PLANS.Starter;

  document.getElementById('clinicWorkspaceName').textContent = clinic.name;
  document.getElementById('clinicMeta').innerHTML = `
    <span>${escapeHtml(user.name)} (${escapeHtml(user.role)})</span>
    <span class="badge badge-teal">${escapeHtml(clinic.plan)}</span>
  `;

  const pct = Math.min(100, Math.round((patients.length / plan.patientLimit) * 100));
  document.getElementById('sidebarPlanCard').innerHTML = `
    <div class="plan-card-title">
      <span>${escapeHtml(plan.name)}</span>
      <span>${escapeHtml(plan.price)}</span>
    </div>
    <div class="plan-bar"><div class="plan-bar-fill" style="width:${Math.max(4, pct)}%"></div></div>
    <div style="color:#94a3b8;font-size:11px;">
      ${patients.length} / ${plan.patientLimit} patients · SQLite DB Active
    </div>
  `;

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === currentView);
    if (btn.dataset.view === 'consultation') {
      btn.classList.toggle('hidden', !isClinicalUser());
    }
  });
  document.getElementById('quickConsultBtn')?.classList.toggle('hidden', !isClinicalUser());

  const activeQueueCount = getClinicAppointments().filter((a) =>
    ['Requested', 'Checked In', 'In Consultation'].includes(a.status)
  ).length;
  const badgeEl = document.getElementById('queueNavBadge');
  if (badgeEl) {
    badgeEl.textContent = String(activeQueueCount);
    badgeEl.classList.toggle('hidden', activeQueueCount === 0);
  }

  const meta =
    currentView === 'consultation' && draft.editingVisitId
      ? {
          title: 'Edit Consultation & Prescription',
          subtitle: 'Update diagnosis, vitals, lab tests, medicines, or reschedule follow-up appointment',
        }
      : VIEW_META[currentView] || VIEW_META.dashboard;
  document.getElementById('pageTitle').textContent = meta.title;
  document.getElementById('pageSubtitle').textContent = meta.subtitle;
}

function loadVisitIntoDraft(visit) {
  draft = {
    editingVisitId: visit.id,
    patientId: visit.patientId,
    showQuickPatient: false,
    quickPatient: createEmptyDraft().quickPatient,
    disease: visit.disease || '',
    symptoms: visit.symptoms || '',
    vitals: {
      bp: visit.vitals?.bp || '',
      temp: visit.vitals?.temp || '',
      pulse: visit.vitals?.pulse || '',
      spo2: visit.vitals?.spo2 || '',
    },
    notes: visit.notes || '',
    nextAppointmentAt: toLocalDateTimeInputValue(visit.nextAppointmentAt),
    nextAppointmentNotes: visit.nextAppointmentNotes || '',
    uploadedRx: visit.uploadedRx ? { ...visit.uploadedRx } : null,
    uploadingRx: false,
    saving: false,
    tests: (visit.tests || []).map((t) => ({
      name: t.name || '',
      instructions: t.instructions || '',
      status: t.status || 'Ordered',
    })),
    medicines:
      visit.medicines && visit.medicines.length > 0
        ? visit.medicines.map((m) => ({
            id: m.id,
            name: m.name || '',
            dosage: m.dosage || '1 Tablet',
            frequency: m.frequency || FREQUENCY_OPTIONS[0],
            howToTake: m.howToTake || HOW_TO_TAKE_OPTIONS[0],
            duration: m.duration || '5 days',
            notes: m.notes || '',
          }))
        : createEmptyDraft().medicines,
    invoice: visit.invoice
      ? {
          consultationFee: String(visit.invoice.consultationFee ?? ''),
          testCharges: (visit.invoice.testCharges || []).map((t) => ({
            testName: t.testName,
            amount: String(t.amount ?? ''),
          })),
          otherCharges: visit.invoice.otherCharges ? String(visit.invoice.otherCharges) : '',
          discount: visit.invoice.discount ? String(visit.invoice.discount) : '',
          paymentStatus: visit.invoice.paymentStatus || 'Pending',
          paymentMethod: visit.invoice.paymentMethod || 'Cash',
          notes: visit.invoice.notes || '',
        }
      : createEmptyDraft().invoice,
  };
}

function navigate(view, options = {}) {
  if (view === 'consultation' && !isClinicalUser()) {
    showToast('Only doctors or admins can write clinical consultations. Use Patients, Queue, Vitals or Billing.');
    currentView = 'dashboard';
    document.getElementById('sidebar').classList.remove('open');
    render();
    return;
  }
  currentView = view;
  if (options.editVisitId) {
    const visit = getClinicVisits().find((v) => v.id === options.editVisitId);
    if (visit) {
      loadVisitIntoDraft(visit);
    }
  } else if (options.patientId) {
    draft = createEmptyDraft(options.patientId);
  } else if (view === 'consultation' && !options.keepDraft && draft.editingVisitId) {
    draft = createEmptyDraft();
  }
  document.getElementById('sidebar').classList.remove('open');
  render();
}

/* ---------------- Doctor Dashboard View ---------------- */

function renderDashboard(container) {
  const clinic = getActiveClinic();
  const patients = getClinicPatients();
  const visits = getClinicVisits();
  const appointments = getClinicAppointments();
  const query = globalQuery.trim().toLowerCase();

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

/* ---------------- Today's Queue & Appointments View ---------------- */

function renderQueue(container) {
  const appointments = getClinicAppointments();
  const q = globalQuery.trim().toLowerCase();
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

    if (queueFilter === 'requests') return a.status === 'Requested';
    if (queueFilter === 'today') {
      return (
        a.status === 'Checked In' ||
        a.status === 'In Consultation' ||
        (String(a.requestedAt || '').slice(0, 10) === todayKey && a.status !== 'Cancelled')
      );
    }
    if (queueFilter === 'active') return a.status !== 'Completed' && a.status !== 'Cancelled';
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
          <button class="btn btn-sm ${queueFilter === 'active' ? 'btn-primary' : 'btn-secondary'}" data-qfilter="active">Active</button>
          <button class="btn btn-sm ${queueFilter === 'today' ? 'btn-primary' : 'btn-secondary'}" data-qfilter="today">Today's Queue</button>
          <button class="btn btn-sm ${queueFilter === 'requests' ? 'btn-primary' : 'btn-secondary'}" data-qfilter="requests">Requests</button>
          <button class="btn btn-sm ${queueFilter === 'all' ? 'btn-primary' : 'btn-secondary'}" data-qfilter="all">All History</button>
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
      queueFilter = btn.dataset.qfilter;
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

function openClinicAppointmentModal(mode = 'Walk-in') {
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

/* ---------------- New Consultation View ---------------- */

function renderConsultation(container) {
  const patients = getClinicPatients();
  if (!draft.patientId && !draft.showQuickPatient && patients.length > 0) {
    draft.patientId = patients[0].id;
  }
  const isEditing = Boolean(draft.editingVisitId);
  const editingPatient = isEditing ? getPatientById(draft.patientId) : null;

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
                    ${draft.showQuickPatient ? 'Select Existing Patient' : '+ Quick Add New Patient'}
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
                : draft.showQuickPatient
                ? `
                  <div class="form-grid-3">
                    <div class="field">
                      <label for="qpName">Patient Full Name *</label>
                      <input id="qpName" type="text" placeholder="e.g., Suresh Patel" value="${escapeHtml(draft.quickPatient.fullName)}" />
                    </div>
                    <div class="field">
                      <label for="qpAge">Age (Years) *</label>
                      <input id="qpAge" type="number" min="0" max="120" placeholder="e.g., 36" value="${escapeHtml(draft.quickPatient.age)}" />
                    </div>
                    <div class="field">
                      <label for="qpGender">Gender</label>
                      <select id="qpGender">
                        ${['Male', 'Female', 'Other']
                          .map((g) => `<option ${draft.quickPatient.gender === g ? 'selected' : ''}>${g}</option>`)
                          .join('')}
                      </select>
                    </div>
                    <div class="field">
                      <label for="qpPhone">Phone Number *</label>
                      <input id="qpPhone" type="tel" placeholder="+91 98..." value="${escapeHtml(draft.quickPatient.phone)}" />
                    </div>
                    <div class="field">
                      <label for="qpEmail">Patient Email (Optional)</label>
                      <input id="qpEmail" type="email" placeholder="patient@example.com" value="${escapeHtml(draft.quickPatient.email)}" />
                    </div>
                    <div class="field">
                      <label for="qpBlood">Blood Group</label>
                      <select id="qpBlood">
                        ${['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'Unknown']
                          .map((bg) => `<option ${draft.quickPatient.bloodGroup === bg ? 'selected' : ''}>${bg}</option>`)
                          .join('')}
                      </select>
                    </div>
                    <div class="field span-2">
                      <label for="qpAllergies">Allergies</label>
                      <input id="qpAllergies" type="text" placeholder="e.g., Penicillin or None" value="${escapeHtml(draft.quickPatient.allergies)}" />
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
                                  `<option value="${escapeHtml(p.id)}" ${p.id === draft.patientId ? 'selected' : ''}>${escapeHtml(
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
                <input id="diseaseInput" type="text" placeholder="e.g., Viral Fever, Type 2 Diabetes, Acute Gastritis" value="${escapeHtml(draft.disease)}" />
                <div class="chip-row" id="diseasePresetRow">
                  ${DISEASE_PRESETS.map(
                    (d) => `<button type="button" class="chip" data-disease-chip="${escapeHtml(d)}">${escapeHtml(d)}</button>`
                  ).join('')}
                </div>
              </div>
              <div class="field span-2">
                <label for="symptomsInput">Symptoms / Chief Complaints</label>
                <input id="symptomsInput" type="text" placeholder="e.g., Fever since 2 days, headache, dry cough" value="${escapeHtml(draft.symptoms)}" />
              </div>
            </div>

            <div class="form-grid-4" style="margin-top:12px;">
              <div class="field">
                <label for="vitalBp">BP (mmHg)</label>
                <input id="vitalBp" type="text" placeholder="120/80" value="${escapeHtml(draft.vitals.bp)}" />
              </div>
              <div class="field">
                <label for="vitalTemp">Temperature</label>
                <input id="vitalTemp" type="text" placeholder="98.6°F" value="${escapeHtml(draft.vitals.temp)}" />
              </div>
              <div class="field">
                <label for="vitalPulse">Pulse</label>
                <input id="vitalPulse" type="text" placeholder="78 bpm" value="${escapeHtml(draft.vitals.pulse)}" />
              </div>
              <div class="field">
                <label for="vitalSpo2">SpO2</label>
                <input id="vitalSpo2" type="text" placeholder="99%" value="${escapeHtml(draft.vitals.spo2)}" />
              </div>
            </div>

            <div class="field" style="margin-top:12px;">
              <label for="notesInput">Doctor Advice / Follow-up Notes</label>
              <textarea id="notesInput" rows="2" placeholder="e.g., Drink plenty of fluids, avoid spicy food, follow up in 5 days.">${escapeHtml(draft.notes)}</textarea>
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
                <input id="nextApptAt" type="datetime-local" value="${escapeHtml(draft.nextAppointmentAt)}" />
              </div>
              <div class="field">
                <label for="nextApptNotes">Appointment Purpose / Note</label>
                <input id="nextApptNotes" type="text" placeholder="e.g., Review blood test reports" value="${escapeHtml(draft.nextAppointmentNotes)}" />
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
          <button type="button" class="btn btn-primary" id="saveConsultBtn" ${draft.saving || draft.uploadingRx ? 'disabled' : ''}>
            ${draft.saving ? 'Saving...' : isEditing ? 'Update Consultation & View Rx' : 'Save Consultation & Generate Rx'}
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

function syncDraftTestCharges() {
  const existingMap = new Map(
    (draft.invoice.testCharges || []).map((t) => [String(t.testName || '').toLowerCase(), t.amount])
  );
  const validTestNames = draft.tests.map((t) => t.name.trim()).filter(Boolean);
  draft.invoice.testCharges = validTestNames.map((name) => ({
    testName: name,
    amount: existingMap.get(name.toLowerCase()) ?? '',
  }));
}

function computeDraftBillingSummary() {
  const inv = draft.invoice || {};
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
  const inv = draft.invoice;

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
      draft.invoice[key] = e.target.value;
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
      if (draft.invoice.testCharges[idx]) {
        draft.invoice.testCharges[idx].amount = e.target.value;
        updateConsultBillingTotalBadge();
        renderLivePreview();
      }
    });
  });
}

function renderConsultationPastReports() {
  const wrap = document.getElementById('consultPastReports');
  if (!wrap) return;
  if (draft.showQuickPatient || !draft.patientId) {
    wrap.innerHTML = '';
    return;
  }
  const patient = getPatientById(draft.patientId);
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
  const activeAllergies = draft.showQuickPatient
    ? draft.quickPatient.allergies
    : getPatientById(draft.patientId)?.allergies || '';
  return analyzePatientAllergies(activeAllergies, draft.medicines);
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

function bindConsultationEvents(container) {
  container.querySelector('#toggleQuickPatientBtn')?.addEventListener('click', () => {
    draft.showQuickPatient = !draft.showQuickPatient;
    renderConsultation(container);
  });

  container.querySelector('#cancelEditVisitBannerBtn')?.addEventListener('click', () => {
    draft = createEmptyDraft();
    navigate('visits');
  });

  container.querySelector('#editConsultPatientBtn')?.addEventListener('click', () => {
    if (draft.patientId) openPatientFormModal(draft.patientId);
  });

  const patSelect = container.querySelector('#consultPatientSelect');
  if (patSelect) {
    patSelect.addEventListener('change', (e) => {
      draft.patientId = e.target.value;
      renderAllergyAlerts();
      renderConsultationPastReports();
      renderLivePreview();
    });
  }

  if (draft.showQuickPatient) {
    const bindQp = (id, key) => {
      container.querySelector(id).addEventListener('input', (e) => {
        draft.quickPatient[key] = e.target.value;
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
    draft.disease = e.target.value;
    renderLivePreview();
  });

  container.querySelectorAll('[data-disease-chip]').forEach((btn) =>
    btn.addEventListener('click', () => {
      draft.disease = btn.dataset.diseaseChip;
      container.querySelector('#diseaseInput').value = draft.disease;
      renderLivePreview();
    })
  );

  container.querySelector('#symptomsInput').addEventListener('input', (e) => {
    draft.symptoms = e.target.value;
    renderLivePreview();
  });
  container.querySelector('#vitalBp').addEventListener('input', (e) => {
    draft.vitals.bp = e.target.value;
    renderLivePreview();
  });
  container.querySelector('#vitalTemp').addEventListener('input', (e) => {
    draft.vitals.temp = e.target.value;
    renderLivePreview();
  });
  container.querySelector('#vitalPulse').addEventListener('input', (e) => {
    draft.vitals.pulse = e.target.value;
    renderLivePreview();
  });
  container.querySelector('#vitalSpo2').addEventListener('input', (e) => {
    draft.vitals.spo2 = e.target.value;
    renderLivePreview();
  });
  container.querySelector('#notesInput').addEventListener('input', (e) => {
    draft.notes = e.target.value;
    renderLivePreview();
  });
  container.querySelector('#nextApptAt').addEventListener('input', (e) => {
    draft.nextAppointmentAt = e.target.value;
    renderLivePreview();
  });
  container.querySelector('#nextApptNotes').addEventListener('input', (e) => {
    draft.nextAppointmentNotes = e.target.value;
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
      draft.uploadingRx = true;
      renderUploadPreview();
      try {
        const uploaded = await uploadPrescriptionFile({
          name: file.name,
          type: mime,
          dataUrl: reader.result,
        });
        draft.uploadedRx = uploaded;
        showToast(`Uploaded to server: ${uploaded.name}`);
      } catch (err) {
        showToast(err.message);
      } finally {
        draft.uploadingRx = false;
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
      if (draft.tests.some((t) => t.name.toLowerCase() === preset.name.toLowerCase())) {
        showToast(`${preset.name} is already added`);
        return;
      }
      draft.tests.push({ name: preset.name, instructions: preset.instructions, status: 'Ordered' });
      renderTestsBuilder();
      renderConsultationBilling();
      renderLivePreview();
    })
  );

  container.querySelector('#addTestRowBtn').addEventListener('click', () => {
    draft.tests.push({ name: '', instructions: '', status: 'Ordered' });
    renderTestsBuilder();
    renderConsultationBilling();
    renderLivePreview();
  });

  container.querySelectorAll('[data-med-preset]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const preset = MEDICINE_PRESETS[Number(btn.dataset.medPreset)];
      if (!preset) return;
      if (draft.medicines.length === 1 && !draft.medicines[0].name.trim()) {
        draft.medicines[0] = { ...preset };
      } else {
        draft.medicines.push({ ...preset });
      }
      renderMedsBuilder();
      renderAllergyAlerts();
      renderLivePreview();
    })
  );

  container.querySelector('#addMedRowBtn').addEventListener('click', () => {
    draft.medicines.push({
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
    if (draft.editingVisitId) {
      draft = createEmptyDraft();
      navigate('visits');
      return;
    }
    draft = createEmptyDraft(draft.patientId);
    renderConsultation(container);
    showToast('Consultation form cleared');
  });

  container.querySelector('#saveConsultBtn').addEventListener('click', () => saveDraftConsultation(container));
}

function renderUploadPreview() {
  const wrap = document.getElementById('rxUploadPreview');
  if (!wrap) return;
  if (draft.uploadingRx) {
    wrap.innerHTML = `<div class="upload-preview"><strong>Uploading prescription to secure clinic storage...</strong></div>`;
    return;
  }
  if (!draft.uploadedRx) {
    wrap.innerHTML = '';
    return;
  }
  const rx = draft.uploadedRx;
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
    draft.uploadedRx = null;
    renderUploadPreview();
    renderLivePreview();
  });
  wrap.querySelector('#previewRxFileBtn')?.addEventListener('click', () => openAttachmentModal(rx));
}

function renderTestsBuilder() {
  const list = document.getElementById('testsBuilderList');
  if (!list) return;
  if (draft.tests.length === 0) {
    list.innerHTML = `<div style="font-size:13px;color:var(--text-muted);">No lab tests added yet. Click a quick-add chip above or "+ Add Custom Test".</div>`;
    return;
  }
  list.innerHTML = draft.tests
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
      draft.tests[idx][field] = e.target.value;
      if (field === 'name') {
        renderConsultationBilling();
      }
      renderLivePreview();
    });
  });

  list.querySelectorAll('[data-remove-test]').forEach((btn) => {
    btn.addEventListener('click', () => {
      draft.tests.splice(Number(btn.dataset.removeTest), 1);
      renderTestsBuilder();
      renderConsultationBilling();
      renderLivePreview();
    });
  });
}

function renderMedsBuilder() {
  const list = document.getElementById('medsBuilderList');
  if (!list) return;
  if (draft.medicines.length === 0) {
    list.innerHTML = `<div style="font-size:13px;color:var(--text-muted);">No medicines added yet. Click "+ Add Medicine" or a quick-add medicine above.</div>`;
    return;
  }

  const analysis = getConsultationAllergyAnalysis();

  list.innerHTML = draft.medicines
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
      draft.medicines[idx][field] = e.target.value;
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
      draft.medicines.splice(Number(btn.dataset.removeMed), 1);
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
  const patient = draft.showQuickPatient
    ? {
        fullName: draft.quickPatient.fullName || 'New Patient',
        age: draft.quickPatient.age || '—',
        gender: draft.quickPatient.gender || '—',
        phone: draft.quickPatient.phone || '—',
        allergies: draft.quickPatient.allergies || 'None known',
      }
    : getPatientById(draft.patientId) || { fullName: 'Select Patient', age: '—', gender: '—', phone: '—', allergies: 'None known' };

  const allergyAnalysis = analyzePatientAllergies(patient.allergies, draft.medicines);
  const validTests = draft.tests.filter((t) => t.name.trim());
  const validMeds = draft.medicines.filter((m) => m.name.trim());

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
      <div style="font-weight:600;">${escapeHtml(draft.disease) || '<span style="color:var(--text-muted);">Not entered yet</span>'}</div>
      ${draft.symptoms ? `<div style="font-size:12px;color:var(--text-muted);margin-top:2px;">${escapeHtml(draft.symptoms)}</div>` : ''}
    </div>

    ${
      draft.uploadedRx
        ? `<div style="margin-bottom:10px;"><span class="badge badge-blue">Uploaded Rx: ${escapeHtml(draft.uploadedRx.name)}</span></div>`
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
      draft.nextAppointmentAt
        ? `
          <div style="padding:8px 10px;background:#f0fdfa;border:1px solid var(--primary-soft);border-radius:8px;font-size:12.5px;margin-bottom:10px;">
            <strong>Next Appointment:</strong> ${escapeHtml(formatDateTime(draft.nextAppointmentAt))}
            ${draft.nextAppointmentNotes ? `<div style="color:var(--text-muted);">${escapeHtml(draft.nextAppointmentNotes)}</div>` : ''}
          </div>
        `
        : ''
    }
    ${(() => {
      const bill = computeDraftBillingSummary();
      if (bill.totalAmount <= 0 && !draft.editingVisitId) return '';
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
  if (draft.saving) return;

  try {
    let targetPatientId = draft.patientId;

    if (draft.showQuickPatient) {
      if (!draft.quickPatient.fullName.trim() || !draft.quickPatient.phone.trim()) {
        showToast('Please enter patient full name and phone number.');
        return;
      }
    }

    if (!draft.showQuickPatient && !targetPatientId) {
      showToast('Please select or add a patient first.');
      return;
    }

    if (!draft.disease.trim()) {
      showToast('Please enter the disease / diagnosis.');
      return;
    }

    draft.saving = true;
    renderConsultation(container);

    if (draft.showQuickPatient) {
      const createdPatient = await createPatient(draft.quickPatient);
      targetPatientId = createdPatient.id;
    }

    const cleanTests = draft.tests
      .filter((t) => t.name.trim())
      .map((t) => ({ name: t.name.trim(), instructions: t.instructions.trim(), status: t.status || 'Ordered' }));

    const cleanMeds = draft.medicines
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

    const nextApptIso = draft.nextAppointmentAt ? new Date(draft.nextAppointmentAt).toISOString() : '';
    const wasEditingId = draft.editingVisitId;
    const billSummary = computeDraftBillingSummary();
    const shouldSaveInvoice =
      billSummary.totalAmount > 0 ||
      billSummary.consultationFee > 0 ||
      billSummary.paymentStatus === 'Paid' ||
      Boolean(wasEditingId && getClinicVisits().find((v) => v.id === wasEditingId)?.invoice);

    const visitPayload = {
      disease: draft.disease,
      symptoms: draft.symptoms,
      vitals: draft.vitals,
      notes: draft.notes,
      nextAppointmentAt: nextApptIso,
      nextAppointmentNotes: draft.nextAppointmentNotes,
      uploadedRxId: draft.uploadedRx ? draft.uploadedRx.id : null,
      tests: cleanTests,
      medicines: cleanMeds,
      ...(shouldSaveInvoice ? { invoice: billSummary } : {}),
    };

    const visit = wasEditingId
      ? await updateVisit(wasEditingId, visitPayload)
      : await createVisit({ patientId: targetPatientId, ...visitPayload });

    draft = createEmptyDraft(targetPatientId);
    showToast(wasEditingId ? 'Consultation updated in database!' : 'Consultation saved to database!');
    if (wasEditingId) {
      currentView = 'visits';
      render();
    } else {
      renderConsultation(container);
    }
    openVisitRxModal(visit.id);
  } catch (err) {
    draft.saving = false;
    renderConsultation(container);
    showToast(err.message);
  }
}

/* ---------------- Patients Directory View ---------------- */

function renderPatients(container) {
  const patients = getClinicPatients();
  const q = globalQuery.trim().toLowerCase();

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

/* ---------------- Visits & Rx Log View ---------------- */

function renderVisits(container) {
  const visits = getClinicVisits();
  const q = globalQuery.trim().toLowerCase();

  const filtered = visits.filter((v) => {
    const p = getPatientById(v.patientId);
    const matchesSearch =
      !q ||
      v.disease.toLowerCase().includes(q) ||
      (p && p.fullName.toLowerCase().includes(q)) ||
      v.medicines.some((m) => m.name.toLowerCase().includes(q)) ||
      v.tests.some((t) => t.name.toLowerCase().includes(q));

    if (!matchesSearch) return false;
    if (visitFilter === 'rx') return Boolean(v.uploadedRx);
    if (visitFilter === 'pendingTests') return v.tests.some((t) => t.status !== 'Completed');
    return true;
  });

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h2 class="card-title">Consultations, Tests &amp; Prescriptions (${filtered.length})</h2>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-sm ${visitFilter === 'all' ? 'btn-primary' : 'btn-secondary'}" data-vfilter="all">All</button>
          <button class="btn btn-sm ${visitFilter === 'pendingTests' ? 'btn-primary' : 'btn-secondary'}" data-vfilter="pendingTests">Pending Lab Tests</button>
          <button class="btn btn-sm ${visitFilter === 'rx' ? 'btn-primary' : 'btn-secondary'}" data-vfilter="rx">With Uploaded Rx</button>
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
      visitFilter = btn.dataset.vfilter;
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

/* ---------------- Clinic, Team & SaaS Settings View ---------------- */

function renderSettings(container) {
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

  container.querySelector('#clinicSettingsForm').addEventListener('submit', async (e) => {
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

/* ---------------- Modals ---------------- */

function openModal(html) {
  const root = document.getElementById('modalRoot');
  root.innerHTML = html;
  root.classList.remove('hidden');
  root.onclick = (e) => {
    if (e.target === root) closeModal();
  };
  root.querySelectorAll('[data-close-modal]').forEach((btn) => btn.addEventListener('click', closeModal));
}

function closeModal() {
  activeChatContext = null;
  const root = document.getElementById('modalRoot');
  root.classList.add('hidden');
  root.innerHTML = '';
}

function openPatientFormModal(patientId = null) {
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
      if (draft.patientId === existing.id) {
        draft = createEmptyDraft();
      }
      closeModal();
      showToast(`Deleted patient ${existing.fullName}`);
    } catch (err) {
      showToast(err.message);
    }
  });
}

function openRescheduleVisitModal(visitId) {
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

async function confirmDeleteVisit(visitId) {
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

function openPatientHistoryModal(patientId) {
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

function refreshOpenVisitChat() {
  if (!activeChatContext) return;
  const listEl = document.getElementById('visitChatMessages');
  if (!listEl) {
    activeChatContext = null;
    return;
  }
  const visit = getVisitForChat(activeChatContext.visitId, activeChatContext.role);
  if (!visit) return;
  listEl.innerHTML = renderChatMessagesHtml(visit.messages || [], activeChatContext.role);
  listEl.scrollTop = listEl.scrollHeight;
}

function openVisitChatModal(visitId, role) {
  const visit = getVisitForChat(visitId, role);
  if (!visit) return;
  const patient = role === 'doctor' ? getPatientById(visit.patientId) : null;
  activeChatContext = { visitId, role };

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

function openVisitRxModal(visitId) {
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

function openVitalsEditorModal(visitId) {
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

function openVisitReceiptModal(visitId) {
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

function openInvoiceEditorModal(visitId) {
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

function renderPrintableReceiptModal(clinic, patient, visit, canEdit = false) {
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

function renderPrintableRxModal(clinic, patient, visit) {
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

function openAttachmentModal(rx) {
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

async function copyVisitSummary(visitId) {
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

/* ---------------- Root Render & Bootstrap ---------------- */

function updateLiveSyncIndicators() {
  const { liveSyncStatus } = getState();
  const labelMap = {
    live: '● Live Sync',
    reconnecting: '● Reconnecting...',
    connecting: '● Connecting...',
    idle: '● Offline',
  };
  const classMap = {
    live: 'live-pill live-on',
    reconnecting: 'live-pill live-reconnecting',
    connecting: 'live-pill live-connecting',
    idle: 'live-pill live-connecting',
  };
  const label = labelMap[liveSyncStatus] || labelMap.connecting;
  const cls = classMap[liveSyncStatus] || classMap.connecting;

  const patBadge = document.getElementById('patientLiveStatus');
  if (patBadge) {
    patBadge.textContent = label;
    patBadge.className = cls;
  }
  const docBadge = document.getElementById('clinicLiveStatus');
  if (docBadge) {
    docBadge.textContent = label;
    docBadge.className = cls;
  }
}

function isEditingFormField() {
  const active = document.activeElement;
  if (!active || !['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)) return false;
  return Boolean(
    active.closest('#mainContent, #patientMainContent, #modalRoot') &&
      active.id !== 'globalSearchInput'
  );
}

function render(options = {}) {
  const state = getState();
  const authEl = document.getElementById('authScreen');
  const appEl = document.getElementById('app');
  const patEl = document.getElementById('patientApp');

  updateLiveSyncIndicators();

  if (options.fromStore && isEditingFormField()) {
    refreshOpenVisitChat();
    pendingLiveRender = true;
    return;
  }
  pendingLiveRender = false;

  if (state.loading) {
    authEl.classList.remove('hidden');
    appEl.classList.add('hidden');
    patEl.classList.add('hidden');
    authEl.innerHTML = `<div style="font-weight:600;color:var(--text-muted);">Connecting to CarePulse...</div>`;
    return;
  }

  if (state.mode === 'patient' && state.patientAccount) {
    authEl.classList.add('hidden');
    appEl.classList.add('hidden');
    patEl.classList.remove('hidden');
    renderPatientPortal();
    refreshOpenVisitChat();
    return;
  }

  if (state.mode === 'doctor' && state.user && state.clinic) {
    authEl.classList.add('hidden');
    patEl.classList.add('hidden');
    appEl.classList.remove('hidden');
    if (currentView === 'consultation' && !isClinicalUser()) {
      currentView = 'dashboard';
    }
    renderSidebar();

    const container = document.getElementById('mainContent');
    if (currentView === 'dashboard') renderDashboard(container);
    else if (currentView === 'queue') renderQueue(container);
    else if (currentView === 'consultation') renderConsultation(container);
    else if (currentView === 'patients') renderPatients(container);
    else if (currentView === 'visits') renderVisits(container);
    else if (currentView === 'settings') renderSettings(container);
    refreshOpenVisitChat();
    return;
  }

  appEl.classList.add('hidden');
  patEl.classList.add('hidden');
  authEl.classList.remove('hidden');
  renderAuthScreen();
}

function init() {
  hydrateIcons();

  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await logout();
    draft = createEmptyDraft();
    showToast('Signed out');
  });

  document.getElementById('patientLogoutBtn').addEventListener('click', async () => {
    await patientLogout();
    showToast('Signed out from Patient Portal');
  });

  document.getElementById('quickConsultBtn').addEventListener('click', () => navigate('consultation'));
  document.getElementById('mobileMenuBtn').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('open');
  });
  document.getElementById('patientMobileMenuBtn').addEventListener('click', () => {
    document.getElementById('patientSidebar').classList.toggle('open');
  });

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.view));
  });

  document.querySelectorAll('[data-pview]').forEach((btn) => {
    btn.addEventListener('click', () => {
      patientView = btn.dataset.pview;
      document.getElementById('patientSidebar').classList.remove('open');
      renderPatientPortal();
    });
  });

  document.getElementById('globalSearchInput').addEventListener('input', (e) => {
    globalQuery = e.target.value;
    if (currentView === 'consultation' || currentView === 'settings') {
      currentView = 'visits';
    }
    render();
  });

  document.addEventListener('focusout', () => {
    if (pendingLiveRender) {
      setTimeout(() => {
        if (pendingLiveRender && !isEditingFormField()) {
          render();
        }
      }, 60);
    }
  });

  subscribe(() => render({ fromStore: true }));
  bootstrapSession();
}

init();
