import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  Info,
  RefreshCw,
  Send,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';
import {
  cancelOvertimeRequest,
  createOvertimeRequest,
  fetchMyOvertimeRequests,
  type CreateOvertimeRequestPayload,
} from '../../api/overtime.js';
import { getKathmanduTodayDateStr } from '../../lib/leaveHelpers.js';
import {
  canAccessOvertimeRequests,
  canCancelOvertimeRequest,
  formatOvertimeHours,
  isQuarterHourStep,
  resolveOvertimeError,
} from '../../lib/overtimeHelpers.js';
import type {
  OvertimeCompensation,
  OvertimeRequestItem,
  OvertimeRequestStatus,
} from '../../types/index.js';
import { Alert, AlertDescription } from '../../components/ui/alert.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog.js';
import { Input } from '../../components/ui/input.js';
import { Label } from '../../components/ui/label.js';
import { Select } from '../../components/ui/select.js';
import { ConfirmationModal } from '../../components/common/ConfirmationModal.js';
import { DataTable, type DataTableColumn } from '../../components/common/DataTable.js';
import { StatusChip } from '../../components/common/StatusChip.js';
import { PillTabs } from '../../components/common/PillTabs.js';
import { ActionButtons, type ActionButtonItem } from '../../components/common/ActionButtons.js';
import { EmptyState } from '../../components/common/EmptyState.js';

