/**
 * Unit tests for attachmentHelpers (Step 11).
 *
 * NOTE: Vitest runs in Node.js and does NOT mount or render React components.
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  formatFileSizeBytes,
  validateClientAttachmentSelection,
  resolveAttachmentError,
  shouldShowLeaveDocumentSlot,
  canUploadToLeaveRequest,
  canDeleteAttachmentItem,
} from '../attachmentHelpers.js';

describe('attachmentHelpers (Step 11)', () => {
  it('formats byte counts cleanly', () => {
    expect(formatFileSizeBytes(0)).toBe('0 B');
    expect(formatFileSizeBytes(512)).toBe('512 B');
    expect(formatFileSizeBytes(2048)).toBe('2.0 KB');
    expect(formatFileSizeBytes(2 * 1024 * 1024)).toBe('2.00 MB');
  });

  it('rejects unsupported types, double extensions, SVG/HTML, empty files, and oversized files', () => {
    expect(validateClientAttachmentSelection('doc.pdf', 1024, 10).valid).toBe(true);
    expect(validateClientAttachmentSelection('sheet.xlsx', 1024, 10).valid).toBe(true);
    expect(validateClientAttachmentSelection('icon.svg', 500, 10).valid).toBe(false);
    expect(validateClientAttachmentSelection('page.html', 500, 10).valid).toBe(false);
    expect(validateClientAttachmentSelection('evil.pdf.exe', 500, 10).valid).toBe(false);
    expect(validateClientAttachmentSelection('fake.png.pdf', 500, 10).valid).toBe(false);
    expect(validateClientAttachmentSelection('empty.pdf', 0, 10).valid).toBe(false);
    expect(validateClientAttachmentSelection('huge.pdf', 11 * 1024 * 1024, 10).valid).toBe(false);
  });

  it('translates known attachment API errors cleanly', () => {
    const makeAxiosErr = (status: number, error?: string) => ({
      isAxiosError: true,
      response: { status, data: error ? { error } : {} },
    });

    expect(resolveAttachmentError(makeAxiosErr(413, 'file_too_large')).messageKey).toBe(
      'attachments.errors.fileTooLargeGeneric'
    );
    expect(resolveAttachmentError(makeAxiosErr(400, 'double_extension_rejected')).messageKey).toBe(
      'attachments.errors.doubleExtension'
    );
    expect(resolveAttachmentError(makeAxiosErr(409, 'leave_attachments_locked')).messageKey).toBe(
      'attachments.errors.leaveLocked'
    );
    expect(resolveAttachmentError(makeAxiosErr(429, 'too_many_requests')).messageKey).toBe(
      'attachments.errors.rateLimited'
    );
    expect(resolveAttachmentError(new Error('raw leak')).messageKey).toBe(
      'attachments.errors.generic'
    );
  });

  it('scopes leave upload slots and read-only post-decision delete guards accurately', () => {
    expect(shouldShowLeaveDocumentSlot({ requiresDocumentAfterDays: 3 })).toBe(true);
    expect(shouldShowLeaveDocumentSlot({ requiresDocumentAfterDays: null })).toBe(false);

    expect(
      canUploadToLeaveRequest(
        { status: 'pending', employeeProfile: undefined },
        'u1',
        'employee'
      )
    ).toBe(true);
    expect(
      canUploadToLeaveRequest(
        { status: 'cancelled', employeeProfile: undefined },
        'u1',
        'employee'
      )
    ).toBe(false);
    expect(
      canUploadToLeaveRequest(
        { status: 'pending', employeeProfile: undefined },
        'u1',
        'viewer'
      )
    ).toBe(false);

    expect(
      canDeleteAttachmentItem({
        attachment: { uploadedByUserId: 'u1' },
        entityType: 'leave_request',
        currentUserId: 'u1',
        systemRole: 'employee',
        leaveStatus: 'rejected',
      })
    ).toBe(false);
    expect(
      canDeleteAttachmentItem({
        attachment: { uploadedByUserId: 'u1' },
        entityType: 'project',
        currentUserId: 'u2',
        systemRole: 'project_manager',
        projectRole: 'manager',
      })
    ).toBe(true);
  });

  it('ensures upload components display the no-virus-scan notice', () => {
    const attachmentsComp = fs.readFileSync(
      path.resolve(__dirname, '../../components/common/AttachmentsSection.tsx'),
      'utf8'
    );
    const myLeavePage = fs.readFileSync(
      path.resolve(__dirname, '../../pages/leave/MyLeavePage.tsx'),
      'utf8'
    );
    expect(attachmentsComp).toContain('attachments.noVirusScanNotice');
    expect(myLeavePage).toContain('attachments.noVirusScanNotice');
  });
});
