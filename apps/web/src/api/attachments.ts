import { apiClient } from './client.js';
import type {
  AttachmentEntityType,
  AttachmentItem,
  AttachmentListResponse,
  AttachmentOrphanReport,
} from '../types/index.js';

export async function fetchAttachments(
  entityType: AttachmentEntityType,
  entityId: string
): Promise<AttachmentListResponse> {
  const res = await apiClient.get<AttachmentListResponse>('/attachments', {
    params: { entityType, entityId },
  });
  return res.data;
}

export async function uploadAttachment(
  entityType: AttachmentEntityType,
  entityId: string,
  file: File
): Promise<AttachmentItem> {
  const formData = new FormData();
  formData.append('file', file);

  const res = await apiClient.post<{ attachment: AttachmentItem }>(
    '/attachments',
    formData,
    {
      params: { entityType, entityId },
    }
  );
  return res.data.attachment;
}

export async function downloadAttachmentFile(
  attachmentId: string,
  originalName: string
): Promise<void> {
  const res = await apiClient.get<Blob>(`/attachments/${attachmentId}/download`, {
    responseType: 'blob',
  });
  const blobUrl = window.URL.createObjectURL(res.data);
  try {
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = originalName;
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    window.URL.revokeObjectURL(blobUrl);
  }
}

export async function deleteAttachment(attachmentId: string): Promise<void> {
  await apiClient.delete(`/attachments/${attachmentId}`);
}

export async function fetchAttachmentOrphanReport(): Promise<AttachmentOrphanReport> {
  const res = await apiClient.get<AttachmentOrphanReport>('/attachments/admin/orphans');
  return res.data;
}
