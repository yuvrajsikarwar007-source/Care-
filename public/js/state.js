import { FREQUENCY_OPTIONS, HOW_TO_TAKE_OPTIONS } from './data.js';
import { getCurrentUser, getClinicVisits } from './store.js';
import { toLocalDateTimeInputValue, showToast } from './utils.js';

export const VIEW_META = {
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

export const PATIENT_VIEW_META = {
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

export function createEmptyDraft(patientId = '') {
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

export const uiState = {
  currentView: 'dashboard',
  patientView: 'overview',
  authPortal: 'doctor', // 'doctor' | 'patient'
  authTab: 'login', // 'login' | 'register'
  globalQuery: '',
  visitFilter: 'all',
  queueFilter: 'active',
  activeChatContext: null, // { visitId, role }
  pendingLiveRender: false,
  draft: createEmptyDraft(),
};

let renderCallback = null;

export function registerRenderCallback(fn) {
  renderCallback = fn;
}

export function requestRender(options = {}) {
  if (renderCallback) renderCallback(options);
}

export function getUserRole() {
  return getCurrentUser()?.role || 'doctor';
}

export function isAdminUser() {
  return getUserRole() === 'admin';
}

export function isClinicalUser() {
  return ['admin', 'doctor'].includes(getUserRole());
}

export function appointmentStatusBadgeClass(status) {
  if (status === 'Requested') return 'badge-amber';
  if (status === 'Confirmed') return 'badge-blue';
  if (status === 'Checked In' || status === 'In Consultation') return 'badge-teal';
  if (status === 'Completed') return 'badge-green';
  if (status === 'Cancelled') return 'badge-red';
  return 'badge-slate';
}

export function loadVisitIntoDraft(visit) {
  uiState.draft = {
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

export function navigate(view, options = {}) {
  if (view === 'consultation' && !isClinicalUser()) {
    showToast('Only doctors or admins can write clinical consultations. Use Patients, Queue, Vitals or Billing.');
    uiState.currentView = 'dashboard';
    document.getElementById('sidebar')?.classList.remove('open');
    requestRender();
    return;
  }
  uiState.currentView = view;
  if (options.editVisitId) {
    const visit = getClinicVisits().find((v) => v.id === options.editVisitId);
    if (visit) {
      loadVisitIntoDraft(visit);
    }
  } else if (options.patientId) {
    uiState.draft = createEmptyDraft(options.patientId);
  } else if (view === 'consultation' && !options.keepDraft && uiState.draft.editingVisitId) {
    uiState.draft = createEmptyDraft();
  }
  document.getElementById('sidebar')?.classList.remove('open');
  requestRender();
}
