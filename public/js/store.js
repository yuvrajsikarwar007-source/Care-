let state = {
  loading: true,
  user: null,
  clinic: null,
  patients: [],
  visits: [],
  teamMembers: [],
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

export function getPatientById(patientId) {
  return state.patients.find((p) => p.id === patientId) || null;
}

export function getPatientVisits(patientId) {
  return state.visits.filter((v) => v.patientId === patientId);
}

async function loadWorkspaceData() {
  const [patientsRes, visitsRes, teamRes] = await Promise.all([
    apiRequest('/api/patients'),
    apiRequest('/api/visits'),
    apiRequest('/api/clinic/team'),
  ]);

  state = {
    ...state,
    loading: false,
    patients: patientsRes.patients || [],
    visits: visitsRes.visits || [],
    teamMembers: teamRes.members || [],
  };
  notify();
}

export async function bootstrapSession() {
  state = { ...state, loading: true };
  notify();
  try {
    const me = await apiRequest('/api/auth/me');
    state = { ...state, user: me.user, clinic: me.clinic };
    await loadWorkspaceData();
  } catch {
    state = {
      loading: false,
      user: null,
      clinic: null,
      patients: [],
      visits: [],
      teamMembers: [],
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
  await loadWorkspaceData();
  return data;
}

export async function registerClinic(payload) {
  const data = await apiRequest('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  state = { ...state, user: data.user, clinic: data.clinic };
  await loadWorkspaceData();
  return data;
}

export async function logout() {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } finally {
    state = {
      loading: false,
      user: null,
      clinic: null,
      patients: [],
      visits: [],
      teamMembers: [],
    };
    notify();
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
