const crypto = require('node:crypto');

const SESSION_COOKIE_NAME = 'carepulse_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function verifyPassword(password, storedHash) {
  const [salt, expectedHex] = String(storedHash || '').split(':');
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(String(password), salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const result = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      result[key] = decodeURIComponent(val);
    }
  });
  return result;
}

function createSession(db, userId, clinicId) {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, clinic_id, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(tokenHash, userId, clinicId, expiresAt, now.toISOString());

  return { token, expiresAt };
}

function deleteSession(db, req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

function getSessionContext(db, req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return null;

  const row = db.prepare(`
    SELECT
      s.token_hash,
      s.expires_at,
      u.id AS user_id,
      u.name AS user_name,
      u.email AS user_email,
      u.role AS user_role,
      c.id AS clinic_id,
      c.name AS clinic_name,
      c.type AS clinic_type,
      c.doctor_name AS clinic_doctor_name,
      c.specialization AS clinic_specialization,
      c.reg_no AS clinic_reg_no,
      c.phone AS clinic_phone,
      c.address AS clinic_address,
      c.plan AS clinic_plan
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    JOIN clinics c ON c.id = s.clinic_id
    WHERE s.token_hash = ?
  `).get(hashToken(token));

  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(row.token_hash);
    return null;
  }

  return {
    user: {
      id: row.user_id,
      name: row.user_name,
      email: row.user_email,
      role: row.user_role,
      clinicId: row.clinic_id,
    },
    clinic: {
      id: row.clinic_id,
      name: row.clinic_name,
      type: row.clinic_type,
      doctorName: row.clinic_doctor_name,
      specialization: row.clinic_specialization,
      regNo: row.clinic_reg_no,
      phone: row.clinic_phone,
      address: row.clinic_address,
      plan: row.clinic_plan,
    },
  };
}

function sessionCookieHeader(token) {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

function clearSessionCookieHeader() {
  return `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

module.exports = {
  verifyPassword,
  createSession,
  deleteSession,
  getSessionContext,
  sessionCookieHeader,
  clearSessionCookieHeader,
};
