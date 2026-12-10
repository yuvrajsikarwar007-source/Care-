import { SAAS_PLANS } from './data.js';
import {
  subscribe,
  getState,
  getActiveClinic,
  getCurrentUser,
  getClinicPatients,
  getClinicAppointments,
  bootstrapSession,
  logout,
  patientLogout,
} from './store.js';
import { escapeHtml, showToast, hydrateIcons } from './utils.js';
import {
  uiState,
  VIEW_META,
  createEmptyDraft,
  isClinicalUser,
  registerRenderCallback,
  navigate,
} from './state.js';
import { refreshOpenVisitChat } from './components/modals.js';
import { renderAuthScreen } from './views/auth.js';
import { renderPatientPortal } from './views/patientPortal.js';
import { renderDashboard } from './views/dashboard.js';
import { renderQueue } from './views/queue.js';
import { renderConsultation } from './views/consultation.js';
import { renderPatients } from './views/patients.js';
import { renderVisits } from './views/visits.js';
import { renderSettings } from './views/settings.js';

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
    btn.classList.toggle('active', btn.dataset.view === uiState.currentView);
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
    uiState.currentView === 'consultation' && uiState.draft.editingVisitId
      ? {
          title: 'Edit Consultation & Prescription',
          subtitle: 'Update diagnosis, vitals, lab tests, medicines, or reschedule follow-up appointment',
        }
      : VIEW_META[uiState.currentView] || VIEW_META.dashboard;
  document.getElementById('pageTitle').textContent = meta.title;
  document.getElementById('pageSubtitle').textContent = meta.subtitle;
}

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
    uiState.pendingLiveRender = true;
    return;
  }
  uiState.pendingLiveRender = false;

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
    if (uiState.currentView === 'consultation' && !isClinicalUser()) {
      uiState.currentView = 'dashboard';
    }
    renderSidebar();

    const container = document.getElementById('mainContent');
    if (uiState.currentView === 'dashboard') renderDashboard(container);
    else if (uiState.currentView === 'queue') renderQueue(container);
    else if (uiState.currentView === 'consultation') renderConsultation(container);
    else if (uiState.currentView === 'patients') renderPatients(container);
    else if (uiState.currentView === 'visits') renderVisits(container);
    else if (uiState.currentView === 'settings') renderSettings(container);
    refreshOpenVisitChat();
    return;
  }

  appEl.classList.add('hidden');
  patEl.classList.add('hidden');
  authEl.classList.remove('hidden');
  renderAuthScreen();
}

function init() {
  registerRenderCallback(render);
  hydrateIcons();

  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await logout();
    uiState.draft = createEmptyDraft();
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
      uiState.patientView = btn.dataset.pview;
      document.getElementById('patientSidebar').classList.remove('open');
      renderPatientPortal();
    });
  });

  document.getElementById('globalSearchInput').addEventListener('input', (e) => {
    uiState.globalQuery = e.target.value;
    if (uiState.currentView === 'consultation' || uiState.currentView === 'settings') {
      uiState.currentView = 'visits';
    }
    render();
  });

  document.addEventListener('focusout', () => {
    if (uiState.pendingLiveRender) {
      setTimeout(() => {
        if (uiState.pendingLiveRender && !isEditingFormField()) {
          render();
        }
      }, 60);
    }
  });

  subscribe(() => render({ fromStore: true }));
  bootstrapSession();
}

init();