export function MyOvertimePage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const ktmToday = useMemo(() => getKathmanduTodayDateStr(), []);
  const canUseOvertime = canAccessOvertimeRequests(user?.systemRole);

  // All hooks declared unconditionally before any early returns
  const [workDate, setWorkDate] = useState<string>(ktmToday);
  const [hoursInput, setHoursInput] = useState<string>('1');
  const [compensation, setCompensation] = useState<OvertimeCompensation>('paid');
  const [reason, setReason] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<OvertimeRequestStatus | 'all'>('all');
  const [limit, setLimit] = useState<number>(50);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [cancellingRequest, setCancellingRequest] = useState<OvertimeRequestItem | null>(null);
  const [viewingRequest, setViewingRequest] = useState<OvertimeRequestItem | null>(null);

  const myOvertimeQuery = useQuery({
    queryKey: ['overtime', 'requests', 'my', statusFilter, limit],
    queryFn: () =>
      fetchMyOvertimeRequests({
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

  const createMutation = useMutation({
    mutationFn: (payload: CreateOvertimeRequestPayload) => createOvertimeRequest(payload),
    onSuccess: () => {
      setFormError(null);
      setReason('');
      queryClient.invalidateQueries({ queryKey: ['overtime'] });
      showSuccess(t('overtime.my.submitSuccess'));
    },
    onError: (err) => {
      const resolved = resolveOvertimeError(err);
      setFormError(t(resolved.messageKey, resolved.defaultMessage));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => cancelOvertimeRequest(id),
    onSuccess: () => {
      setActionError(null);
      setCancellingRequest(null);
      queryClient.invalidateQueries({ queryKey: ['overtime'] });
      showSuccess(t('overtime.my.cancelSuccess'));
    },
    onError: (err) => {
      const resolved = resolveOvertimeError(err);
      setActionError(t(resolved.messageKey, resolved.defaultMessage));
      setCancellingRequest(null);
    },
  });

  if (!canUseOvertime) {
    return (
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold tracking-tight flex items-center gap-2">
            <Clock className="h-6 w-6 text-primary shrink-0" />
            <span>{t('overtime.my.title')}</span>
          </h1>
          <p className="text-sm text-muted-foreground">{t('overtime.my.subtitle')}</p>
        </div>

        <EmptyState
          icon={<Info className="h-5 w-5" />}
          title={t('overtime.my.viewerTitle')}
          description={t('overtime.my.viewerDesc')}
        />
      </div>
    );
  }

  const policy = myOvertimeQuery.data?.policy;
  const hasProfile = myOvertimeQuery.data?.hasProfile ?? true;
  const hasEligibleApprover = myOvertimeQuery.data?.hasEligibleApprover ?? true;
  const items = myOvertimeQuery.data?.items ?? [];
  const total = myOvertimeQuery.data?.total ?? 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const parsedHours = Number(hoursInput);
    if (!Number.isFinite(parsedHours) || parsedHours <= 0 || !isQuarterHourStep(parsedHours)) {
      setFormError(t('overtime.errors.validation'));
      return;
    }
    if (policy && parsedHours > policy.dailyMaxHours) {
      setFormError(t('overtime.errors.dailyLimitExceeded'));
      return;
    }

    createMutation.mutate({
      workDate,
      hours: parsedHours,
      compensation,
      reason: reason.trim(),
    });
  };

  const tabItems: Array<{ value: OvertimeRequestStatus | 'all'; label: string }> = [
    { value: 'all', label: t('overtime.my.filterAll') },
    { value: 'pending', label: t('overtime.status.pending') },
    { value: 'approved', label: t('overtime.status.approved') },
    { value: 'rejected', label: t('overtime.status.rejected') },
    { value: 'cancelled', label: t('overtime.status.cancelled') },
  ];

  const columns: DataTableColumn<OvertimeRequestItem>[] = [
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
          <div className="font-mono font-bold">{formatOvertimeHours(req.hours)}h</div>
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
      key: 'compensation',
      header: t('overtime.my.compensationLabel'),
      render: (req) => (
        <Badge variant="secondary" className="text-xs">
          {t(`overtime.compensation.${req.compensation}`)}
        </Badge>
      ),
    },
    {
      key: 'reason',
      header: t('overtime.my.reason'),
      render: (req) => (
        <p className="max-w-xs truncate text-xs text-muted-foreground" title={req.reason}>
          {req.reason}
        </p>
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
        const canCancel = canCancelOvertimeRequest(req, ktmToday);
        const actions: ActionButtonItem[] = [
          {
            key: 'view',
            label: t('ui.actions.viewDetails', { defaultValue: 'View details' }),
            variant: 'view',
            icon: <Eye className="h-4 w-4" />,
            onClick: () => setViewingRequest(req),
          },
          ...(canCancel
            ? [
                {
                  key: 'cancel',
                  label: t('overtime.my.cancelButton'),
                  variant: 'reject' as const,
                  icon: <XCircle className="h-4 w-4" />,
                  onClick: () => setCancellingRequest(req),
                  disabled: cancelMutation.isPending,
                },
              ]
            : []),
        ];
        return <ActionButtons actions={actions} />;
      },
    },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold tracking-tight flex items-center gap-2">
          <Clock className="h-6 w-6 text-primary shrink-0" />
          <span>{t('overtime.my.title')}</span>
        </h1>
        <p className="text-sm text-muted-foreground">{t('overtime.my.subtitle')}</p>
      </div>

      {successBanner && (
        <Alert className="border-imac-approve/40 bg-imac-approve/10 text-foreground">
          <CheckCircle2 className="h-4 w-4 text-imac-approve" />
          <AlertDescription>{successBanner}</AlertDescription>
        </Alert>
      )}

      {actionError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}

      {myOvertimeQuery.isError && (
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
                const resolved = resolveOvertimeError(myOvertimeQuery.error);
                return t(resolved.messageKey, resolved.defaultMessage);
              })()}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => myOvertimeQuery.refetch()}
              className="gap-1.5"
            >
              <RefreshCw className="h-4 w-4" />
              {t('common.retry')}
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Request Form or No Profile Notice */}
      {!myOvertimeQuery.isLoading && !hasProfile ? (
        <EmptyState
          icon={<Info className="h-5 w-5" />}
          title={t('overtime.my.noProfileTitle')}
          description={t('overtime.my.noProfileDesc')}
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-extrabold">{t('overtime.my.formTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Alert className="border-imac-view/40 bg-imac-view/10 text-foreground">
              <Info className="h-4 w-4 text-imac-view" />
              <AlertDescription className="space-y-1">
                <div>{t('overtime.my.compensationNotice')}</div>
                {policy && (
                  <div className="text-xs opacity-90">
                    {t('overtime.my.policyLimits', {
                      daily: formatOvertimeHours(policy.dailyMaxHours),
                      weekly: formatOvertimeHours(policy.weeklyMaxHours),
                      past: policy.maxDaysPast,
                      ahead: policy.maxDaysAhead,
                    })}
                  </div>
                )}
              </AlertDescription>
            </Alert>

            {!myOvertimeQuery.isLoading && hasProfile && !hasEligibleApprover && (
              <Alert className="border-imac-pending/40 bg-imac-pending/10 text-foreground">
                <AlertTriangle className="h-4 w-4 text-imac-pending" />
                <AlertDescription>{t('overtime.my.noApproverWarning')}</AlertDescription>
              </Alert>
            )}

            {formError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="ot-work-date">{t('overtime.my.workDate')}</Label>
                  <Input
                    id="ot-work-date"
                    type="date"
                    value={workDate}
                    onChange={(e) => setWorkDate(e.target.value)}
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ot-hours">{t('overtime.my.hours')}</Label>
                  <Input
                    id="ot-hours"
                    type="number"
                    min="0.25"
                    max={policy?.dailyMaxHours ?? 24}
                    step="0.25"
                    value={hoursInput}
                    onChange={(e) => setHoursInput(e.target.value)}
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ot-compensation">{t('overtime.my.compensationLabel')}</Label>
                  <Select
                    id="ot-compensation"
                    value={compensation}
                    onChange={(e) => setCompensation(e.target.value as OvertimeCompensation)}
                  >
                    <option value="paid">{t('overtime.compensation.paid')}</option>
                    <option value="compensatory">{t('overtime.compensation.compensatory')}</option>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ot-reason">{t('overtime.my.reason')}</Label>
                <textarea
                  id="ot-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                  rows={3}
                  required
                  placeholder={t('overtime.my.reasonPlaceholder')}
                  className="w-full rounded-xl border border-input bg-card px-3 py-2 text-sm placeholder:text-muted-foreground"
                />
                <div className="text-xs text-muted-foreground text-right">
                  {t('overtime.my.reasonHint', { count: reason.length })}
                </div>
              </div>

              <div className="flex justify-end">
                <Button
                  type="submit"
                  disabled={createMutation.isPending || reason.trim().length === 0}
                  className="gap-1.5 w-full sm:w-auto rounded-full"
                >
                  <Send className="h-4 w-4" />
                  {createMutation.isPending ? t('overtime.my.submitting') : t('overtime.my.submit')}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* My Requests List */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h2 className="text-base font-extrabold text-foreground">
            {t('overtime.my.requestsTitle')}
          </h2>
          <PillTabs
            items={tabItems}
            value={statusFilter}
            onChange={setStatusFilter}
            ariaLabel={t('overtime.approvals.filterLabel')}
          />
        </div>

        {myOvertimeQuery.isLoading ? (
          <Card>
            <CardContent className="flex items-center justify-center py-8 text-muted-foreground">
              <RefreshCw className="h-4 w-4 animate-spin mr-2" />
              <span className="text-sm">{t('common.loading')}</span>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            <DataTable
              testId="my-overtime-table"
              columns={columns}
              data={items}
              getRowKey={(r) => r.id}
              emptyState={
                <EmptyState
                  icon={<Clock className="h-5 w-5" />}
                  title={t('overtime.my.requestsTitle')}
                  description={t('overtime.my.requestsEmpty')}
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
      </div>

      {/* View Request Details Dialog */}
      <Dialog
        open={Boolean(viewingRequest)}
        onOpenChange={(open) => {
          if (!open) setViewingRequest(null);
        }}
      >
        <DialogContent onClose={() => setViewingRequest(null)}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 flex-wrap">
              <span>{viewingRequest?.workDate}</span>
              {viewingRequest && (
                <StatusChip
                  status={viewingRequest.status}
                  label={t(`overtime.status.${viewingRequest.status}`)}
                />
              )}
            </DialogTitle>
            <DialogDescription>
              {viewingRequest &&
                `${formatOvertimeHours(viewingRequest.hours)}h · ${t(`overtime.compensation.${viewingRequest.compensation}`)}`}
            </DialogDescription>
          </DialogHeader>

          {viewingRequest && (
            <div className="space-y-3">
              <div className="rounded-xl border border-imac-border bg-muted/30 p-3 text-sm whitespace-pre-wrap break-words">
                {viewingRequest.reason}
              </div>
              <div className="text-xs text-muted-foreground">
                {t('overtime.my.loggedComparison', {
                  workLog: formatOvertimeHours(viewingRequest.workLogHours ?? 0),
                  timeLog: formatOvertimeHours(viewingRequest.timeLogHours ?? 0),
                })}
              </div>
              {(viewingRequest.decidedByUser || viewingRequest.decisionNote) && (
                <div className="text-xs text-muted-foreground border-t pt-3 space-y-1">
                  {viewingRequest.decidedByUser && (
                    <div>
                      {t('overtime.my.decidedBy', { name: viewingRequest.decidedByUser.displayName })}
                    </div>
                  )}
                  {viewingRequest.decisionNote && (
                    <div className="break-words">
                      <span className="font-bold">{t('overtime.my.decisionNoteLabel')}: </span>
                      {viewingRequest.decisionNote}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmationModal
        open={Boolean(cancellingRequest)}
        onOpenChange={(open) => {
          if (!open) setCancellingRequest(null);
        }}
        onConfirm={() => {
          if (cancellingRequest) {
            cancelMutation.mutate(cancellingRequest.id);
          }
        }}
        title={t('overtime.my.cancelTitle')}
        description={
          cancellingRequest?.status === 'approved'
            ? t('overtime.my.cancelApprovedDesc')
            : t('overtime.my.cancelPendingDesc')
        }
        confirmLabel={t('overtime.my.cancelButton')}
        cancelLabel={t('common.close')}
        variant="destructive"
        isLoading={cancelMutation.isPending}
      />
    </div>
  );
}
