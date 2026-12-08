import axios from 'axios';
import {
  ATTACHMENT_ALLOWED_EXTENSIONS,
  ATTACHMENT_SETTING_DEFAULTS,
} from '@imac/shared';
import type {
  AttachmentEntityType,
  AttachmentItem,
  LeaveRequestItem,
  LeaveType,
  ProjectRole,
  SystemRole,
} from '../types/index.js';

export const EMPTY_ATTACHMENTS: AttachmentItem[] = [];

const BLOCKED_CLIENT_SEGMENTS = new Set([
  'exe', 'bat', 'cmd', 'com', 'scr', 'pif', 'ps1', 'psm1', 'sh', 'bash', 'zsh',
  'msi', 'msp', 'dll', 'sys', 'drv', 'ocx', 'cpl', 'js', 'mjs', 'cjs', 'ts',
  'vbs', 'vbe', 'wsf', 'wsh', 'hta', 'jar', 'war', 'ear', 'class', 'php', 'phtml',
  'py', 'pyc', 'rb', 'pl', 'cgi', 'asp', 'aspx', 'jsp', 'svg', 'svgz', 'html',
  'htm', 'xhtml', 'mht', 'mhtml', 'xml', 'xsl', 'xslt', 'swf', 'lnk', 'url',
  'iso', 'img', 'dmg', 'pkg', 'deb', 'rpm', 'app', 'zip', 'tar', 'gz', 'bz2',
  'xz', '7z', 'rar', 'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif',
  'tiff', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'rtf', 'odt',
]);

