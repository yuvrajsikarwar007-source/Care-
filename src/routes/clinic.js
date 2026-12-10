const { hashPassword, uid } = require('../db');
const { openSseStream, sendJson, readJsonBody } = require('./shared');

/**
 * Handles authenticated clinic session, SSE stream, clinic profile settings, and team endpoints.
 */
async function handleClinicRoutes(req, res, { db, ctx, pathname, method }) {
  const clinicId = ctx.clinic.id;

  if (pathname === '/api/auth/me' && method === 'GET') {
    sendJson(res, 200, { user: ctx.user, clinic: ctx.clinic });
    return true;
  }

  if (pathname === '/api/events' && method === 'GET') {
    openSseStream(req, res, `clinic:${clinicId}`);
    return true;
  }

  if (pathname === '/api/clinic' && method === 'PATCH') {
    if (ctx.user.role !== 'admin') {
      sendJson(res, 403, { error: 'Only clinic admins can update clinic settings or SaaS plan.' });
      return true;
    }
    const body = await readJsonBody(req);
    const next = {
      name: body.name !== undefined ? String(body.name).trim() || ctx.clinic.name : ctx.clinic.name,
      type: body.type === 'Hospital' ? 'Hospital' : body.type === 'Clinic' ? 'Clinic' : ctx.clinic.type,
      doctorName:
        body.doctorName !== undefined
          ? String(body.doctorName).trim() || ctx.clinic.doctorName
          : ctx.clinic.doctorName,
      specialization:
        body.specialization !== undefined ? String(body.specialization).trim() : ctx.clinic.specialization,
      regNo: body.regNo !== undefined ? String(body.regNo).trim() : ctx.clinic.regNo,
      phone: body.phone !== undefined ? String(body.phone).trim() : ctx.clinic.phone,
      address: body.address !== undefined ? String(body.address).trim() : ctx.clinic.address,
      plan: ['Starter', 'Pro', 'Enterprise'].includes(body.plan) ? body.plan : ctx.clinic.plan,
    };

    db.prepare(`
      UPDATE clinics
      SET name = ?, type = ?, doctor_name = ?, specialization = ?, reg_no = ?, phone = ?, address = ?, plan = ?
      WHERE id = ?
    `).run(
      next.name,
      next.type,
      next.doctorName,
      next.specialization,
      next.regNo,
      next.phone,
      next.address,
      next.plan,
      clinicId
    );

    sendJson(res, 200, { clinic: { id: clinicId, ...next } });
    return true;
  }

  if (pathname === '/api/clinic/team' && method === 'GET') {
    const members = db
      .prepare('SELECT id, name, email, role, specialization, created_at FROM users WHERE clinic_id = ? ORDER BY created_at ASC')
      .all(clinicId)
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        specialization: u.specialization || '',
        createdAt: u.created_at,
      }));
    sendJson(res, 200, { members });
    return true;
  }

  if (pathname === '/api/clinic/team' && method === 'POST') {
    if (ctx.user.role !== 'admin') {
      sendJson(res, 403, { error: 'Only clinic admins can add team members.' });
      return true;
    }
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const role = ['doctor', 'staff', 'admin'].includes(body.role) ? body.role : 'doctor';
    const specialization = String(body.specialization || '').trim();

    if (!name || !email || password.length < 6) {
      sendJson(res, 400, { error: 'Name, email, and password (min 6 chars) are required.' });
      return true;
    }
    const dup = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (dup) {
      sendJson(res, 409, { error: 'A user with this email already exists.' });
      return true;
    }

    const id = uid('usr');
    const createdAt = new Date().toISOString();
    db.prepare(`
      INSERT INTO users (id, clinic_id, name, email, password_hash, role, specialization, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, clinicId, name, email, hashPassword(password), role, specialization, createdAt);

    sendJson(res, 201, { member: { id, name, email, role, specialization, createdAt } });
    return true;
  }

  return false;
}

module.exports = { handleClinicRoutes };
