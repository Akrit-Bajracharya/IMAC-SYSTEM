import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CalendarCheck,
  Check,
  CheckCircle2,
  Eye,
  RefreshCw,
  X,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';
import {
  approveLeaveRequest,
  fetchLeaveApprovals,
  rejectLeaveRequest,
} from '../../api/leave.js';
import {
  canDecideLeaveRequests,
  formatLeaveDays,
  resolveLeaveRequestError,
} from '../../lib/leaveHelpers.js';
import type { LeaveRequestItem, LeaveRequestStatus } from '../../types/index.js';
import { Alert, AlertDescription } from '../../components/ui/alert.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog.js';
import { Input } from '../../components/ui/input.js';
import { Label } from '../../components/ui/label.js';
import { AttachmentsSection } from '../../components/common/AttachmentsSection.js';
import { DataTable, type DataTableColumn } from '../../components/common/DataTable.js';
import { StatusChip } from '../../components/common/StatusChip.js';
import { PillTabs } from '../../components/common/PillTabs.js';
import { ActionButtons, type ActionButtonItem } from '../../components/common/ActionButtons.js';
import { Avatar } from '../../components/common/Avatar.js';
import { EmptyState } from '../../components/common/EmptyState.js';
import { UnauthorizedPage } from '../errors/UnauthorizedPage.js';

