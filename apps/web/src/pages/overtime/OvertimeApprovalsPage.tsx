import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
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
import { Select } from '../../components/ui/select.js';
import { UnauthorizedPage } from '../errors/UnauthorizedPage.js';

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

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1 min-w-0">
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Clock className="h-6 w-6 text-primary shrink-0" />
            <span className="truncate">{t('overtime.approvals.title')}</span>
          </h1>
          <p className="text-sm text-muted-foreground">{t('overtime.approvals.subtitle')}</p>
        </div>

        <div className="flex items-center gap-2">
          <Label htmlFor="ot-approvals-status" className="text-xs text-muted-foreground">
            {t('overtime.approvals.filterLabel')}
          </Label>
          <Select
            id="ot-approvals-status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as OvertimeRequestStatus | 'all')}
            className="w-40"
          >
            <option value="pending">{t('overtime.status.pending')}</option>
            <option value="approved">{t('overtime.status.approved')}</option>
            <option value="rejected">{t('overtime.status.rejected')}</option>
            <option value="cancelled">{t('overtime.status.cancelled')}</option>
            <option value="all">{t('overtime.approvals.allStatuses')}</option>
          </Select>
        </div>
      </div>

      {successBanner && (
        <Alert className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4" />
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
              <CardTitle className="text-base font-semibold">{t('common.error')}</CardTitle>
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
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {statusFilter === 'pending'
              ? t('overtime.approvals.emptyPending')
              : t('overtime.approvals.emptyFiltered')}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {items.map((req) => {
            const isOwnRequest = req.employeeProfile?.userId === user?.id;
            return (
              <Card key={req.id}>
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm">
                          {req.employeeProfile?.user.displayName ?? ''}
                        </span>
                        {req.employeeProfile?.employeeCode && (
                          <span className="text-xs font-mono text-muted-foreground">
                            ({req.employeeProfile.employeeCode})
                          </span>
                        )}
                        <Badge variant="secondary" className="text-xs">
                          {t(`overtime.compensation.${req.compensation}`)}
                        </Badge>
                        <Badge variant={statusBadgeVariant(req.status)}>
                          {t(`overtime.status.${req.status}`)}
                        </Badge>
                      </div>
                      {req.employeeProfile?.department && (
                        <p className="text-xs text-muted-foreground">
                          {req.employeeProfile.department}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col sm:items-end gap-1">
                      <div className="flex items-center gap-2 text-sm font-mono">
                        <span>{req.workDate}</span>
                        <span className="font-semibold">({formatOvertimeHours(req.hours)}h)</span>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {t('overtime.my.loggedComparison', {
                          workLog: formatOvertimeHours(req.workLogHours ?? 0),
                          timeLog: formatOvertimeHours(req.timeLogHours ?? 0),
                        })}
                      </div>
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

                  {req.status === 'pending' && (
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      {req.canDecide ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openRejectDialog(req)}
                            className="gap-1.5 text-destructive hover:text-destructive"
                          >
                            <X className="h-4 w-4" />
                            {t('overtime.approvals.reject')}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => openApproveDialog(req)}
                            className="gap-1.5"
                          >
                            <Check className="h-4 w-4" />
                            {t('overtime.approvals.approve')}
                          </Button>
                        </>
                      ) : (
                        isOwnRequest && (
                          <span className="text-xs text-muted-foreground">
                            {t('overtime.approvals.ownRequestNote')}
                          </span>
                        )
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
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
