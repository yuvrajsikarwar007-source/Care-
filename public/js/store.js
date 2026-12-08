let state = {
  loading: true,
  mode: null, // 'doctor' | 'patient' | null
  liveSyncStatus: 'idle', // 'idle' | 'connecting' | 'live' | 'reconnecting'
  user: null,
  clinic: null,
  patients: [],
  visits: [],
  appointments: [],
  teamMembers: [],
  patientAccount: null,
  patientDashboard: null,
};

let activeEventSource = null;
let activeEventMode = null;
let syncDebounceTimer = null;
let fallbackPollTimer = null;
let syncInFlight = false;
let visibilityBound = false;

const listeners = new Set();

function notify() {
  listeners.forEach((fn) => fn(state));
}

async function apiRequest(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getState() {
  return state;
}

export function getActiveClinic() {
  return state.clinic;
}

export function getCurrentUser() {
  return state.user;
}

export function getClinicPatients() {
  return state.patients;
}

export function getClinicVisits() {
  return state.visits;
}

export function getClinicAppointments() {
  return state.appointments;
}

export function getTeamMembers() {
  return state.teamMembers;
}

export function getPatientAccount() {
  return state.patientAccount;
}

export function getPatientDashboard() {
  return state.patientDashboard;
}

export function getPatientById(patientId) {
  return state.patients.find((p) => p.id === patientId) || null;
}

export function getPatientVisits(patientId) {
  return state.visits.filter((v) => v.patientId === patientId);
}

function setLiveSyncStatus(nextStatus) {
  if (state.liveSyncStatus === nextStatus) return;
  state = { ...state, liveSyncStatus: nextStatus };
  notify();
}

function scheduleWorkspaceSync() {
  if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(() => {
    syncDebounceTimer = null;
    syncActiveWorkspace();
  }, 150);
}

async function syncActiveWorkspace() {
  if (syncInFlight || !state.mode) return;
  syncInFlight = true;
  try {
    if (state.mode === 'patient') {
      const dash = await apiRequest('/api/patient/dashboard');
      const prevJson = JSON.stringify(state.patientDashboard);
      const nextJson = JSON.stringify(dash);
      if (prevJson !== nextJson) {
        state = {
          ...state,
          patientAccount: dash.patientAccount,
          patientDashboard: dash,
        };
        notify();
      }
    } else if (state.mode === 'doctor') {
      const [patientsRes, visitsRes, teamRes, apptsRes] = await Promise.all([
        apiRequest('/api/patients'),
        apiRequest('/api/visits'),
        apiRequest('/api/clinic/team'),
        apiRequest('/api/appointments'),
      ]);
      const nextPatients = patientsRes.patients || [];
      const nextVisits = visitsRes.visits || [];
      const nextAppts = apptsRes.appointments || [];
      const nextTeam = teamRes.members || [];
      const changed =
        JSON.stringify(state.patients) !== JSON.stringify(nextPatients) ||
        JSON.stringify(state.visits) !== JSON.stringify(nextVisits) ||
        JSON.stringify(state.appointments) !== JSON.stringify(nextAppts) ||
        JSON.stringify(state.teamMembers) !== JSON.stringify(nextTeam);
      if (changed) {
        state = {
          ...state,
          patients: nextPatients,
          visits: nextVisits,
          appointments: nextAppts,
          teamMembers: nextTeam,
        };
        notify();
      }
    }
  } catch {
    // Ignore transient background sync errors
  } finally {
    syncInFlight = false;
  }
}

export function stopLiveSync() {
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
  if (fallbackPollTimer) {
    clearInterval(fallbackPollTimer);
    fallbackPollTimer = null;
  }
  if (activeEventSource) {
    activeEventSource.close();
    activeEventSource = null;
  }
  activeEventMode = null;
  if (state.liveSyncStatus !== 'idle') {
    state = { ...state, liveSyncStatus: 'idle' };
  }
}

function startLiveSync(mode) {
  if (typeof EventSource === 'undefined') return;
  if (activeEventMode === mode && activeEventSource) return;
  stopLiveSync();
  activeEventMode = mode;
  setLiveSyncStatus('connecting');

  const url = mode === 'patient' ? '/api/patient/events' : '/api/events';
  const es = new EventSource(url, { withCredentials: true });
  activeEventSource = es;

  es.addEventListener('connected', () => {
    setLiveSyncStatus('live');
  });
  es.onopen = () => {
    setLiveSyncStatus('live');
  };
  es.addEventListener('sync', () => {
    scheduleWorkspaceSync();
  });
  es.onerror = () => {
    if (activeEventSource === es) {
      setLiveSyncStatus('reconnecting');
    }
  };

  fallbackPollTimer = setInterval(() => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      state.liveSyncStatus !== 'live'
    ) {
      syncActiveWorkspace();
    }
  }, 15000);

  if (!visibilityBound && typeof document !== 'undefined') {
    visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.mode) {
        scheduleWorkspaceSync();
      }
    });
  }
}

