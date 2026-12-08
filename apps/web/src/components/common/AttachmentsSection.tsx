import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  Download,
  FileText,
  Paperclip,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  deleteAttachment,
  downloadAttachmentFile,
  fetchAttachments,
  uploadAttachment,
} from '../../api/attachments.js';
import {
  EMPTY_ATTACHMENTS,
  canDeleteAttachmentItem,
  formatFileSizeBytes,
  resolveAttachmentError,
  validateClientAttachmentSelection,
} from '../../lib/attachmentHelpers.js';
import { Button } from '../ui/button.js';
import { Alert, AlertDescription } from '../ui/alert.js';
import { ConfirmationModal } from './ConfirmationModal.js';
import type {
  AttachmentEntityType,
  AttachmentItem,
  LeaveRequestItem,
  ProjectRole,
  SystemRole,
} from '../../types/index.js';

interface AttachmentsSectionProps {
  entityType: AttachmentEntityType;
  entityId: string;
  title?: string;
  canUpload: boolean;
  currentUserId?: string;
  systemRole?: SystemRole;
  projectRole?: ProjectRole;
  leaveStatus?: LeaveRequestItem['status'];
  compact?: boolean;
  readOnlyNotice?: string;
}

export function AttachmentsSection({
  entityType,
  entityId,
  title,
  canUpload,
  currentUserId,
  systemRole,
  projectRole,
  leaveStatus,
  compact = false,
  readOnlyNotice,
}: AttachmentsSectionProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [actionError, setActionError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deletingItem, setDeletingItem] = useState<AttachmentItem | null>(null);

  const attachmentsQuery = useQuery({
    queryKey: ['attachments', entityType, entityId],
    queryFn: () => fetchAttachments(entityType, entityId),
    enabled: Boolean(entityId),
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadAttachment(entityType, entityId, file),
    onSuccess: () => {
      setActionError(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      queryClient.invalidateQueries({ queryKey: ['attachments', entityType, entityId] });
    },
    onError: (err) => {
      const resolved = resolveAttachmentError(err);
      setActionError(t(resolved.messageKey, resolved.defaultMessage));
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAttachment(id),
    onSuccess: () => {
      setActionError(null);
      setDeletingItem(null);
      queryClient.invalidateQueries({ queryKey: ['attachments', entityType, entityId] });
    },
    onError: (err) => {
      const resolved = resolveAttachmentError(err);
      setActionError(t(resolved.messageKey, resolved.defaultMessage));
      setDeletingItem(null);
    },
  });

  const items = attachmentsQuery.data?.items ?? EMPTY_ATTACHMENTS;
  const maxFileSizeMb = attachmentsQuery.data?.maxFileSizeMb ?? 10;
  const maxPerEntity = attachmentsQuery.data?.maxPerEntity ?? 10;
  const atEntityCap = items.length >= maxPerEntity;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setActionError(null);

    const check = validateClientAttachmentSelection(file.name, file.size, maxFileSizeMb);
    if (!check.valid) {
      setActionError(t(check.messageKey, { defaultValue: check.defaultMessage, ...(check.params ?? {}) }));
      e.target.value = '';
      return;
    }

    uploadMutation.mutate(file);
  };

  const handleDownload = async (item: AttachmentItem) => {
    setActionError(null);
    setDownloadingId(item.id);
    try {
      await downloadAttachmentFile(item.id, item.originalName);
    } catch (err) {
      const resolved = resolveAttachmentError(err);
      setActionError(t(resolved.messageKey, resolved.defaultMessage));
    } finally {
      setDownloadingId(null);
    }
  };

  const sectionHeading = title ?? t('attachments.title');

  return (
    <div
      className={
        compact
          ? 'rounded-lg border border-border/70 bg-muted/20 p-3 space-y-2.5'
          : 'border rounded-xl p-5 bg-card space-y-4'
      }
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Paperclip className="h-4 w-4 text-primary shrink-0" />
          <h3 className={compact ? 'text-xs font-semibold truncate' : 'text-sm font-semibold truncate'}>
            {sectionHeading}
          </h3>
          <span className="text-xs text-muted-foreground font-mono">
            ({items.length}/{maxPerEntity})
          </span>
        </div>

        {canUpload && (
          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.pptx"
              onChange={handleFileChange}
              disabled={uploadMutation.isPending || atEntityCap}
              className="sr-only"
              id={`attachment-upload-${entityType}-${entityId}`}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={uploadMutation.isPending || atEntityCap}
              onClick={() => fileInputRef.current?.click()}
              className="gap-1.5"
            >
              {uploadMutation.isPending ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              <span>
                {uploadMutation.isPending ? t('attachments.uploading') : t('attachments.uploadButton')}
              </span>
            </Button>
          </div>
        )}
      </div>

      {canUpload && (
        <div className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          <span>
            {t('attachments.limitsHint', {
              sizeMb: maxFileSizeMb,
              maxCount: maxPerEntity,
            })}
          </span>
          <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            <span>{t('attachments.noVirusScanNotice')}</span>
          </span>
        </div>
      )}

      {!canUpload && readOnlyNotice && (
        <p className="text-[11px] text-muted-foreground">{readOnlyNotice}</p>
      )}

      {actionError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}

      {attachmentsQuery.isLoading ? (
        <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          <span>{t('common.loading')}</span>
        </div>
      ) : attachmentsQuery.isError ? (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs">
          <span className="text-destructive">
            {(() => {
              const resolved = resolveAttachmentError(attachmentsQuery.error);
              return t(resolved.messageKey, resolved.defaultMessage);
            })()}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => attachmentsQuery.refetch()}
            className="gap-1.5 self-start sm:self-auto"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t('common.retry')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p className="text-xs text-muted-foreground py-1">{t('attachments.empty')}</p>
      ) : (
        <div className="divide-y rounded-md border bg-background">
          {items.map((item) => {
            const allowDelete = canDeleteAttachmentItem({
              attachment: item,
              entityType,
              currentUserId,
              systemRole,
              projectRole,
              leaveStatus,
            });

            return (
              <div
                key={item.id}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3 py-2 text-xs"
              >
                <div className="flex items-start sm:items-center gap-2 min-w-0">
                  <FileText className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5 sm:mt-0" />
                  <div className="min-w-0">
                    <div className="font-medium text-foreground break-all">
                      {item.originalName}
                    </div>
                    <div className="text-[11px] text-muted-foreground flex flex-wrap gap-x-2">
                      <span className="font-mono">{formatFileSizeBytes(item.sizeBytes)}</span>
                      {item.uploadedByUser && (
                        <span>
                          {t('attachments.uploadedBy', { name: item.uploadedByUser.displayName })}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={downloadingId === item.id}
                    onClick={() => handleDownload(item)}
                    className="h-7 px-2 text-xs gap-1"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{t('attachments.download')}</span>
                  </Button>

                  {allowDelete && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={deleteMutation.isPending}
                      onClick={() => setDeletingItem(item)}
                      className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                      aria-label={t('attachments.deleteButton')}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmationModal
        open={Boolean(deletingItem)}
        onOpenChange={(open) => {
          if (!open) setDeletingItem(null);
        }}
        onConfirm={() => {
          if (deletingItem) {
            deleteMutation.mutate(deletingItem.id);
          }
        }}
        title={t('attachments.deleteTitle')}
        description={t('attachments.deleteDesc', {
          name: deletingItem?.originalName ?? '',
        })}
        confirmLabel={t('attachments.deleteConfirm')}
        cancelLabel={t('common.cancel')}
        variant="destructive"
        isLoading={deleteMutation.isPending}
      />
    </div>
  );
}