export function formatFileSizeBytes(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) return '0 B';
  if (sizeBytes < 1024) return `${Math.round(sizeBytes)} B`;
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateClientAttachmentSelection(
  fileName: string,
  sizeBytes: number,
  maxFileSizeMb: number = ATTACHMENT_SETTING_DEFAULTS.maxFileSizeMb
): { valid: true } | { valid: false; messageKey: string; defaultMessage: string; params?: Record<string, unknown> } {
  const leaf = fileName.split(/[\\/]/).pop()?.trim() ?? '';
  if (!leaf) {
    return {
      valid: false,
      messageKey: 'attachments.errors.invalidFilename',
      defaultMessage: 'Selected file name is invalid.',
    };
  }

  const parts = leaf.split('.');
  if (parts.length < 2) {
    return {
      valid: false,
      messageKey: 'attachments.errors.invalidFileType',
      defaultMessage: 'Selected file type is not allowed.',
    };
  }

  const ext = `.${parts[parts.length - 1]!.toLowerCase()}`;
  if (!(ATTACHMENT_ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
    return {
      valid: false,
      messageKey: 'attachments.errors.invalidFileType',
      defaultMessage: 'Only PDF, PNG, JPEG, WebP, DOCX, XLSX, and PPTX files are permitted.',
    };
  }

  for (const seg of parts.slice(1, -1)) {
    const lower = seg.trim().toLowerCase();
    if (!lower || BLOCKED_CLIENT_SEGMENTS.has(lower)) {
      return {
        valid: false,
        messageKey: 'attachments.errors.doubleExtension',
        defaultMessage: 'Double extensions and executable file names are not permitted.',
      };
    }
  }

  if (sizeBytes <= 0) {
    return {
      valid: false,
      messageKey: 'attachments.errors.emptyFile',
      defaultMessage: 'Uploaded file cannot be empty.',
    };
  }

  const maxBytes = maxFileSizeMb * 1024 * 1024;
  if (sizeBytes > maxBytes) {
    return {
      valid: false,
      messageKey: 'attachments.errors.fileTooLarge',
      defaultMessage: 'File exceeds the maximum allowed size ({{max}} MB).',
      params: { max: maxFileSizeMb },
    };
  }

  return { valid: true };
}

export interface ResolvedAttachmentError {
  messageKey: string;
  defaultMessage: string;
}

export function resolveAttachmentError(err: unknown): ResolvedAttachmentError {
  if (!axios.isAxiosError(err)) {
    return {
      messageKey: 'attachments.errors.generic',
      defaultMessage: 'An attachment error occurred. Please try again.',
    };
  }

  if (!err.response) {
    return {
      messageKey: 'common.networkError',
      defaultMessage: 'Network error. Please check your connection and try again.',
    };
  }

  const status = err.response.status;
  const data = err.response.data as { error?: string } | undefined;
  const code = data?.error;

  if (status === 413 || code === 'file_too_large') {
    return {
      messageKey: 'attachments.errors.fileTooLargeGeneric',
      defaultMessage: 'The uploaded file exceeds the maximum allowed size.',
    };
  }
  if (code === 'double_extension_rejected') {
    return {
      messageKey: 'attachments.errors.doubleExtension',
      defaultMessage: 'Double extensions and executable file names are not permitted.',
    };
  }
  if (code === 'invalid_filename') {
    return {
      messageKey: 'attachments.errors.invalidFilename',
      defaultMessage: 'The file name is invalid.',
    };
  }
  if (code === 'invalid_file_type') {
    return {
      messageKey: 'attachments.errors.invalidFileType',
      defaultMessage: 'File content or type is not on the permitted allow-list.',
    };
  }
  if (code === 'empty_file' || code === 'file_required') {
    return {
      messageKey: 'attachments.errors.emptyFile',
      defaultMessage: 'Please select a non-empty file to upload.',
    };
  }
  if (code === 'attachment_limit_exceeded') {
    return {
      messageKey: 'attachments.errors.limitExceeded',
      defaultMessage: 'Maximum number of attachments reached for this item.',
    };
  }
  if (code === 'leave_attachments_locked') {
    return {
      messageKey: 'attachments.errors.leaveLocked',
      defaultMessage: 'Leave attachments are read-only once the request is no longer pending.',
    };
  }
  if (status === 429 || code === 'too_many_requests') {
    return {
      messageKey: 'attachments.errors.rateLimited',
      defaultMessage: 'Too many uploads at once. Please wait a moment and try again.',
    };
  }
  if (status === 403 || code === 'forbidden') {
    return {
      messageKey: 'attachments.errors.forbidden',
      defaultMessage: 'You do not have permission to perform this attachment action.',
    };
  }
  if (status === 404 || code === 'not_found') {
    return {
      messageKey: 'attachments.errors.notFound',
      defaultMessage: 'Attachment or target item could not be found.',
    };
  }

  return {
    messageKey: 'attachments.errors.generic',
    defaultMessage: 'An attachment error occurred. Please try again.',
  };
}

export function shouldShowLeaveDocumentSlot(
  leaveType: Pick<LeaveType, 'requiresDocumentAfterDays'> | null | undefined
): boolean {
  return Boolean(leaveType && leaveType.requiresDocumentAfterDays !== null);
}

export function canUploadToLeaveRequest(
  request: Pick<LeaveRequestItem, 'status' | 'employeeProfile'>,
  currentUserId?: string,
  systemRole?: SystemRole
): boolean {
  if (!currentUserId || !systemRole || systemRole === 'viewer') {
    return false;
  }
  if (request.status !== 'pending') {
    return false;
  }
  if (request.employeeProfile) {
    return request.employeeProfile.userId === currentUserId;
  }
  return true;
}

export function canDeleteAttachmentItem(params: {
  attachment: Pick<AttachmentItem, 'uploadedByUserId'>;
  entityType: AttachmentEntityType;
  currentUserId?: string;
  systemRole?: SystemRole;
  projectRole?: ProjectRole;
  leaveStatus?: LeaveRequestItem['status'];
}): boolean {
  const { attachment, entityType, currentUserId, systemRole, projectRole, leaveStatus } = params;
  if (!currentUserId || !systemRole || systemRole === 'viewer') {
    return false;
  }

  if (entityType === 'leave_request') {
    if (leaveStatus !== 'pending') {
      return false;
    }
    return (
      attachment.uploadedByUserId === currentUserId ||
      systemRole === 'system_admin' ||
      systemRole === 'hr_admin'
    );
  }

  if (systemRole === 'system_admin' || projectRole === 'manager') {
    return true;
  }
  if (projectRole === 'viewer') {
    return false;
  }
  return attachment.uploadedByUserId === currentUserId;
}