async function loadDoctorWorkspaceData() {
  const [patientsRes, visitsRes, teamRes, apptsRes] = await Promise.all([
    apiRequest('/api/patients'),
    apiRequest('/api/visits'),
    apiRequest('/api/clinic/team'),
    apiRequest('/api/appointments'),
  ]);

  state = {
    ...state,
    loading: false,
    mode: 'doctor',
    patients: patientsRes.patients || [],
    visits: visitsRes.visits || [],
    appointments: apptsRes.appointments || [],
    teamMembers: teamRes.members || [],
    patientAccount: null,
    patientDashboard: null,
  };
  notify();
  startLiveSync('doctor');
}

async function loadPatientDashboardData() {
  const dash = await apiRequest('/api/patient/dashboard');
  state = {
    ...state,
    loading: false,
    mode: 'patient',
    user: null,
    clinic: null,
    patients: [],
    visits: [],
    appointments: [],
    teamMembers: [],
    patientAccount: dash.patientAccount,
    patientDashboard: dash,
  };
  notify();
  startLiveSync('patient');
}

export async function bootstrapSession() {
  state = { ...state, loading: true };
  notify();

  try {
    const me = await apiRequest('/api/auth/me');
    state = { ...state, user: me.user, clinic: me.clinic };
    await loadDoctorWorkspaceData();
    return;
  } catch {
    // Try patient session next
  }

  try {
    const patMe = await apiRequest('/api/patient/me');
    state = { ...state, patientAccount: patMe.patientAccount };
    await loadPatientDashboardData();
    return;
  } catch {
    state = {
      loading: false,
      mode: null,
      user: null,
      clinic: null,
      patients: [],
      visits: [],
      appointments: [],
      teamMembers: [],
      patientAccount: null,
      patientDashboard: null,
    };
    notify();
  }
}

export async function login(email, password) {
  const data = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  state = { ...state, user: data.user, clinic: data.clinic };
  await loadDoctorWorkspaceData();
  return data;
}

export async function registerClinic(payload) {
  const data = await apiRequest('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  state = { ...state, user: data.user, clinic: data.clinic };
  await loadDoctorWorkspaceData();
  return data;
}

export async function logout() {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } finally {
    stopLiveSync();
    state = {
      loading: false,
      mode: null,
      liveSyncStatus: 'idle',
      user: null,
      clinic: null,
      patients: [],
      visits: [],
      appointments: [],
      teamMembers: [],
      patientAccount: null,
      patientDashboard: null,
    };
    notify();
  }
}

