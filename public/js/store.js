let state = {
  loading: true,
  mode: null, // 'doctor' | 'patient' | null
  user: null,
  clinic: null,
  patients: [],
  visits: [],
  teamMembers: [],
  patientAccount: null,
  patientDashboard: null,
};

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

async function loadDoctorWorkspaceData() {
  const [patientsRes, visitsRes, teamRes] = await Promise.all([
    apiRequest('/api/patients'),
    apiRequest('/api/visits'),
    apiRequest('/api/clinic/team'),
  ]);

  state = {
    ...state,
    loading: false,
    mode: 'doctor',
    patients: patientsRes.patients || [],
    visits: visitsRes.visits || [],
    teamMembers: teamRes.members || [],
    patientAccount: null,
    patientDashboard: null,
  };
  notify();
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
    teamMembers: [],
    patientAccount: dash.patientAccount,
    patientDashboard: dash,
  };
  notify();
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
    state = {
      loading: false,
      mode: null,
      user: null,
      clinic: null,
      patients: [],
      visits: [],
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
    state = {
      loading: false,
      mode: null,
      user: null,
      clinic: null,
      patients: [],
      visits: [],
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
