import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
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
import { Input } from '../../components/ui/input.js';
import { Label } from '../../components/ui/label.js';
import { Select } from '../../components/ui/select.js';
import { ConfirmationModal } from '../../components/common/ConfirmationModal.js';

function statusBadgeVariant(
  status: OvertimeRequestStatus
): 'default' | 'secondary' | 'destructive' | 'outline' {
  switch (status) {
    case 'approved':
      return 'default';
    case 'rejected':
      return 'destructive';
    case 'cancelled':
      return 'outline';
    case 'pending':
    default:
      return 'secondary';
  }
}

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
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Clock className="h-6 w-6 text-primary shrink-0" />
            <span>{t('overtime.my.title')}</span>
          </h1>
          <p className="text-sm text-muted-foreground">{t('overtime.my.subtitle')}</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Info className="h-5 w-5 text-muted-foreground" />
              {t('overtime.my.viewerTitle')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">{t('overtime.my.viewerDesc')}</p>
          </CardContent>
        </Card>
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

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
          <Clock className="h-6 w-6 text-primary shrink-0" />
          <span>{t('overtime.my.title')}</span>
        </h1>
        <p className="text-sm text-muted-foreground">{t('overtime.my.subtitle')}</p>
      </div>

      {successBanner && (
        <Alert className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4" />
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
              <CardTitle className="text-base font-semibold">{t('common.error')}</CardTitle>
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
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Info className="h-5 w-5 text-muted-foreground" />
              {t('overtime.my.noProfileTitle')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">{t('overtime.my.noProfileDesc')}</p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-semibold">{t('overtime.my.formTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Alert className="border-blue-500/40 bg-blue-500/10 text-blue-800 dark:text-blue-300">
              <Info className="h-4 w-4" />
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
              <Alert className="border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4" />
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
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <div className="text-xs text-muted-foreground text-right">
                  {t('overtime.my.reasonHint', { count: reason.length })}
                </div>
              </div>

              <div className="flex justify-end">
                <Button
                  type="submit"
                  disabled={createMutation.isPending || reason.trim().length === 0}
                  className="gap-1.5 w-full sm:w-auto"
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
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 space-y-0">
          <CardTitle className="text-base font-semibold">{t('overtime.my.requestsTitle')}</CardTitle>
          <Select
            aria-label={t('overtime.approvals.filterLabel')}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as OvertimeRequestStatus | 'all')}
            className="w-full sm:w-44"
          >
            <option value="all">{t('overtime.my.filterAll')}</option>
            <option value="pending">{t('overtime.status.pending')}</option>
            <option value="approved">{t('overtime.status.approved')}</option>
            <option value="rejected">{t('overtime.status.rejected')}</option>
            <option value="cancelled">{t('overtime.status.cancelled')}</option>
          </Select>
        </CardHeader>
        <CardContent>
          {myOvertimeQuery.isLoading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <RefreshCw className="h-4 w-4 animate-spin mr-2" />
              <span className="text-sm">{t('common.loading')}</span>
            </div>
          ) : items.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">
              {t('overtime.my.requestsEmpty')}
            </p>
          ) : (
            <div className="space-y-3">
              {items.map((req) => {
                const canCancel = canCancelOvertimeRequest(req, ktmToday);
                return (
                  <div key={req.id} className="rounded-lg border p-4 space-y-2 bg-card">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-semibold">{req.workDate}</span>
                        <Badge variant="outline" className="font-mono text-xs">
                          {formatOvertimeHours(req.hours)}h
                        </Badge>
                        <Badge variant="secondary" className="text-xs">
                          {t(`overtime.compensation.${req.compensation}`)}
                        </Badge>
                        <Badge variant={statusBadgeVariant(req.status)}>
                          {t(`overtime.status.${req.status}`)}
                        </Badge>
                      </div>

                      <div className="text-xs text-muted-foreground">
                        {t('overtime.my.loggedComparison', {
                          workLog: formatOvertimeHours(req.workLogHours ?? 0),
                          timeLog: formatOvertimeHours(req.timeLogHours ?? 0),
                        })}
                      </div>
                    </div>

                    <p className="text-sm text-foreground whitespace-pre-wrap break-words">
                      {req.reason}
                    </p>

                    {(req.decidedByUser || req.decisionNote) && (
                      <div className="text-xs text-muted-foreground border-t pt-2 space-y-0.5">
                        {req.decidedByUser && (
                          <div>
                            {t('overtime.my.decidedBy', { name: req.decidedByUser.displayName })}
                          </div>
                        )}
                        {req.decisionNote && (
                          <div className="break-words">
                            <span className="font-medium">{t('overtime.my.decisionNoteLabel')}: </span>
                            {req.decisionNote}
                          </div>
                        )}
                      </div>
                    )}

                    {canCancel && (
                      <div className="flex justify-end pt-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setCancellingRequest(req)}
                          disabled={cancelMutation.isPending}
                          className="gap-1.5 text-destructive hover:text-destructive"
                        >
                          <XCircle className="h-4 w-4" />
                          {t('overtime.my.cancelButton')}
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}

              {items.length < total && (
                <div className="flex justify-center pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setLimit((prev) => Math.min(100, prev + 50))}
                  >
                    {t('overtime.my.loadMore')}
                  </Button>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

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