export async function patientLogin(email, password) {
  const data = await apiRequest('/api/patient/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  state = { ...state, patientAccount: data.patientAccount };
  await loadPatientDashboardData();
  return data;
}

export async function patientRegister(payload) {
  const data = await apiRequest('/api/patient/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  state = { ...state, patientAccount: data.patientAccount };
  await loadPatientDashboardData();
  return data;
}

export async function patientLogout() {
  try {
    await apiRequest('/api/patient/auth/logout', { method: 'POST' });
  } finally {
    stopLiveSync();
    state = {
      loading: false,
      mode: null,
      liveSyncStatus: 'idle',
      user: null,
      clinic: null,
      patients: [],
      visits: [],
      appointments: [],
      teamMembers: [],
      patientAccount: null,
      patientDashboard: null,
    };
    notify();
  }
}

export async function refreshPatientDashboard() {
  if (state.mode === 'patient') {
    await loadPatientDashboardData();
  }
}

export async function sendPatientVisitMessage(visitId, message) {
  const data = await apiRequest(
    `/api/patient/visits/${encodeURIComponent(visitId)}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({ message }),
    }
  );
  if (state.patientDashboard) {
    state = {
      ...state,
      patientDashboard: {
        ...state.patientDashboard,
        visits: (state.patientDashboard.visits || []).map((v) =>
          v.id === visitId ? { ...v, messages: data.messages || [] } : v
        ),
      },
    };
    notify();
  }
  return data;
}

export async function sendDoctorVisitMessage(visitId, message) {
  const data = await apiRequest(`/api/visits/${encodeURIComponent(visitId)}/messages`, {
    method: 'POST',
    body: JSON.stringify({ message }),
  });
  state = {
    ...state,
    visits: state.visits.map((v) =>
      v.id === visitId ? { ...v, messages: data.messages || [] } : v
    ),
  };
  notify();
  return data;
}

export async function togglePatientMedicineAdherence(visitId, payload) {
  const updated = await apiRequest(
    `/api/patient/visits/${encodeURIComponent(visitId)}/adherence`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );

  if (state.patientDashboard) {
    state = {
      ...state,
      patientDashboard: {
        ...state.patientDashboard,
        visits: (state.patientDashboard.visits || []).map((v) =>
          v.id === visitId ? { ...v, adherence: updated.adherence || [] } : v
        ),
      },
    };
    notify();
  }
  return updated;
}

export async function requestPatientAppointment(payload) {
  const data = await apiRequest('/api/patient/appointments', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  await loadPatientDashboardData();
  return data.appointment;
}

export async function cancelPatientAppointment(appointmentId) {
  const data = await apiRequest(
    `/api/patient/appointments/${encodeURIComponent(appointmentId)}/cancel`,
    { method: 'POST' }
  );
  if (state.patientDashboard) {
    state = {
      ...state,
      patientDashboard: {
        ...state.patientDashboard,
        appointments: (state.patientDashboard.appointments || []).map((a) =>
          a.id === appointmentId ? data.appointment : a
        ),
      },
    };
    notify();
  }
  return data.appointment;
}

export async function uploadPatientPastReport(payload) {
  const data = await apiRequest('/api/patient/reports', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (state.patientDashboard) {
    state = {
      ...state,
      patientDashboard: {
        ...state.patientDashboard,
        pastReports: [data.report, ...(state.patientDashboard.pastReports || [])],
      },
    };
    notify();
  }
  return data.report;
}

export async function deletePatientPastReport(reportId) {
  await apiRequest(`/api/patient/reports/${encodeURIComponent(reportId)}`, {
    method: 'DELETE',
  });
  if (state.patientDashboard) {
    state = {
      ...state,
      patientDashboard: {
        ...state.patientDashboard,
        pastReports: (state.patientDashboard.pastReports || []).filter((r) => r.id !== reportId),
      },
    };
    notify();
  }
}

export async function fetchClinicPatientReports(patientId) {
  const data = await apiRequest(`/api/patients/${encodeURIComponent(patientId)}/reports`);
  const reports = data.reports || [];
  state = {
    ...state,
    patients: state.patients.map((p) => (p.id === patientId ? { ...p, pastReports: reports } : p)),
  };
  notify();
  return reports;
}

export async function createClinicAppointment(payload) {
  const data = await apiRequest('/api/appointments', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  state = {
    ...state,
    appointments: [data.appointment, ...state.appointments],
  };
  notify();
  return data.appointment;
}

export async function updateClinicAppointment(appointmentId, payload) {
  const data = await apiRequest(`/api/appointments/${encodeURIComponent(appointmentId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  await loadDoctorWorkspaceData();
  return data.appointment;
}

export async function deleteClinicAppointment(appointmentId) {
  await apiRequest(`/api/appointments/${encodeURIComponent(appointmentId)}`, {
    method: 'DELETE',
  });
  state = {
    ...state,
    appointments: state.appointments.filter((a) => a.id !== appointmentId),
  };
  notify();
}

export async function updateActiveClinic(updates) {
  const data = await apiRequest('/api/clinic', {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
  state = { ...state, clinic: data.clinic };
  notify();
  return data.clinic;
}

export async function addTeamMember(payload) {
  const data = await apiRequest('/api/clinic/team', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  state = {
    ...state,
    teamMembers: [...state.teamMembers, data.member],
  };
  notify();
  return data.member;
}

export async function createPatient(payload) {
  const data = await apiRequest('/api/patients', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  state = {
    ...state,
    patients: [data.patient, ...state.patients],
  };
  notify();
  return data.patient;
}

export async function updatePatient(patientId, payload) {
  const data = await apiRequest(`/api/patients/${encodeURIComponent(patientId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  state = {
    ...state,
    patients: state.patients.map((p) => (p.id === patientId ? data.patient : p)),
  };
  notify();
  return data.patient;
}

export async function deletePatient(patientId) {
  await apiRequest(`/api/patients/${encodeURIComponent(patientId)}`, {
    method: 'DELETE',
  });
  state = {
    ...state,
    patients: state.patients.filter((p) => p.id !== patientId),
    visits: state.visits.filter((v) => v.patientId !== patientId),
  };
  notify();
}

export async function uploadPrescriptionFile(filePayload) {
  const data = await apiRequest('/api/uploads', {
    method: 'POST',
    body: JSON.stringify(filePayload),
  });
  return data.file;
}

export async function createVisit(payload) {
  const data = await apiRequest('/api/visits', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  state = {
    ...state,
    visits: [data.visit, ...state.visits],
  };
  notify();
  return data.visit;
}

export async function updateVisit(visitId, payload) {
  const data = await apiRequest(`/api/visits/${encodeURIComponent(visitId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  state = {
    ...state,
    visits: state.visits.map((v) => (v.id === visitId ? data.visit : v)),
  };
  notify();
  return data.visit;
}

export async function updateVisitVitals(visitId, vitals) {
  const data = await apiRequest(`/api/visits/${encodeURIComponent(visitId)}/vitals`, {
    method: 'PATCH',
    body: JSON.stringify({ vitals }),
  });
  state = {
    ...state,
    visits: state.visits.map((v) => (v.id === visitId ? data.visit : v)),
  };
  notify();
  return data.visit;
}

export async function deleteVisit(visitId) {
  await apiRequest(`/api/visits/${encodeURIComponent(visitId)}`, {
    method: 'DELETE',
  });
  state = {
    ...state,
    visits: state.visits.filter((v) => v.id !== visitId),
  };
  notify();
}

export async function toggleVisitTestStatus(visitId, testId) {
  const updated = await apiRequest(
    `/api/visits/${encodeURIComponent(visitId)}/tests/${encodeURIComponent(testId)}`,
    { method: 'PATCH' }
  );
  state = {
    ...state,
    visits: state.visits.map((v) => {
      if (v.id !== visitId) return v;
      return {
        ...v,
        tests: v.tests.map((t) => (t.id === testId ? { ...t, status: updated.status } : t)),
      };
    }),
  };
  notify();
  return updated;
}

export async function saveVisitInvoice(visitId, payload, method = 'PUT') {
  const data = await apiRequest(`/api/visits/${encodeURIComponent(visitId)}/invoice`, {
    method,
    body: JSON.stringify(payload || {}),
  });
  state = {
    ...state,
    visits: state.visits.map((v) =>
      v.id === visitId ? { ...v, invoice: data.invoice } : v
    ),
  };
  notify();
  return data.invoice;
}

export async function requestPatientAppointment(payload) {
  const data = await apiRequest('/api/patient/appointments', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  await loadPatientDashboardData();
  return data.appointment;
}

export async function cancelPatientAppointment(appointmentId) {
  const data = await apiRequest(
    `/api/patient/appointments/${encodeURIComponent(appointmentId)}/cancel`,
    { method: 'POST' }
  );
  if (state.patientDashboard) {
    state = {
      ...state,
      patientDashboard: {
        ...state.patientDashboard,
        appointments: (state.patientDashboard.appointments || []).map((a) =>
          a.id === appointmentId ? data.appointment : a
        ),
      },
    };
    notify();
  }
  return data.appointment;
}

export async function uploadPatientPastReport(payload) {
  const data = await apiRequest('/api/patient/reports', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (state.patientDashboard) {
    state = {
      ...state,
      patientDashboard: {
        ...state.patientDashboard,
        pastReports: [data.report, ...(state.patientDashboard.pastReports || [])],
      },
    };
    notify();
  }
  return data.report;
}

export async function deletePatientPastReport(reportId) {
  await apiRequest(`/api/patient/reports/${encodeURIComponent(reportId)}`, {
    method: 'DELETE',
  });
  if (state.patientDashboard) {
    state = {
      ...state,
      patientDashboard: {
        ...state.patientDashboard,
        pastReports: (state.patientDashboard.pastReports || []).filter((r) => r.id !== reportId),
      },
    };
    notify();
  }
}

export async function fetchClinicPatientReports(patientId) {
  const data = await apiRequest(`/api/patients/${encodeURIComponent(patientId)}/reports`);
  const reports = data.reports || [];
  state = {
    ...state,
    patients: state.patients.map((p) => (p.id === patientId ? { ...p, pastReports: reports } : p)),
  };
  notify();
  return reports;
}

export async function createClinicAppointment(payload) {
  const data = await apiRequest('/api/appointments', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  state = {
    ...state,
    appointments: [data.appointment, ...state.appointments],
  };
  notify();
  return data.appointment;
}

export async function updateClinicAppointment(appointmentId, payload) {
  const data = await apiRequest(`/api/appointments/${encodeURIComponent(appointmentId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  await loadDoctorWorkspaceData();
  return data.appointment;
}

export async function deleteClinicAppointment(appointmentId) {
  await apiRequest(`/api/appointments/${encodeURIComponent(appointmentId)}`, {
    method: 'DELETE',
  });
  state = {
    ...state,
    appointments: state.appointments.filter((a) => a.id !== appointmentId),
  };
  notify();
}
