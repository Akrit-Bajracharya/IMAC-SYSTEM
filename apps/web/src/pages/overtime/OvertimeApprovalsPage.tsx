import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  RefreshCw,
  X,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';
import {
  approveOvertimeRequest,
  fetchOvertimeApprovals,
  rejectOvertimeRequest,
} from '../../api/overtime.js';
import {
  canAccessOvertimeRequests,
  formatOvertimeHours,
  resolveOvertimeError,
} from '../../lib/overtimeHelpers.js';
import type { OvertimeRequestItem, OvertimeRequestStatus } from '../../types/index.js';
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
import { DataTable, type DataTableColumn } from '../../components/common/DataTable.js';
import { StatusChip } from '../../components/common/StatusChip.js';
import { PillTabs } from '../../components/common/PillTabs.js';
import { ActionButtons, type ActionButtonItem } from '../../components/common/ActionButtons.js';
import { Avatar } from '../../components/common/Avatar.js';
import { EmptyState } from '../../components/common/EmptyState.js';
import { UnauthorizedPage } from '../errors/UnauthorizedPage.js';

export function OvertimeApprovalsPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const canUseOvertime = canAccessOvertimeRequests(user?.systemRole);

  // All hooks declared unconditionally before any early returns
  const [statusFilter, setStatusFilter] = useState<OvertimeRequestStatus | 'all'>('pending');
  const [limit, setLimit] = useState<number>(50);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [approvingItem, setApprovingItem] = useState<OvertimeRequestItem | null>(null);
  const [rejectingItem, setRejectingItem] = useState<OvertimeRequestItem | null>(null);
  const [viewingItem, setViewingItem] = useState<OvertimeRequestItem | null>(null);
  const [decisionNote, setDecisionNote] = useState<string>('');
  const [dialogError, setDialogError] = useState<string | null>(null);

  const approvalsQuery = useQuery({
    queryKey: ['overtime', 'requests', 'approvals', statusFilter, limit],
    queryFn: () =>
      fetchOvertimeApprovals({
        status: statusFilter,
        limit,
        offset: 0,
      }),
    enabled: Boolean(user && canUseOvertime),
  });

  const showSuccess = (msg: string) => {
    setSuccessBanner(msg);
    setTimeout(() => setSuccessBanner(null), 5000);
  };

  const approveMutation = useMutation({
    mutationFn: ({ id, note }: { id: string; note?: string }) =>
      approveOvertimeRequest(id, note),
    onSuccess: () => {
      setApprovingItem(null);
      setDecisionNote('');
      setDialogError(null);
      setDecisionError(null);
      queryClient.invalidateQueries({ queryKey: ['overtime'] });
      showSuccess(t('overtime.approvals.approveSuccess'));
    },
    onError: (err) => {
      const resolved = resolveOvertimeError(err);
      setDialogError(t(resolved.messageKey, resolved.defaultMessage));
    },
  });

  const rejectMutation = useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      rejectOvertimeRequest(id, note),
    onSuccess: () => {
      setRejectingItem(null);
      setDecisionNote('');
      setDialogError(null);
      setDecisionError(null);
      queryClient.invalidateQueries({ queryKey: ['overtime'] });
      showSuccess(t('overtime.approvals.rejectSuccess'));
    },
    onError: (err) => {
      const resolved = resolveOvertimeError(err);
      setDialogError(t(resolved.messageKey, resolved.defaultMessage));
    },
  });

  if (!canUseOvertime) {
    return <UnauthorizedPage />;
  }

  const openApproveDialog = (item: OvertimeRequestItem) => {
    setDialogError(null);
    setDecisionNote('');
    setApprovingItem(item);
  };

  const openRejectDialog = (item: OvertimeRequestItem) => {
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
      setDialogError(t('overtime.approvals.rejectNoteRequired'));
      return;
    }
    setDialogError(null);
    rejectMutation.mutate({ id: rejectingItem.id, note: decisionNote.trim() });
  };

  const items = approvalsQuery.data?.items ?? [];
  const total = approvalsQuery.data?.total ?? 0;

  const tabItems: Array<{ value: OvertimeRequestStatus | 'all'; label: string }> = [
    { value: 'pending', label: t('overtime.status.pending') },
    { value: 'approved', label: t('overtime.status.approved') },
    { value: 'rejected', label: t('overtime.status.rejected') },
    { value: 'cancelled', label: t('overtime.status.cancelled') },
    { value: 'all', label: t('overtime.approvals.allStatuses') },
  ];

  const columns: DataTableColumn<OvertimeRequestItem>[] = [
    {
      key: 'employee',
      header: t('reports.overtime.employee', { defaultValue: 'Employee' }),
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
      key: 'workDate',
      header: t('overtime.my.workDate'),
      render: (req) => <span className="font-mono font-bold whitespace-nowrap">{req.workDate}</span>,
    },
    {
      key: 'hours',
      header: t('overtime.my.hours'),
      render: (req) => (
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5">
            <span className="font-mono font-bold">{formatOvertimeHours(req.hours)}h</span>
            <Badge variant="secondary" className="text-[11px]">
              {t(`overtime.compensation.${req.compensation}`)}
            </Badge>
          </div>
          <div className="text-[11px] text-muted-foreground whitespace-nowrap">
            {t('overtime.my.loggedComparison', {
              workLog: formatOvertimeHours(req.workLogHours ?? 0),
              timeLog: formatOvertimeHours(req.timeLogHours ?? 0),
            })}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: t('ui.table.status', { defaultValue: 'Status' }),
      render: (req) => (
        <StatusChip status={req.status} label={t(`overtime.status.${req.status}`)} />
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
                  label: t('overtime.approvals.approve'),
                  variant: 'approve' as const,
                  icon: <Check className="h-4 w-4" />,
                  onClick: () => openApproveDialog(req),
                },
                {
                  key: 'reject',
                  label: t('overtime.approvals.reject'),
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
                {t('overtime.approvals.ownRequestNote')}
              </span>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1 min-w-0">
          <h1 className="text-2xl font-extrabold tracking-tight flex items-center gap-2">
            <Clock className="h-6 w-6 text-primary shrink-0" />
            <span className="truncate">{t('overtime.approvals.title')}</span>
          </h1>
          <p className="text-sm text-muted-foreground">{t('overtime.approvals.subtitle')}</p>
        </div>

        <PillTabs
          items={tabItems}
          value={statusFilter}
          onChange={setStatusFilter}
          ariaLabel={t('overtime.approvals.filterLabel')}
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
                const resolved = resolveOvertimeError(approvalsQuery.error);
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
        <div className="space-y-3">
          <DataTable
            testId="overtime-approvals-table"
            columns={columns}
            data={items}
            getRowKey={(r) => r.id}
            emptyState={
              <EmptyState
                icon={<Clock className="h-5 w-5" />}
                title={t('overtime.approvals.title')}
                description={
                  statusFilter === 'pending'
                    ? t('overtime.approvals.emptyPending')
                    : t('overtime.approvals.emptyFiltered')
                }
              />
            }
          />

          {items.length < total && (
            <div className="flex justify-center pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() => setLimit((prev) => Math.min(100, prev + 50))}
              >
                {t('overtime.my.loadMore')}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* View Request Details Dialog */}
      <Dialog
        open={Boolean(viewingItem)}
        onOpenChange={(open) => {
          if (!open) setViewingItem(null);
        }}
      >
        <DialogContent onClose={() => setViewingItem(null)}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 flex-wrap">
              <span>{viewingItem?.employeeProfile?.user.displayName ?? ''}</span>
              {viewingItem && (
                <StatusChip
                  status={viewingItem.status}
                  label={t(`overtime.status.${viewingItem.status}`)}
                />
              )}
            </DialogTitle>
            <DialogDescription>
              {viewingItem &&
                `${viewingItem.workDate} · ${formatOvertimeHours(viewingItem.hours)}h · ${t(`overtime.compensation.${viewingItem.compensation}`)}`}
            </DialogDescription>
          </DialogHeader>
          {viewingItem && (
            <div className="space-y-3">
              <div className="rounded-xl border border-imac-border bg-muted/30 p-3 text-sm whitespace-pre-wrap break-words">
                {viewingItem.reason}
              </div>
              <div className="text-xs text-muted-foreground">
                {t('overtime.my.loggedComparison', {
                  workLog: formatOvertimeHours(viewingItem.workLogHours ?? 0),
                  timeLog: formatOvertimeHours(viewingItem.timeLogHours ?? 0),
                })}
              </div>
              {(viewingItem.decidedByUser || viewingItem.decisionNote) && (
                <div className="text-xs text-muted-foreground border-t pt-3 space-y-1">
                  {viewingItem.decidedByUser && (
                    <div>
                      {t('overtime.my.decidedBy', { name: viewingItem.decidedByUser.displayName })}
                    </div>
                  )}
                  {viewingItem.decisionNote && (
                    <div className="break-words">
                      <span className="font-bold">{t('overtime.my.decisionNoteLabel')}: </span>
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
            <DialogTitle>{t('overtime.approvals.approveDialogTitle')}</DialogTitle>
            <DialogDescription>
              {approvingItem &&
                t('overtime.approvals.approveDialogDesc', {
                  hours: formatOvertimeHours(approvingItem.hours),
                  compensation: t(`overtime.compensation.${approvingItem.compensation}`),
                  workDate: approvingItem.workDate,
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
              <Label htmlFor="ot-approve-note">{t('overtime.approvals.decisionNoteOptional')}</Label>
              <Input
                id="ot-approve-note"
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                maxLength={200}
                placeholder={t('overtime.approvals.decisionNotePlaceholder')}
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
                {approveMutation.isPending
                  ? t('common.processing')
                  : t('overtime.approvals.confirmApprove')}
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
            <DialogTitle>{t('overtime.approvals.rejectDialogTitle')}</DialogTitle>
            <DialogDescription>{t('overtime.approvals.rejectDialogDesc')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmReject} className="space-y-4">
            {dialogError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{dialogError}</AlertDescription>
              </Alert>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="ot-reject-note">{t('overtime.approvals.decisionNote')}</Label>
              <Input
                id="ot-reject-note"
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                maxLength={200}
                required
                placeholder={t('overtime.approvals.rejectNotePlaceholder')}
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
                {rejectMutation.isPending
                  ? t('common.processing')
                  : t('overtime.approvals.confirmReject')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
