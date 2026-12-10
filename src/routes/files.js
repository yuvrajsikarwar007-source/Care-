const { sendJson, readJsonBody, saveUploadedBase64File, serveFileFromDisk } = require('./shared');

/**
 * Handles clinic prescription uploads and secure binary serving for clinic Rx and patient past reports.
 */
async function handleFileRoutes(req, res, { db, ctx, uploadsDir, pathname, method }) {
  const clinicId = ctx.clinic.id;

  if (pathname === '/api/uploads' && method === 'POST') {
    if (!['admin', 'doctor'].includes(ctx.user.role)) {
      sendJson(res, 403, { error: 'Only doctors or clinic admins can upload clinic prescriptions.' });
      return true;
    }
    const body = await readJsonBody(req);
    const saved = saveUploadedBase64File({
      uploadsDir,
      subdir: clinicId,
      prefix: 'rx',
      name: body.name || 'prescription',
      type: body.type,
      dataUrl: body.dataUrl,
    });

    const createdAt = new Date().toISOString();
    db.prepare(`
      INSERT INTO uploaded_files (id, clinic_id, original_name, mime_type, size_bytes, storage_path, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(saved.fileId, clinicId, saved.originalName, saved.mimeType, saved.sizeBytes, saved.relPath, createdAt);

    sendJson(res, 201, {
      file: {
        id: saved.fileId,
        name: saved.originalName,
        type: saved.mimeType,
        size: saved.sizeBytes,
        url: `/api/uploads/${saved.fileId}`,
      },
    });
    return true;
  }

  const docPatientReportMatch = pathname.match(/^\/api\/patient-reports\/([^/]+)$/);
  if (docPatientReportMatch && method === 'GET') {
    const reportId = decodeURIComponent(docPatientReportMatch[1]);
    const row = db
      .prepare(`
        SELECT pr.*
        FROM patient_reports pr
        JOIN patients p ON p.patient_account_id = pr.patient_account_id
        WHERE pr.id = ? AND p.clinic_id = ?
        LIMIT 1
      `)
      .get(reportId, clinicId);

    if (!row) {
      sendJson(res, 404, { error: 'Patient report not found.' });
      return true;
    }
    serveFileFromDisk(res, row, uploadsDir);
    return true;
  }

  const uploadMatch = pathname.match(/^\/api\/uploads\/([^/]+)$/);
  if (uploadMatch && method === 'GET') {
    const fileId = decodeURIComponent(uploadMatch[1]);
    const fileRow = db
      .prepare('SELECT * FROM uploaded_files WHERE id = ? AND clinic_id = ?')
      .get(fileId, clinicId);

    if (!fileRow) {
      sendJson(res, 404, { error: 'Prescription file not found.' });
      return true;
    }

    serveFileFromDisk(res, fileRow, uploadsDir);
    return true;
  }

  return false;
}

module.exports = { handleFileRoutes };
