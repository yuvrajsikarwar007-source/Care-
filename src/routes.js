const { getSessionContext } = require('./auth');
const { sendJson } = require('./routes/shared');
const { handleAuthRoutes } = require('./routes/auth');
const { handlePatientPortalRoutes } = require('./routes/patientPortal');
const { handleClinicRoutes } = require('./routes/clinic');
const { handlePatientRoutes } = require('./routes/patients');
const { handleVisitRoutes } = require('./routes/visits');
const { handleAppointmentRoutes } = require('./routes/appointments');
const { handleFileRoutes } = require('./routes/files');

async function handleApiRequest(req, res, { db, uploadsDir }) {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const pathname = url.pathname;
  const method = req.method || 'GET';

  try {
    if (await handleAuthRoutes(req, res, { db, pathname, method })) return;

    if (pathname.startsWith('/api/patient/')) {
      await handlePatientPortalRoutes(req, res, { db, uploadsDir, pathname, method });
      return;
    }

    const ctx = getSessionContext(db, req);
    if (!ctx) {
      return sendJson(res, 401, { error: 'Authentication required. Please sign in.' });
    }

    const routeContext = { db, ctx, uploadsDir, pathname, method };
    if (await handleClinicRoutes(req, res, routeContext)) return;
    if (await handlePatientRoutes(req, res, routeContext)) return;
    if (await handleVisitRoutes(req, res, routeContext)) return;
    if (await handleAppointmentRoutes(req, res, routeContext)) return;
    if (await handleFileRoutes(req, res, routeContext)) return;

    return sendJson(res, 404, { error: 'API endpoint not found.' });
  } catch (err) {
    const status = err.status || 500;
    return sendJson(res, status, { error: err.message || 'Internal Server Error' });
  }
}

module.exports = {
  handleApiRequest,
};
