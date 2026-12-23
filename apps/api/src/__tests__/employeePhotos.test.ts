import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createApp } from '../app.js';
import { db } from '../db.js';
import { resolveSafePhotoPath } from '../services/employeePhotos.js';

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

function mockSessionFor(user: {
  id: string;
  username: string;
  displayName: string;
  systemRole: 'system_admin' | 'hr_admin' | 'project_manager' | 'employee' | 'viewer';
  photoStoredName?: string | null;
  photoUpdatedAt?: Date | null;
}) {
  vi.mocked(db.session.findUnique).mockResolvedValue({
    id: `sess-${user.id}`,
    userId: user.id,
    expiresAt: new Date(Date.now() + 60_000),
    lastActiveAt: new Date(),
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      systemRole: user.systemRole,
      isActive: true,
      mustChangePassword: false,
      photoStoredName: user.photoStoredName ?? null,
      photoUpdatedAt: user.photoUpdatedAt ?? null,
    },
  } as any);
  vi.mocked(db.session.update).mockResolvedValue({} as any);
}

describe('Employee Photo Endpoints (/api/employees/:id/photo)', () => {
  const testUploadDir = path.join(os.tmpdir(), 'imac-test-uploads');
  const photosDir = path.join(testUploadDir, 'photos');

  beforeEach(async () => {
    vi.clearAllMocks();
    await fs.promises.rm(photosDir, { recursive: true, force: true });
    vi.mocked(db.systemSetting.findUnique).mockResolvedValue({
      key: 'session.inactivityTimeoutMinutes',
      value: '30',
    } as any);
    vi.mocked(db.auditLog.create).mockResolvedValue({} as any);
  });

  afterEach(async () => {
    await fs.promises.rm(photosDir, { recursive: true, force: true });
  });

  it('returns 401 when logged out for GET, POST, and DELETE', async () => {
    const app = createApp({ csrfDisabled: true });

    const getRes = await request(app).get('/api/employees/user-1/photo');
    expect(getRes.status).toBe(401);

    const postRes = await request(app)
      .post('/api/employees/user-1/photo')
      .attach('file', VALID_PNG, { filename: 'avatar.png', contentType: 'image/png' });
    expect(postRes.status).toBe(401);

    const delRes = await request(app).delete('/api/employees/user-1/photo');
    expect(delRes.status).toBe(401);
  });

  it('returns 403 when an employee tries to upload or delete another user photo', async () => {
    mockSessionFor({
      id: 'emp-1',
      username: 'emp1',
      displayName: 'Employee One',
      systemRole: 'employee',
    });

    vi.mocked(db.user.findFirst).mockResolvedValue({
      id: 'emp-2',
      username: 'emp2',
      photoStoredName: null,
    } as any);

    const app = createApp({ csrfDisabled: true });

    const postRes = await request(app)
      .post('/api/employees/emp-2/photo')
      .set('Cookie', ['IMAC_SESSION=sess-emp-1'])
      .attach('file', VALID_PNG, { filename: 'avatar.png', contentType: 'image/png' });
    expect(postRes.status).toBe(403);

    const delRes = await request(app)
      .delete('/api/employees/emp-2/photo')
      .set('Cookie', ['IMAC_SESSION=sess-emp-1']);
    expect(delRes.status).toBe(403);
  });

  it('rejects a fake .jpg file by inspecting file content', async () => {
    mockSessionFor({
      id: 'emp-1',
      username: 'emp1',
      displayName: 'Employee One',
      systemRole: 'employee',
    });
    vi.mocked(db.user.findFirst).mockResolvedValue({
      id: 'emp-1',
      username: 'emp1',
      photoStoredName: null,
    } as any);

    const app = createApp({ csrfDisabled: true });
    const fakeJpg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8');

    const res = await request(app)
      .post('/api/employees/me/photo')
      .set('Cookie', ['IMAC_SESSION=sess-emp-1'])
      .attach('file', fakeJpg, { filename: 'fake.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(400);
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('rejects an oversized file (> 2 MB) with 413', async () => {
    mockSessionFor({
      id: 'emp-1',
      username: 'emp1',
      displayName: 'Employee One',
      systemRole: 'employee',
    });
    vi.mocked(db.user.findFirst).mockResolvedValue({
      id: 'emp-1',
      username: 'emp1',
      photoStoredName: null,
    } as any);

    const app = createApp({ csrfDisabled: true });
    const oversized = Buffer.concat([VALID_JPEG, Buffer.alloc(2 * 1024 * 1024 + 10)]);

    const res = await request(app)
      .post('/api/employees/me/photo')
      .set('Cookie', ['IMAC_SESSION=sess-emp-1'])
      .attach('file', oversized, { filename: 'big.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(413);
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('enforces CSRF protection on POST and DELETE photo endpoints', async () => {
    mockSessionFor({
      id: 'emp-1',
      username: 'emp1',
      displayName: 'Employee One',
      systemRole: 'employee',
    });

    const app = createApp({ csrfEnabled: true });

    const postRes = await request(app)
      .post('/api/employees/me/photo')
      .set('Cookie', ['IMAC_SESSION=sess-emp-1'])
      .attach('file', VALID_PNG, { filename: 'avatar.png', contentType: 'image/png' });
    expect(postRes.status).toBe(403);

    const delRes = await request(app)
      .delete('/api/employees/me/photo')
      .set('Cookie', ['IMAC_SESSION=sess-emp-1']);
    expect(delRes.status).toBe(403);
  });

  it('allows hr_admin and system_admin to update another user photo and serves it to logged-in users', async () => {
    mockSessionFor({
      id: 'hr-1',
      username: 'hr1',
      displayName: 'HR Admin',
      systemRole: 'hr_admin',
    });

    const oldStoredName = 'photos/old-photo.jpg';
    const oldPath = resolveSafePhotoPath(oldStoredName);
    await fs.promises.mkdir(path.dirname(oldPath), { recursive: true });
    await fs.promises.writeFile(oldPath, VALID_JPEG);

    vi.mocked(db.user.findFirst).mockResolvedValue({
      id: 'emp-2',
      username: 'emp2',
      photoStoredName: oldStoredName,
    } as any);

    let savedStoredName: string | null = null;
    vi.mocked(db.user.update).mockImplementation((async (args: any) => {
      savedStoredName = args.data.photoStoredName;
      return { id: 'emp-2', ...args.data } as any;
    }) as any);

    const app = createApp({ csrfDisabled: true });

    const uploadRes = await request(app)
      .post('/api/employees/emp-2/photo')
      .set('Cookie', ['IMAC_SESSION=sess-hr-1'])
      .attach('file', VALID_PNG, { filename: 'new.png', contentType: 'image/png' });

    expect(uploadRes.status).toBe(200);
    expect(uploadRes.body.photoUrl).toMatch(/^\/api\/employees\/emp-2\/photo\?v=\d+$/);
    expect(savedStoredName).toBeTruthy();

    // Old file deleted after DB update succeeded
    await expect(fs.promises.stat(oldPath)).rejects.toThrow();

    // Serving the new photo works for logged-in users
    vi.mocked(db.user.findFirst).mockResolvedValue({
      id: 'emp-2',
      photoStoredName: savedStoredName,
      photoMimeType: 'image/png',
    } as any);

    const getRes = await request(app)
      .get('/api/employees/emp-2/photo')
      .set('Cookie', ['IMAC_SESSION=sess-hr-1']);

    expect(getRes.status).toBe(200);
    expect(getRes.headers['content-type']).toContain('image/png');
    expect(getRes.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(getRes.body, VALID_PNG)).toBe(0);
  });

  it('keeps old file and deletes newly written file if DB update fails', async () => {
    mockSessionFor({
      id: 'emp-1',
      username: 'emp1',
      displayName: 'Employee One',
      systemRole: 'employee',
    });

    const oldStoredName = 'photos/existing.jpg';
    const oldPath = resolveSafePhotoPath(oldStoredName);
    await fs.promises.mkdir(path.dirname(oldPath), { recursive: true });
    await fs.promises.writeFile(oldPath, VALID_JPEG);

    vi.mocked(db.user.findFirst).mockResolvedValue({
      id: 'emp-1',
      username: 'emp1',
      photoStoredName: oldStoredName,
    } as any);
    vi.mocked(db.user.update).mockRejectedValue(new Error('DB write failed'));

    const app = createApp({ csrfDisabled: true });
    const res = await request(app)
      .post('/api/employees/me/photo')
      .set('Cookie', ['IMAC_SESSION=sess-emp-1'])
      .attach('file', VALID_PNG, { filename: 'fail.png', contentType: 'image/png' });

    expect(res.status).toBe(500);
    // Old file must still exist, and only 1 file (existing.jpg) should remain in photosDir
    const files = await fs.promises.readdir(photosDir);
    expect(files).toEqual(['existing.jpg']);
  });
});