export function LeaveApprovalsPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const canApproveLeave = canDecideLeaveRequests(user?.systemRole);

  // All hooks declared unconditionally before any early returns
  const [statusFilter, setStatusFilter] = useState<LeaveRequestStatus | 'all'>('pending');
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [approvingItem, setApprovingItem] = useState<LeaveRequestItem | null>(null);
  const [rejectingItem, setRejectingItem] = useState<LeaveRequestItem | null>(null);
  const [viewingItem, setViewingItem] = useState<LeaveRequestItem | null>(null);
  const [decisionNote, setDecisionNote] = useState<string>('');
  const [dialogError, setDialogError] = useState<string | null>(null);

  const approvalsQuery = useQuery({
    queryKey: ['leave', 'requests', 'approvals', statusFilter],
    queryFn: () => fetchLeaveApprovals(statusFilter),
    enabled: Boolean(user && canApproveLeave),
  });

  const showSuccess = (msg: string) => {
    setSuccessBanner(msg);
    setTimeout(() => setSuccessBanner(null), 5000);
  };

  const approveMutation = useMutation({
    mutationFn: ({ id, note }: { id: string; note?: string }) =>
      approveLeaveRequest(id, note),
    onSuccess: () => {
      setApprovingItem(null);
      setDecisionNote('');
      setDialogError(null);
      setDecisionError(null);
      queryClient.invalidateQueries({ queryKey: ['leave'] });
      showSuccess(t('leave.approvals.approveSuccess'));
    },
    onError: (err) => {
      const resolved = resolveLeaveRequestError(err);
      setDialogError(t(resolved.messageKey, resolved.defaultMessage));
    },
  });

  const rejectMutation = useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      rejectLeaveRequest(id, note),
    onSuccess: () => {
      setRejectingItem(null);
      setDecisionNote('');
      setDialogError(null);
      setDecisionError(null);
      queryClient.invalidateQueries({ queryKey: ['leave'] });
      showSuccess(t('leave.approvals.rejectSuccess'));
    },
    onError: (err) => {
      const resolved = resolveLeaveRequestError(err);
      setDialogError(t(resolved.messageKey, resolved.defaultMessage));
    },
  });

  if (!canApproveLeave) {
    return <UnauthorizedPage />;
  }

  const openApproveDialog = (item: LeaveRequestItem) => {
    setDialogError(null);
    setDecisionNote('');
    setApprovingItem(item);
  };

  const openRejectDialog = (item: LeaveRequestItem) => {
    setDialogError(null);
    setDecisionNote('');
    setRejectingItem(item);
  };

  const handleConfirmApprove = (e: React.FormEvent) => {
    e.preventDefault();
    if (!approvingItem) return;
    setDialogError(null);
    approveMutation.mutate({ id: approvingItem.id, note: decisionNote });
  };

  const handleConfirmReject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingItem) return;
    if (decisionNote.trim().length === 0) {
      setDialogError(t('leave.approvals.rejectNoteRequired'));
      return;
    }
    setDialogError(null);
    rejectMutation.mutate({ id: rejectingItem.id, note: decisionNote.trim() });
  };

  const items = approvalsQuery.data ?? [];

  const tabItems: Array<{ value: LeaveRequestStatus | 'all'; label: string }> = [
    { value: 'pending', label: t('leave.status.pending') },
    { value: 'approved', label: t('leave.status.approved') },
    { value: 'rejected', label: t('leave.status.rejected') },
    { value: 'cancelled', label: t('leave.status.cancelled') },
    { value: 'all', label: t('leave.approvals.allStatuses') },
  ];

  const columns: DataTableColumn<LeaveRequestItem>[] = [
    {
      key: 'employee',
      header: t('reports.leave.employee', { defaultValue: 'Employee' }),
      render: (req) => {
        const displayName = req.employeeProfile?.user.displayName ?? '';
        return (
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar name={displayName} size="sm" />
            <div className="min-w-0">
              <div className="font-bold text-foreground truncate">{displayName}</div>
              <div className="text-xs text-muted-foreground truncate">
                {[req.employeeProfile?.employeeCode, req.employeeProfile?.department]
                  .filter(Boolean)
                  .join(' · ') || '—'}
              </div>
            </div>
          </div>
        );
      },
    },
    {
      key: 'type',
      header: t('leave.my.leaveType'),
      render: (req) => (
        <Badge variant="outline" className="font-mono text-xs">
          {req.leaveType?.code ?? 'LEAVE'}
        </Badge>
      ),
    },
    {
      key: 'dates',
      header: t('ui.table.dates', { defaultValue: 'Dates' }),
      render: (req) => (
        <div className="font-mono text-xs whitespace-nowrap">
          <div>
            {req.startDate === req.endDate ? req.startDate : `${req.startDate} – ${req.endDate}`}
          </div>
          {(req.startHalf || req.endHalf) && (
            <Badge variant="secondary" className="mt-1 text-[10px]">
              {t('leave.my.halfDayBadge')}
            </Badge>
          )}
        </div>
      ),
    },
    {
      key: 'days',
      header: t('ui.table.amount', { defaultValue: 'Amount' }),
      render: (req) => (
        <span className="font-mono font-bold whitespace-nowrap">
          {formatLeaveDays(req.days)}d
        </span>
      ),
    },
    {
      key: 'status',
      header: t('ui.table.status', { defaultValue: 'Status' }),
      render: (req) => (
        <StatusChip status={req.status} label={t(`leave.status.${req.status}`)} />
      ),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'right',
      render: (req) => {
        const isOwnRequest = req.employeeProfile?.userId === user?.id;
        const actions: ActionButtonItem[] = [
          {
            key: 'view',
            label: t('ui.actions.viewDetails', { defaultValue: 'View details' }),
            variant: 'view',
            icon: <Eye className="h-4 w-4" />,
            onClick: () => setViewingItem(req),
          },
          ...(req.status === 'pending' && req.canDecide
            ? [
                {
                  key: 'approve',
                  label: t('leave.approvals.approve'),
                  variant: 'approve' as const,
                  icon: <Check className="h-4 w-4" />,
                  onClick: () => openApproveDialog(req),
                },
                {
                  key: 'reject',
                  label: t('leave.approvals.reject'),
                  variant: 'reject' as const,
                  icon: <X className="h-4 w-4" />,
                  onClick: () => openRejectDialog(req),
                },
              ]
            : []),
        ];
        return (
          <div className="flex flex-col items-end gap-1">
            <ActionButtons actions={actions} />
            {req.status === 'pending' && !req.canDecide && isOwnRequest && (
              <span className="text-[11px] text-muted-foreground">
                {t('leave.approvals.ownRequestNote')}
              </span>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1 min-w-0">
          <h1 className="text-2xl font-extrabold tracking-tight flex items-center gap-2">
            <CalendarCheck className="h-6 w-6 text-primary shrink-0" />
            <span className="truncate">{t('leave.approvals.title')}</span>
          </h1>
          <p className="text-sm text-muted-foreground">{t('leave.approvals.subtitle')}</p>
        </div>

        <PillTabs
          items={tabItems}
          value={statusFilter}
          onChange={setStatusFilter}
          ariaLabel={t('leave.approvals.filterLabel')}
        />
      </div>

      {successBanner && (
        <Alert className="border-imac-approve/40 bg-imac-approve/10 text-foreground">
          <CheckCircle2 className="h-4 w-4 text-imac-approve" />
          <AlertDescription>{successBanner}</AlertDescription>
        </Alert>
      )}

      {decisionError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{decisionError}</AlertDescription>
        </Alert>
      )}

      {approvalsQuery.isLoading ? (
        <Card>
          <CardContent className="py-10 flex items-center justify-center text-muted-foreground">
            <RefreshCw className="h-5 w-5 animate-spin mr-2" />
            <span className="text-sm">{t('common.loading')}</span>
          </CardContent>
        </Card>
      ) : approvalsQuery.isError ? (
        <Card className="border-destructive/40">
          <CardHeader>
            <div className="flex items-center gap-2 text-destructive">
              <AlertCircle className="h-5 w-5" />
              <CardTitle className="text-base font-extrabold">{t('common.error')}</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-foreground">
              {(() => {
                const resolved = resolveLeaveRequestError(approvalsQuery.error);
                return t(resolved.messageKey, resolved.defaultMessage);
              })()}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => approvalsQuery.refetch()}
              className="gap-1.5"
            >
              <RefreshCw className="h-4 w-4" />
              {t('common.retry')}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <DataTable
          testId="leave-approvals-table"
          columns={columns}
          data={items}
          getRowKey={(r) => r.id}
          emptyState={
            <EmptyState
              icon={<CalendarCheck className="h-5 w-5" />}
              title={t('leave.approvals.title')}
              description={
                statusFilter === 'pending'
                  ? t('leave.approvals.emptyPending')
                  : t('leave.approvals.emptyFiltered')
              }
            />
          }
        />
      )}

      {/* View Request Details Dialog */}
      <Dialog
        open={Boolean(viewingItem)}
        onOpenChange={(open) => {
          if (!open) setViewingItem(null);
        }}
      >
        <DialogContent onClose={() => setViewingItem(null)} className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 flex-wrap">
              <span>{viewingItem?.employeeProfile?.user.displayName ?? ''}</span>
              {viewingItem && (
                <StatusChip
                  status={viewingItem.status}
                  label={t(`leave.status.${viewingItem.status}`)}
                />
              )}
            </DialogTitle>
            <DialogDescription>
              {viewingItem &&
                `${viewingItem.leaveType?.code ?? 'LEAVE'} · ${viewingItem.startDate} – ${viewingItem.endDate} (${formatLeaveDays(viewingItem.days)}d)`}
            </DialogDescription>
          </DialogHeader>
          {viewingItem && (
            <div className="space-y-4">
              <div className="rounded-xl border border-imac-border bg-muted/30 p-3 text-sm whitespace-pre-wrap break-words">
                {viewingItem.reason}
              </div>

              <AttachmentsSection
                compact
                entityType="leave_request"
                entityId={viewingItem.id}
                title={t('leave.my.documentsTitle')}
                canUpload={false}
                currentUserId={user?.id}
                systemRole={user?.systemRole}
                leaveStatus={viewingItem.status}
              />

              {(viewingItem.decidedByUser || viewingItem.decisionNote) && (
                <div className="text-xs text-muted-foreground border-t pt-3 space-y-1">
                  {viewingItem.decidedByUser && (
                    <div>
                      {t('leave.my.decidedBy', { name: viewingItem.decidedByUser.displayName })}
                    </div>
                  )}
                  {viewingItem.decisionNote && (
                    <div className="break-words">
                      <span className="font-bold">{t('leave.my.decisionNoteLabel')}: </span>
                      {viewingItem.decisionNote}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Approve Dialog */}
      <Dialog
        open={Boolean(approvingItem)}
        onOpenChange={(open) => {
          if (!open) setApprovingItem(null);
        }}
      >
        <DialogContent onClose={() => setApprovingItem(null)}>
          <DialogHeader>
            <DialogTitle>{t('leave.approvals.approveDialogTitle')}</DialogTitle>
            <DialogDescription>
              {approvingItem &&
                t('leave.approvals.approveDialogDesc', {
                  days: formatLeaveDays(approvingItem.days),
                  code: approvingItem.leaveType?.code ?? '',
                })}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmApprove} className="space-y-4">
            {dialogError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{dialogError}</AlertDescription>
              </Alert>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="approve-note-input">{t('leave.approvals.decisionNoteOptional')}</Label>
              <Input
                id="approve-note-input"
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                maxLength={200}
                placeholder={t('leave.approvals.decisionNotePlaceholder')}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setApprovingItem(null)}
              >
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={approveMutation.isPending}>
                {approveMutation.isPending ? t('common.processing') : t('leave.approvals.confirmApprove')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reject Dialog */}
      <Dialog
        open={Boolean(rejectingItem)}
        onOpenChange={(open) => {
          if (!open) setRejectingItem(null);
        }}
      >
        <DialogContent onClose={() => setRejectingItem(null)}>
          <DialogHeader>
            <DialogTitle>{t('leave.approvals.rejectDialogTitle')}</DialogTitle>
            <DialogDescription>{t('leave.approvals.rejectDialogDesc')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmReject} className="space-y-4">
            {dialogError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{dialogError}</AlertDescription>
              </Alert>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="reject-note-input">{t('leave.approvals.decisionNote')}</Label>
              <Input
                id="reject-note-input"
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                maxLength={200}
                required
                placeholder={t('leave.approvals.rejectNotePlaceholder')}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRejectingItem(null)}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={rejectMutation.isPending}
              >
                {rejectMutation.isPending ? t('common.processing') : t('leave.approvals.confirmReject')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
