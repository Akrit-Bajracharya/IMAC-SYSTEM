import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { createApp } from '../app.js';
import { db } from '../db.js';
import {
  inspectZipCentralDirectory,
  detectAndVerifyFileSignature,
  validateAttachmentFilename,
  tryAcquireUploadSlot,
  validateAttachmentSettingUpdate,
} from '../services/attachments.js';

/**
 * -----------------------------------------------------------------------------
 * MOCK LIMITATIONS AND BOUNDARY DOCUMENTATION:
 *
 * 1. Mock-based DB + Temp-Dir Tests:
 *    Prisma client operations (db.attachment, db.project, db.task, db.leaveRequest,
 *    db.systemSetting, db.auditLog, db.user, db.session, db.projectMember) are
 *    mocked via Vitest spies in setup.ts, while disk writes/reads execute against
 *    a temporary directory under os.tmpdir().
 *
 * 2. What Mocks Cannot Prove:
 *    - Real PostgreSQL foreign-key constraints and concurrent transaction serialization.
 *    - Live Docker volume mounts (/app/uploads) and Caddy reverse-proxy timeouts.
 * -----------------------------------------------------------------------------
 */

function buildMinimalZipBuffer(
  entries: Array<{ name: string; encrypted?: boolean }>
): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const gpFlags = entry.encrypted ? 0x0001 : 0x0000;

    // Minimal 30-byte Local File Header + empty file content (0 bytes)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(gpFlags, 6);
    lfh.writeUInt16LE(0, 8); // compression method: store (0)
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(0, 14);
    lfh.writeUInt32LE(0, 18);
    lfh.writeUInt32LE(0, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    localParts.push(lfh, nameBuf);

    // 46-byte Central Directory Header
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(gpFlags, 8);
    cdh.writeUInt16LE(0, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(0, 16);
    cdh.writeUInt32LE(0, 20);
    cdh.writeUInt32LE(0, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);
    cdParts.push(cdh, nameBuf);

    offset += 30 + nameBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

describe('Step 11: File Attachments API & Security Verification', () => {
  const app = createApp({ csrfDisabled: true });

  const adminId = '11111111-1111-4111-8111-111111111111';
  const hrId = '22222222-2222-4222-8222-222222222222';
  const pmId = '33333333-3333-4333-8333-333333333333';
  const empId = '44444444-4444-4444-8444-444444444444';
  const otherEmpId = '55555555-5555-4555-8555-555555555555';
  const viewerId = '66666666-6666-4666-8666-666666666666';

  const projectId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const taskId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const subtaskId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const leaveId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const attachmentId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

  const users: Record<string, any> = {
    [adminId]: { id: adminId, username: 'admin1', displayName: 'Admin One', systemRole: 'system_admin', isActive: true, mustChangePassword: false },
    [hrId]: { id: hrId, username: 'hr1', displayName: 'HR One', systemRole: 'hr_admin', isActive: true, mustChangePassword: false },
    [pmId]: { id: pmId, username: 'pm1', displayName: 'PM One', systemRole: 'project_manager', isActive: true, mustChangePassword: false },
    [empId]: { id: empId, username: 'emp1', displayName: 'Emp One', systemRole: 'employee', isActive: true, mustChangePassword: false },
    [otherEmpId]: { id: otherEmpId, username: 'emp2', displayName: 'Emp Two', systemRole: 'employee', isActive: true, mustChangePassword: false },
    [viewerId]: { id: viewerId, username: 'view1', displayName: 'Viewer One', systemRole: 'viewer', isActive: true, mustChangePassword: false },
  };

  function setupAuth(userId: string) {
    const user = users[userId];
    (db.session.findUnique as any).mockImplementation(async ({ where }: any) => {
      if (where?.id === `sess-${userId}`) {
        return {
          id: `sess-${userId}`,
          userId,
          expiresAt: new Date(Date.now() + 3600_000),
          lastActiveAt: new Date(),
          user,
        };
      }
      return null;
    });
    (db.session.update as any).mockResolvedValue({});
    return `IMAC_SESSION=sess-${userId}`;
  }

  const testUploadDir = path.join(os.tmpdir(), 'imac-test-uploads');
  const validPdfBuffer = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8');
  const validPngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

  beforeEach(() => {
    vi.clearAllMocks();
    fs.rmSync(testUploadDir, { recursive: true, force: true });
    fs.mkdirSync(testUploadDir, { recursive: true });
    (db.systemSetting.findUnique as any).mockResolvedValue(null);
    (db.attachment.count as any).mockResolvedValue(0);
    (db.attachment.findMany as any).mockResolvedValue([]);
    (db.attachment.deleteMany as any).mockResolvedValue({ count: 1 });
    (db.auditLog.create as any).mockResolvedValue({});
  });

  afterEach(() => {
    fs.rmSync(testUploadDir, { recursive: true, force: true });
  });

  describe('Filename, Magic-Byte & ZIP Central Directory Validation (Amendments 1 & 2)', () => {
    it('rejects double extensions, SVGs, HTML, and executable filenames', () => {
      expect(validateAttachmentFilename('invoice.pdf.exe').ok).toBe(false);
      expect(validateAttachmentFilename('photo.png.pdf').ok).toBe(false);
      expect(validateAttachmentFilename('vector.svg').ok).toBe(false);
      expect(validateAttachmentFilename('page.html').ok).toBe(false);
      expect(validateAttachmentFilename('script.js').ok).toBe(false);
      expect(validateAttachmentFilename('archive.zip').ok).toBe(false);
      expect(validateAttachmentFilename('../../etc/passwd.pdf').ok).toBe(true); // stripped to passwd.pdf display name
      const sanitized = validateAttachmentFilename('../../etc/passwd.pdf');
      if (sanitized.ok) expect(sanitized.displayName).toBe('passwd.pdf');
    });

    it('rejects spoofed extension headers, executables, SVG, and HTML by magic bytes', () => {
      expect(detectAndVerifyFileSignature(validPngBuffer, '.pdf').ok).toBe(false);
      expect(detectAndVerifyFileSignature(Buffer.from('MZ\x90\x00\x03\x00'), '.pdf').ok).toBe(false);
      expect(detectAndVerifyFileSignature(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), '.png').ok).toBe(false);
      expect(detectAndVerifyFileSignature(Buffer.from('<!DOCTYPE html><html></html>'), '.pdf').ok).toBe(false);
      expect(detectAndVerifyFileSignature(validPdfBuffer, '.pdf').ok).toBe(true);
      expect(detectAndVerifyFileSignature(validPngBuffer, '.png').ok).toBe(true);
    });

    it('reads ZIP central directory only for OOXML (.docx/.xlsx/.pptx) and rejects missing markers, encryption, and >200 entries', () => {
      const validDocx = buildMinimalZipBuffer([
        { name: '[Content_Types].xml' },
        { name: 'word/document.xml' },
      ]);
      const validXlsx = buildMinimalZipBuffer([
        { name: '[Content_Types].xml' },
        { name: 'xl/workbook.xml' },
      ]);
      const validPptx = buildMinimalZipBuffer([
        { name: '[Content_Types].xml' },
        { name: 'ppt/presentation.xml' },
      ]);
      const missingContentTypes = buildMinimalZipBuffer([{ name: 'word/document.xml' }]);
      const wrongFolder = buildMinimalZipBuffer([
        { name: '[Content_Types].xml' },
        { name: 'xl/workbook.xml' },
      ]);
      const encryptedArchive = buildMinimalZipBuffer([
        { name: '[Content_Types].xml', encrypted: true },
        { name: 'word/document.xml', encrypted: true },
      ]);
      const tooManyEntries = buildMinimalZipBuffer([
        { name: '[Content_Types].xml' },
        ...Array.from({ length: 200 }, (_, i) => ({ name: `word/item-${i}.xml` })),
      ]);

      expect(detectAndVerifyFileSignature(validDocx, '.docx').ok).toBe(true);
      expect(detectAndVerifyFileSignature(validXlsx, '.xlsx').ok).toBe(true);
      expect(detectAndVerifyFileSignature(validPptx, '.pptx').ok).toBe(true);
      expect(detectAndVerifyFileSignature(missingContentTypes, '.docx').ok).toBe(false);
      expect(detectAndVerifyFileSignature(wrongFolder, '.docx').ok).toBe(false);
      expect(detectAndVerifyFileSignature(encryptedArchive, '.docx').ok).toBe(false);
      expect(inspectZipCentralDirectory(tooManyEntries).ok).toBe(false);
      expect(detectAndVerifyFileSignature(tooManyEntries, '.docx').ok).toBe(false);
    });
  });

  describe('Upload Access Control, Query Preflight, Caps & Concurrency (Amendments 2, 3, 4, 6)', () => {
    it('returns 400 when entityType/entityId query params are missing or invalid', async () => {
      const cookie = setupAuth(empId);
      const res = await request(app)
        .post('/api/attachments')
        .set('Cookie', cookie)
        .attach('file', validPdfBuffer, 'doc.pdf');

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('validation_error');
    });

    it('returns 404 before reading upload bytes when caller is not a member of the project', async () => {
      const cookie = setupAuth(empId);
      (db.project.findUnique as any).mockResolvedValue({ id: projectId, name: 'Secret Project' });
      (db.projectMember.findUnique as any).mockResolvedValue(null);

      const res = await request(app)
        .post(`/api/attachments?entityType=project&entityId=${projectId}`)
        .set('Cookie', cookie)
        .attach('file', validPdfBuffer, 'brief.pdf');

      expect(res.status).toBe(404);
      expect(res.body.error).toBe('not_found');
    });

    it('denies upload and delete to viewer (403), while permitting download for project viewer member', async () => {
      const cookie = setupAuth(viewerId);
      const upRes = await request(app)
        .post(`/api/attachments?entityType=project&entityId=${projectId}`)
        .set('Cookie', cookie)
        .attach('file', validPdfBuffer, 'brief.pdf');
      expect(upRes.status).toBe(403);

      const delRes = await request(app)
        .delete(`/api/attachments/${attachmentId}`)
        .set('Cookie', cookie);
      expect(delRes.status).toBe(403);

      const storedName = `${crypto.randomUUID()}.pdf`;
      fs.writeFileSync(path.join(testUploadDir, storedName), validPdfBuffer);
      (db.attachment.findUnique as any).mockResolvedValue({
        id: attachmentId,
        entityType: 'project',
        entityId: projectId,
        originalName: 'brief.pdf',
        storedName,
        mimeType: 'application/pdf',
        sizeBytes: validPdfBuffer.length,
        sha256: 'abc',
        uploadedByUserId: pmId,
        createdAt: new Date(),
      });
      (db.project.findUnique as any).mockResolvedValue({ id: projectId, name: 'Test Project' });
      (db.projectMember.findUnique as any).mockResolvedValue({
        projectId,
        userId: viewerId,
        projectRole: 'viewer',
      });

      const dlRes = await request(app)
        .get(`/api/attachments/${attachmentId}/download`)
        .set('Cookie', cookie);
      expect(dlRes.status).toBe(200);
      expect(dlRes.headers['content-type']).toContain('application/octet-stream');
      expect(dlRes.headers['content-disposition']).toContain('attachment; filename="brief.pdf"');
      expect(dlRes.headers['x-content-type-options']).toBe('nosniff');
    });

    it('uploads a valid PDF to a project, writes temp->rename after commit, and writes ID+name-only audit log', async () => {
      const cookie = setupAuth(pmId);
      (db.project.findUnique as any).mockResolvedValue({ id: projectId, name: 'Alpha' });
      (db.projectMember.findUnique as any).mockResolvedValue({
        projectId,
        userId: pmId,
        projectRole: 'manager',
      });
      (db.attachment.create as any).mockImplementation(async ({ data }: any) => ({
        id: attachmentId,
        ...data,
        createdAt: new Date(),
        uploadedByUser: { id: pmId, displayName: 'PM One', username: 'pm1' },
      }));

      const res = await request(app)
        .post(`/api/attachments?entityType=project&entityId=${projectId}`)
        .set('Cookie', cookie)
        .attach('file', validPdfBuffer, 'sprint-notes.pdf');

      expect(res.status).toBe(201);
      expect(res.body.attachment.originalName).toBe('sprint-notes.pdf');
      expect(res.body.attachment.storedName).toBeUndefined();
      expect(res.body.attachment.sha256).toBeUndefined();
      expect(res.text).not.toContain('"sha256"');
      expect(res.text).not.toContain('"storedName"');

      const createCall = (db.attachment.create as any).mock.calls[0][0].data;
      const storedPath = path.join(testUploadDir, createCall.storedName);
      expect(fs.existsSync(storedPath)).toBe(true);

      const auditCall = (db.auditLog.create as any).mock.calls[0][0].data;
      expect(auditCall.action).toBe('attachment.uploaded');
      expect(auditCall.entityType).toBe('Attachment');
      expect(auditCall.afterSnapshot).toEqual({
        id: attachmentId,
        parentEntityType: 'project',
        parentEntityId: projectId,
        originalName: 'sprint-notes.pdf',
        projectId,
      });
      expect(auditCall.afterSnapshot).not.toHaveProperty('storedName');
      expect(auditCall.afterSnapshot).not.toHaveProperty('sha256');
    });

    it('rejects 6th concurrent upload with 429 too_many_requests', async () => {
      const cookie = setupAuth(pmId);
      (db.project.findUnique as any).mockResolvedValue({ id: projectId, name: 'Alpha' });
      (db.projectMember.findUnique as any).mockResolvedValue({
        projectId,
        userId: pmId,
        projectRole: 'manager',
      });

      const slots = Array.from({ length: 5 }, () => tryAcquireUploadSlot()!);
      try {
        const res = await request(app)
          .post(`/api/attachments?entityType=project&entityId=${projectId}`)
          .set('Cookie', cookie)
          .attach('file', validPdfBuffer, 'doc.pdf');

        expect(res.status).toBe(429);
        expect(res.body.error).toBe('too_many_requests');
      } finally {
        for (const release of slots) release();
      }
    });

    it('enforces per-entity attachment cap and configured maxFileSizeMb', async () => {
      const cookie = setupAuth(pmId);
      (db.project.findUnique as any).mockResolvedValue({ id: projectId, name: 'Alpha' });
      (db.projectMember.findUnique as any).mockResolvedValue({
        projectId,
        userId: pmId,
        projectRole: 'manager',
      });
      (db.attachment.count as any).mockResolvedValue(10);

      const capRes = await request(app)
        .post(`/api/attachments?entityType=project&entityId=${projectId}`)
        .set('Cookie', cookie)
        .attach('file', validPdfBuffer, 'extra.pdf');
      expect(capRes.status).toBe(400);
      expect(capRes.body.error).toBe('attachment_limit_exceeded');

      (db.attachment.count as any).mockResolvedValue(0);
      (db.systemSetting.findUnique as any).mockImplementation(async ({ where }: any) => {
        if (where?.key === 'attachments.maxFileSizeMb') {
          return { key: 'attachments.maxFileSizeMb', value: '1' };
        }
        return null;
      });
      const bigPdf = Buffer.concat([validPdfBuffer, Buffer.alloc(1024 * 1024 + 128, 0x20)]);
      const sizeRes = await request(app)
        .post(`/api/attachments?entityType=project&entityId=${projectId}`)
        .set('Cookie', cookie)
        .attach('file', bigPdf, 'too-big.pdf');
      expect(sizeRes.status).toBe(413);
      expect(sizeRes.body.error).toBe('file_too_large');
    });

    it('cleans up temp file if DB transaction throws', async () => {
      const cookie = setupAuth(pmId);
      (db.project.findUnique as any).mockResolvedValue({ id: projectId, name: 'Alpha' });
      (db.projectMember.findUnique as any).mockResolvedValue({
        projectId,
        userId: pmId,
        projectRole: 'manager',
      });
      (db.attachment.create as any).mockRejectedValue(new Error('DB write failure'));

      const res = await request(app)
        .post(`/api/attachments?entityType=project&entityId=${projectId}`)
        .set('Cookie', cookie)
        .attach('file', validPdfBuffer, 'doc.pdf');

      expect(res.status).toBe(500);
      expect(fs.readdirSync(testUploadDir)).toEqual([]);
    });
  });

  describe('Leave Request Scoping & Post-Decision Read-Only (Amendments 5 & 6)', () => {
    it('allows requester upload ONLY while pending; locks upload & delete after approved/rejected/cancelled', async () => {
      const empCookie = setupAuth(empId);
      (db.leaveRequest.findUnique as any).mockResolvedValue({
        id: leaveId,
        status: 'rejected',
        employeeProfile: { userId: empId, managerUserId: pmId },
      });

      const uploadRejected = await request(app)
        .post(`/api/attachments?entityType=leave_request&entityId=${leaveId}`)
        .set('Cookie', empCookie)
        .attach('file', validPdfBuffer, 'note.pdf');
      expect(uploadRejected.status).toBe(409);
      expect(uploadRejected.body.error).toBe('leave_attachments_locked');

      (db.attachment.findUnique as any).mockResolvedValue({
        id: attachmentId,
        entityType: 'leave_request',
        entityId: leaveId,
        originalName: 'note.pdf',
        storedName: `${crypto.randomUUID()}.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 20,
        sha256: 'abc',
        uploadedByUserId: empId,
        createdAt: new Date(),
      });

      const delRejected = await request(app)
        .delete(`/api/attachments/${attachmentId}`)
        .set('Cookie', empCookie);
      expect(delRejected.status).toBe(409);
      expect(delRejected.body.error).toBe('leave_attachments_locked');
    });

    it('restricts leave document reads to requester, hr_admin, and system_admin (denies direct manager PM and unrelated employee)', async () => {
      const storedName = `${crypto.randomUUID()}.pdf`;
      fs.writeFileSync(path.join(testUploadDir, storedName), validPdfBuffer);

      (db.leaveRequest.findUnique as any).mockResolvedValue({
        id: leaveId,
        status: 'pending',
        employeeProfile: { userId: empId, managerUserId: pmId },
      });
      const attachmentRow = {
        id: attachmentId,
        entityType: 'leave_request',
        entityId: leaveId,
        originalName: 'medical-note.pdf',
        storedName,
        mimeType: 'application/pdf',
        sizeBytes: validPdfBuffer.length,
        sha256: 'abc',
        uploadedByUserId: empId,
        createdAt: new Date(),
        uploadedByUser: { id: empId, displayName: 'Emp One', username: 'emp1' },
      };
      (db.attachment.findUnique as any).mockResolvedValue(attachmentRow);
      (db.attachment.findMany as any).mockResolvedValue([attachmentRow]);

      const unrelatedDownloadRes = await request(app)
        .get(`/api/attachments/${attachmentId}/download`)
        .set('Cookie', setupAuth(otherEmpId));
      expect(unrelatedDownloadRes.status).toBe(403);

      const unrelatedListRes = await request(app)
        .get(`/api/attachments?entityType=leave_request&entityId=${leaveId}`)
        .set('Cookie', setupAuth(otherEmpId));
      expect(unrelatedListRes.status).toBe(403);

      const pmDownloadRes = await request(app)
        .get(`/api/attachments/${attachmentId}/download`)
        .set('Cookie', setupAuth(pmId));
      expect(pmDownloadRes.status).toBe(403);

      const pmListRes = await request(app)
        .get(`/api/attachments?entityType=leave_request&entityId=${leaveId}`)
        .set('Cookie', setupAuth(pmId));
      expect(pmListRes.status).toBe(403);

      const requesterDownloadRes = await request(app)
        .get(`/api/attachments/${attachmentId}/download`)
        .set('Cookie', setupAuth(empId));
      expect(requesterDownloadRes.status).toBe(200);

      const requesterListRes = await request(app)
        .get(`/api/attachments?entityType=leave_request&entityId=${leaveId}`)
        .set('Cookie', setupAuth(empId));
      expect(requesterListRes.status).toBe(200);

      const sysAdminDownloadRes = await request(app)
        .get(`/api/attachments/${attachmentId}/download`)
        .set('Cookie', setupAuth(adminId));
      expect(sysAdminDownloadRes.status).toBe(200);

      const sysAdminListRes = await request(app)
        .get(`/api/attachments?entityType=leave_request&entityId=${leaveId}`)
        .set('Cookie', setupAuth(adminId));
      expect(sysAdminListRes.status).toBe(200);

      const hrDownloadRes = await request(app)
        .get(`/api/attachments/${attachmentId}/download`)
        .set('Cookie', setupAuth(hrId));
      expect(hrDownloadRes.status).toBe(200);

      const hrListRes = await request(app)
        .get(`/api/attachments?entityType=leave_request&entityId=${leaveId}`)
        .set('Cookie', setupAuth(hrId));
      expect(hrListRes.status).toBe(200);
    });

    it('never returns "sha256" or "storedName" in list or upload response bodies', async () => {
      const cookie = setupAuth(pmId);
      (db.project.findUnique as any).mockResolvedValue({ id: projectId, name: 'Alpha' });
      (db.projectMember.findUnique as any).mockResolvedValue({
        projectId,
        userId: pmId,
        projectRole: 'manager',
      });
      (db.attachment.findMany as any).mockResolvedValue([
        {
          id: attachmentId,
          entityType: 'project',
          entityId: projectId,
          originalName: 'listed.pdf',
          storedName: `${crypto.randomUUID()}.pdf`,
          mimeType: 'application/pdf',
          sizeBytes: validPdfBuffer.length,
          sha256: 'deadbeef'.repeat(8),
          uploadedByUserId: pmId,
          createdAt: new Date(),
          uploadedByUser: { id: pmId, displayName: 'PM One', username: 'pm1' },
        },
      ]);

      const listRes = await request(app)
        .get(`/api/attachments?entityType=project&entityId=${projectId}`)
        .set('Cookie', cookie);

      expect(listRes.status).toBe(200);
      expect(listRes.body.items).toHaveLength(1);
      expect(listRes.body.items[0].sha256).toBeUndefined();
      expect(listRes.body.items[0].storedName).toBeUndefined();
      expect(listRes.text).not.toContain('"sha256"');
      expect(listRes.text).not.toContain('"storedName"');

      (db.attachment.create as any).mockImplementation(async ({ data }: any) => ({
        id: attachmentId,
        ...data,
        createdAt: new Date(),
        uploadedByUser: { id: pmId, displayName: 'PM One', username: 'pm1' },
      }));

      const uploadRes = await request(app)
        .post(`/api/attachments?entityType=project&entityId=${projectId}`)
        .set('Cookie', cookie)
        .attach('file', validPdfBuffer, 'uploaded.pdf');

      expect(uploadRes.status).toBe(201);
      expect(uploadRes.body.attachment.sha256).toBeUndefined();
      expect(uploadRes.body.attachment.storedName).toBeUndefined();
      expect(uploadRes.text).not.toContain('"sha256"');
      expect(uploadRes.text).not.toContain('"storedName"');
    });
  });

  describe('Download Missing File, Task Delete Cleanup & Admin Orphan Report (Amendments 3, 5, 7, 9)', () => {
    it('returns clean 404 when DB row exists but file is missing on disk', async () => {
      const cookie = setupAuth(pmId);
      (db.attachment.findUnique as any).mockResolvedValue({
        id: attachmentId,
        entityType: 'project',
        entityId: projectId,
        originalName: 'missing.pdf',
        storedName: `${crypto.randomUUID()}.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 123,
        sha256: 'abc',
        uploadedByUserId: pmId,
        createdAt: new Date(),
      });
      (db.project.findUnique as any).mockResolvedValue({ id: projectId, name: 'Alpha' });
      (db.projectMember.findUnique as any).mockResolvedValue({
        projectId,
        userId: pmId,
        projectRole: 'manager',
      });

      const res = await request(app)
        .get(`/api/attachments/${attachmentId}/download`)
        .set('Cookie', cookie);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('not_found');
    });

    it('deletes attachments on disk and in DB for task + subtasks on DELETE /api/projects/:id/tasks/:taskId', async () => {
      const cookie = setupAuth(pmId);
      const taskStored = `${crypto.randomUUID()}.pdf`;
      const subStored = `${crypto.randomUUID()}.png`;
      fs.writeFileSync(path.join(testUploadDir, taskStored), validPdfBuffer);
      fs.writeFileSync(path.join(testUploadDir, subStored), validPngBuffer);

      (db.project.findUnique as any).mockResolvedValue({ id: projectId, name: 'Alpha' });
      (db.projectMember.findUnique as any).mockResolvedValue({
        projectId,
        userId: pmId,
        projectRole: 'manager',
      });
      (db.task.findUnique as any).mockResolvedValue({
        id: taskId,
        projectId,
        title: 'Parent Task',
      });
      (db.task.findMany as any).mockResolvedValue([{ id: subtaskId }]);
      (db.comment.count as any).mockResolvedValue(0);
      (db.attachment.findMany as any).mockResolvedValue([
        { id: '1', storedName: taskStored },
        { id: '2', storedName: subStored },
      ]);
      (db.attachment.deleteMany as any).mockResolvedValue({ count: 2 });
      (db.task.delete as any).mockResolvedValue({ id: taskId });

      const res = await request(app)
        .delete(`/api/projects/${projectId}/tasks/${taskId}`)
        .set('Cookie', cookie);

      expect(res.status).toBe(200);
      expect(fs.existsSync(path.join(testUploadDir, taskStored))).toBe(false);
      expect(fs.existsSync(path.join(testUploadDir, subStored))).toBe(false);
    });

    it('exposes read-only orphan report strictly to system_admin without deleting files or rows', async () => {
      const hrRes = await request(app)
        .get('/api/attachments/admin/orphans')
        .set('Cookie', setupAuth(hrId));
      expect(hrRes.status).toBe(403);

      const diskOrphanName = `${crypto.randomUUID()}.pdf`;
      const matchedName = `${crypto.randomUUID()}.pdf`;
      const missingDiskName = `${crypto.randomUUID()}.png`;
      fs.writeFileSync(path.join(testUploadDir, diskOrphanName), validPdfBuffer);
      fs.writeFileSync(path.join(testUploadDir, matchedName), validPdfBuffer);

      (db.attachment.findMany as any).mockResolvedValue([
        {
          id: 'att-matched',
          entityType: 'project',
          entityId: projectId,
          originalName: 'matched.pdf',
          storedName: matchedName,
          sizeBytes: 30,
          createdAt: new Date(),
        },
        {
          id: 'att-missing-file',
          entityType: 'task',
          entityId: taskId,
          originalName: 'lost.png',
          storedName: missingDiskName,
          sizeBytes: 12,
          createdAt: new Date(),
        },
      ]);

      const adminRes = await request(app)
        .get('/api/attachments/admin/orphans')
        .set('Cookie', setupAuth(adminId));

      expect(adminRes.status).toBe(200);
      expect(adminRes.body.filesWithoutRow).toEqual([diskOrphanName]);
      expect(adminRes.body.rowsWithoutFile).toHaveLength(1);
      expect(adminRes.body.rowsWithoutFile[0].id).toBe('att-missing-file');
      // Must NOT auto-delete orphan file or DB row
      expect(fs.existsSync(path.join(testUploadDir, diskOrphanName))).toBe(true);
      expect(db.attachment.deleteMany).not.toHaveBeenCalled();
    });

    it('validates attachments.* settings on PATCH /api/admin/settings/:key', async () => {
      expect(validateAttachmentSettingUpdate('attachments.maxFileSizeMb', '15').ok).toBe(true);
      expect(validateAttachmentSettingUpdate('attachments.maxFileSizeMb', '0').ok).toBe(false);
      expect(validateAttachmentSettingUpdate('attachments.maxFileSizeMb', '26').ok).toBe(false);
      expect(validateAttachmentSettingUpdate('attachments.maxFileSizeMb', '10.5').ok).toBe(false);
      expect(validateAttachmentSettingUpdate('attachments.maxPerEntity', '20').ok).toBe(true);
      expect(validateAttachmentSettingUpdate('attachments.maxPerEntity', '51').ok).toBe(false);

      const cookie = setupAuth(adminId);
      const badRes = await request(app)
        .patch('/api/admin/settings/attachments.maxFileSizeMb')
        .set('Cookie', cookie)
        .send({ value: '99' });
      expect(badRes.status).toBe(400);
      expect(badRes.body.error).toBe('validation_error');

      (db.systemSetting.findUnique as any).mockResolvedValue(null);
      (db.systemSetting.upsert as any).mockResolvedValue({});
      const okRes = await request(app)
        .patch('/api/admin/settings/attachments.maxFileSizeMb')
        .set('Cookie', cookie)
        .send({ value: '12' });
      expect(okRes.status).toBe(200);
    });
  });
});
