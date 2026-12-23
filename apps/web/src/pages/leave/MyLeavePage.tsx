import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Eye,
  FileWarning,
  Info,
  Paperclip,
  RefreshCw,
  Send,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';
import {
  cancelLeaveRequest,
  createLeaveRequest,
  fetchActiveLeaveTypes,
  fetchMyLeaveBalances,
  fetchMyLeaveRequests,
  fetchPublicHolidays,
  type CreateLeaveRequestPayload,
} from '../../api/leave.js';
import { uploadAttachment } from '../../api/attachments.js';
import {
  canAccessLeaveRequests,
  canCancelLeaveRequest,
  estimateLeaveRequestDays,
  formatLeaveDays,
  getCurrentKathmanduYear,
  getKathmanduTodayDateStr,
  resolveLeaveRequestError,
} from '../../lib/leaveHelpers.js';
import {
  canUploadToLeaveRequest,
  formatFileSizeBytes,
  resolveAttachmentError,
  shouldShowLeaveDocumentSlot,
  validateClientAttachmentSelection,
} from '../../lib/attachmentHelpers.js';
import type { LeaveRequestItem, LeaveRequestStatus } from '../../types/index.js';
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
import { AttachmentsSection } from '../../components/common/AttachmentsSection.js';
import { DataTable, type DataTableColumn } from '../../components/common/DataTable.js';
import { StatusChip } from '../../components/common/StatusChip.js';
import { PillTabs } from '../../components/common/PillTabs.js';
import { ActionButtons, type ActionButtonItem } from '../../components/common/ActionButtons.js';
import { StatRing } from '../../components/common/StatRing.js';
import { EmptyState } from '../../components/common/EmptyState.js';

export function MyLeavePage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const ktmToday = useMemo(() => getKathmanduTodayDateStr(), []);
  const currentYear = useMemo(() => getCurrentKathmanduYear(), []);
  const canUseLeaveRequests = canAccessLeaveRequests(user?.systemRole);

  // All hooks declared unconditionally before any early returns
  const [leaveTypeId, setLeaveTypeId] = useState<string>('');
  const [startDate, setStartDate] = useState<string>(ktmToday);
  const [endDate, setEndDate] = useState<string>(ktmToday);
  const [startHalf, setStartHalf] = useState<boolean>(false);
  const [endHalf, setEndHalf] = useState<boolean>(false);
  const [reason, setReason] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<LeaveRequestStatus | 'all'>('all');
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [cancellingRequest, setCancellingRequest] = useState<LeaveRequestItem | null>(null);
  const [viewingRequest, setViewingRequest] = useState<LeaveRequestItem | null>(null);
  const [stagedDocument, setStagedDocument] = useState<File | null>(null);
  const documentInputRef = useRef<HTMLInputElement | null>(null);

  const balancesQuery = useQuery({
    queryKey: ['leave', 'balances', 'my', currentYear],
    queryFn: () => fetchMyLeaveBalances(currentYear),
    enabled: Boolean(user),
  });

  const holidaysQuery = useQuery({
    queryKey: ['leave', 'holidays', currentYear],
    queryFn: () => fetchPublicHolidays(currentYear),
    enabled: Boolean(user && canUseLeaveRequests),
  });

  const leaveTypesQuery = useQuery({
    queryKey: ['leave', 'types', 'active'],
    queryFn: fetchActiveLeaveTypes,
    enabled: Boolean(user && canUseLeaveRequests),
  });

  const myRequestsQuery = useQuery({
    queryKey: ['leave', 'requests', 'my', statusFilter],
    queryFn: () =>
      fetchMyLeaveRequests(statusFilter === 'all' ? undefined : { status: statusFilter }),
    enabled: Boolean(user && canUseLeaveRequests),
  });

  const activeLeaveTypes = leaveTypesQuery.data ?? [];

  const selectedLeaveType = useMemo(
    () => activeLeaveTypes.find((lt) => lt.id === leaveTypeId) ?? null,
    [activeLeaveTypes, leaveTypeId]
  );

  // Default leave type selection when active types load
  useEffect(() => {
    if (!leaveTypeId && activeLeaveTypes.length > 0) {
      setLeaveTypeId(activeLeaveTypes[0]!.id);
    }
  }, [activeLeaveTypes, leaveTypeId]);

  // Reset half-day flags if the selected leave type disallows half days
  useEffect(() => {
    if (selectedLeaveType && !selectedLeaveType.allowsHalfDay) {
      setStartHalf(false);
      setEndHalf(false);
    }
  }, [selectedLeaveType]);

  const showSuccess = (msg: string) => {
    setSuccessBanner(msg);
    setTimeout(() => setSuccessBanner(null), 5000);
  };

  const createMutation = useMutation({
    mutationFn: async (payload: CreateLeaveRequestPayload & { file?: File | null }) => {
      const { file, ...requestPayload } = payload;
      const created = await createLeaveRequest(requestPayload);
      let attachmentFailed = false;
      if (file) {
        try {
          await uploadAttachment('leave_request', created.id, file);
        } catch (uploadErr) {
          attachmentFailed = true;
          const resolvedUpload = resolveAttachmentError(uploadErr);
          setActionError(
            `${t('leave.my.documentUploadFailedWarning')} (${t(
              resolvedUpload.messageKey,
              resolvedUpload.defaultMessage
            )})`
          );
        }
      }
      return { created, attachmentFailed };
    },
    onSuccess: ({ attachmentFailed }) => {
      setFormError(null);
      setReason('');
      setStartHalf(false);
      setEndHalf(false);
      setStagedDocument(null);
      if (documentInputRef.current) {
        documentInputRef.current.value = '';
      }
      if (!attachmentFailed) {
        setActionError(null);
      }
      queryClient.invalidateQueries({ queryKey: ['leave'] });
      queryClient.invalidateQueries({ queryKey: ['attachments'] });
      showSuccess(t('leave.my.submitSuccess'));
    },
    onError: (err) => {
      const resolved = resolveLeaveRequestError(err);
      setFormError(t(resolved.messageKey, resolved.defaultMessage));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => cancelLeaveRequest(id),
    onSuccess: () => {
      setActionError(null);
      setCancellingRequest(null);
      queryClient.invalidateQueries({ queryKey: ['leave'] });
      showSuccess(t('leave.my.cancelSuccess'));
    },
    onError: (err) => {
      const resolved = resolveLeaveRequestError(err);
      setActionError(t(resolved.messageKey, resolved.defaultMessage));
      setCancellingRequest(null);
    },
  });

  const workingDaysPerWeek = myRequestsQuery.data?.workingDaysPerWeek ?? 5;
  const holidays = holidaysQuery.data?.items ?? [];

  const estimatedDays = useMemo(() => {
    if (!selectedLeaveType) return null;
    return estimateLeaveRequestDays({
      startDate,
      endDate,
      startHalf,
      endHalf,
      allowsHalfDay: selectedLeaveType.allowsHalfDay,
      workingDaysPerWeek,
      holidays,
    });
  }, [
    selectedLeaveType,
    startDate,
    endDate,
    startHalf,
    endHalf,
    workingDaysPerWeek,
    holidays,
  ]);

  if (!canUseLeaveRequests) {
    return (
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold tracking-tight flex items-center gap-2">
            <CalendarDays className="h-6 w-6 text-primary shrink-0" />
            <span>{t('leave.my.title')}</span>
          </h1>
          <p className="text-sm text-muted-foreground">{t('leave.my.subtitle')}</p>
        </div>

        <EmptyState
          icon={<Info className="h-5 w-5" />}
          title={t('leave.my.viewerTitle')}
          description={t('leave.my.viewerDesc')}
        />
      </div>
    );
  }

  const hasProfile = myRequestsQuery.data?.hasProfile ?? true;
  const hasEligibleApprover = myRequestsQuery.data?.hasEligibleApprover ?? true;
  const isInitialError =
    balancesQuery.isError || leaveTypesQuery.isError || myRequestsQuery.isError;
  const primaryLoadError =
    balancesQuery.error ?? leaveTypesQuery.error ?? myRequestsQuery.error;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!leaveTypeId) return;

    if (estimatedDays && !estimatedDays.valid) {
      setFormError(t(estimatedDays.reasonKey));
      return;
    }

    createMutation.mutate({
      leaveTypeId,
      startDate,
      endDate,
      startHalf,
      endHalf,
      reason: reason.trim(),
      file: stagedDocument,
    });
  };

  const handleDocumentSelection = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setFormError(null);
    if (!file) {
      setStagedDocument(null);
      return;
    }
    const check = validateClientAttachmentSelection(file.name, file.size);
    if (!check.valid) {
      setFormError(t(check.messageKey, { defaultValue: check.defaultMessage, ...(check.params ?? {}) }));
      setStagedDocument(null);
      e.target.value = '';
      return;
    }
    setStagedDocument(file);
  };

  const tabItems: Array<{ value: LeaveRequestStatus | 'all'; label: string }> = [
    { value: 'all', label: t('leave.my.filterAll') },
    { value: 'pending', label: t('leave.status.pending') },
    { value: 'approved', label: t('leave.status.approved') },
    { value: 'rejected', label: t('leave.status.rejected') },
    { value: 'cancelled', label: t('leave.status.cancelled') },
  ];

  const myRequests = myRequestsQuery.data?.items ?? [];

  const columns: DataTableColumn<LeaveRequestItem>[] = [
    {
      key: 'type',
      header: t('leave.my.leaveType'),
      render: (req) => {
        const needsDoc =
          req.leaveType?.requiresDocumentAfterDays !== null &&
          req.leaveType?.requiresDocumentAfterDays !== undefined &&
          req.days > req.leaveType.requiresDocumentAfterDays;
        return (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" className="font-mono text-xs">
                {req.leaveType?.code ?? 'LEAVE'}
              </Badge>
              <span className="font-bold text-foreground">
                {req.leaveType?.name ?? ''}
              </span>
            </div>
            {needsDoc && (
              <span className="inline-block text-[11px] font-semibold text-imac-pending">
                {t('leave.my.documentNoticeBadge', {
                  days: req.leaveType!.requiresDocumentAfterDays,
                })}
              </span>
            )}
          </div>
        );
      },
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
      key: 'reason',
      header: t('leave.my.reason'),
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
        <StatusChip status={req.status} label={t(`leave.status.${req.status}`)} />
      ),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'right',
      render: (req) => {
        const canCancel = canCancelLeaveRequest(req, ktmToday);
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
                  label: t('leave.my.cancelButton'),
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
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1 min-w-0">
          <h1 className="text-2xl font-extrabold tracking-tight flex items-center gap-2">
            <CalendarDays className="h-6 w-6 text-primary shrink-0" />
            <span className="truncate">{t('leave.my.title')}</span>
          </h1>
          <p className="text-sm text-muted-foreground">{t('leave.my.subtitle')}</p>
        </div>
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

      {/* Error Card Pattern */}
      {isInitialError && (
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
                const resolved = resolveLeaveRequestError(primaryLoadError);
                return t(resolved.messageKey, resolved.defaultMessage);
              })()}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                balancesQuery.refetch();
                leaveTypesQuery.refetch();
                myRequestsQuery.refetch();
              }}
              className="gap-1.5"
            >
              <RefreshCw className="h-4 w-4" />
              {t('common.retry')}
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Leave Balances */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base font-extrabold">
            {t('leave.my.balancesTitle', { year: currentYear })}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {balancesQuery.isLoading ? (
            <div className="flex items-center justify-center py-6 text-muted-foreground">
              <RefreshCw className="h-4 w-4 animate-spin mr-2" />
              <span className="text-sm">{t('common.loading')}</span>
            </div>
          ) : (balancesQuery.data?.items.length ?? 0) === 0 ? (
            <EmptyState
              icon={<CalendarDays className="h-5 w-5" />}
              title={t('leave.my.balancesTitle', { year: currentYear })}
              description={t('leave.my.balancesEmpty', { year: currentYear })}
              className="border-dashed shadow-none py-6"
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {balancesQuery.data!.items.map((bal) => {
                const isNeg = bal.remaining < 0;
                const totalPool = bal.allocated + bal.adjusted;
                const usedPct = totalPool > 0 ? (bal.used / totalPool) * 100 : 0;
                return (
                  <div
                    key={bal.id}
                    className="rounded-[var(--imac-card-radius,8px)] border border-[color:var(--imac-card-border,var(--imac-border))] p-4 bg-card shadow-imac flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm truncate">
                        {bal.leaveType?.name ?? bal.leaveTypeId}
                      </span>
                      <Badge variant="outline" className="font-mono text-xs shrink-0">
                        {bal.leaveType?.code ?? 'LEAVE'}
                      </Badge>
                    </div>

                    <StatRing
                      valueText={`${formatLeaveDays(bal.remaining)}d`}
                      label={t('leave.my.remaining')}
                      percent={usedPct}
                      tone={isNeg ? 'reject' : 'teal'}
                      className="border-0 shadow-none p-1"
                    />

                    {isNeg && (
                      <div className="text-center">
                        <Badge variant="destructive" className="text-[10px]">
                          {t('leave.my.negativeBalanceNote')}
                        </Badge>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-1 pt-2 border-t text-[11px] text-muted-foreground text-center">
                      <div>
                        <div>{t('leave.my.allocated')}</div>
                        <div className="font-mono font-bold text-foreground">{formatLeaveDays(bal.allocated)}d</div>
                      </div>
                      <div>
                        <div>{t('leave.my.adjusted')}</div>
                        <div className="font-mono font-bold text-foreground">{formatLeaveDays(bal.adjusted)}d</div>
                      </div>
                      <div>
                        <div>{t('leave.my.used')}</div>
                        <div className="font-mono font-bold text-foreground">{formatLeaveDays(bal.used)}d</div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Request Form or No Profile Notice (Amendment E) */}
      {!myRequestsQuery.isLoading && !hasProfile ? (
        <EmptyState
          icon={<Info className="h-5 w-5" />}
          title={t('leave.my.noProfileTitle')}
          description={t('leave.my.noProfileDesc')}
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-extrabold">{t('leave.my.formTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            {!myRequestsQuery.isLoading && hasProfile && !hasEligibleApprover && (
              <Alert className="mb-4 border-imac-pending/40 bg-imac-pending/10 text-foreground">
                <AlertTriangle className="h-4 w-4 text-imac-pending" />
                <AlertDescription>{t('leave.my.noApproverWarning')}</AlertDescription>
              </Alert>
            )}

            {formError && (
              <Alert variant="destructive" className="mb-4">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}

            {leaveTypesQuery.isLoading ? (
              <div className="flex items-center py-4 text-muted-foreground">
                <RefreshCw className="h-4 w-4 animate-spin mr-2" />
                <span className="text-sm">{t('common.loading')}</span>
              </div>
            ) : activeLeaveTypes.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('leave.my.noActiveTypes')}</p>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="leave-type-select">{t('leave.my.leaveType')}</Label>
                    <Select
                      id="leave-type-select"
                      value={leaveTypeId}
                      onChange={(e) => setLeaveTypeId(e.target.value)}
                      required
                    >
                      <option value="">{t('leave.my.selectLeaveType')}</option>
                      {activeLeaveTypes.map((lt) => (
                        <option key={lt.id} value={lt.id}>
                          {lt.code} — {lt.name}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="leave-start-date">{t('leave.my.startDate')}</Label>
                    <Input
                      id="leave-start-date"
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      required
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="leave-end-date">{t('leave.my.endDate')}</Label>
                    <Input
                      id="leave-end-date"
                      type="date"
                      value={endDate}
                      min={startDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      required
                    />
                  </div>
                </div>

                {/* Half-day toggles */}
                <div className="space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6">
                    <label className="flex items-center gap-2 text-sm cursor-pointer">
                      <input
                        type="checkbox"
                        checked={startHalf}
                        disabled={!selectedLeaveType?.allowsHalfDay}
                        onChange={(e) => setStartHalf(e.target.checked)}
                        className="rounded border-input"
                      />
                      <span className={!selectedLeaveType?.allowsHalfDay ? 'text-muted-foreground' : ''}>
                        {t('leave.my.startHalf')}
                      </span>
                    </label>

                    <label className="flex items-center gap-2 text-sm cursor-pointer">
                      <input
                        type="checkbox"
                        checked={endHalf}
                        disabled={!selectedLeaveType?.allowsHalfDay}
                        onChange={(e) => setEndHalf(e.target.checked)}
                        className="rounded border-input"
                      />
                      <span className={!selectedLeaveType?.allowsHalfDay ? 'text-muted-foreground' : ''}>
                        {t('leave.my.endHalf')}
                      </span>
                    </label>
                  </div>

                  {selectedLeaveType && !selectedLeaveType.allowsHalfDay && (
                    <p className="text-xs text-muted-foreground">{t('leave.my.halfDayDisallowed')}</p>
                  )}
                </div>

                {/* Document requirement notice & upload slot */}
                {shouldShowLeaveDocumentSlot(selectedLeaveType) && selectedLeaveType && (
                  <div className="space-y-2 rounded-xl border border-imac-view/40 bg-imac-view/10 p-3">
                    <div className="flex items-start gap-2 text-xs text-foreground">
                      <FileWarning className="h-4 w-4 shrink-0 mt-0.5 text-imac-view" />
                      <span>
                        {t('leave.my.documentNotice', {
                          code: selectedLeaveType.code,
                          days: selectedLeaveType.requiresDocumentAfterDays,
                        })}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="leave-supporting-doc" className="text-xs font-medium">
                        {t('leave.my.documentUploadLabel')}
                      </Label>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={documentInputRef}
                          id="leave-supporting-doc"
                          type="file"
                          accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.pptx"
                          onChange={handleDocumentSelection}
                          disabled={createMutation.isPending}
                          className="text-xs file:mr-3 file:rounded-full file:border file:border-imac-border file:bg-card file:px-3 file:py-1 file:text-xs file:font-bold"
                        />
                        {stagedDocument && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setStagedDocument(null);
                              if (documentInputRef.current) {
                                documentInputRef.current.value = '';
                              }
                            }}
                            className="h-7 px-2 text-xs"
                          >
                            {t('leave.my.documentClear')}
                          </Button>
                        )}
                      </div>
                      {stagedDocument && (
                        <p className="text-xs text-foreground flex items-center gap-1.5 break-all">
                          <Paperclip className="h-3.5 w-3.5 shrink-0 text-primary" />
                          <span>
                            {t('leave.my.documentSelected', {
                              name: `${stagedDocument.name} (${formatFileSizeBytes(stagedDocument.size)})`,
                            })}
                          </span>
                        </p>
                      )}
                      <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-imac-pending" />
                        <span>{t('attachments.noVirusScanNotice')}</span>
                      </p>
                    </div>
                  </div>
                )}

                {/* Estimated working days preview */}
                {estimatedDays && (
                  <div className="text-sm">
                    {estimatedDays.valid ? (
                      <span className="font-bold text-foreground">
                        {t('leave.my.estimatedDays', {
                          days: formatLeaveDays(estimatedDays.days),
                        })}
                      </span>
                    ) : (
                      <span className="text-destructive text-xs">
                        {t(estimatedDays.reasonKey)}
                      </span>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="leave-reason">{t('leave.my.reason')}</Label>
                  <textarea
                    id="leave-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={500}
                    rows={3}
                    required
                    placeholder={t('leave.my.reasonPlaceholder')}
                    className="w-full rounded-xl border border-input bg-card px-3 py-2 text-sm placeholder:text-muted-foreground"
                  />
                  <div className="text-xs text-muted-foreground text-right">
                    {t('leave.my.reasonHint', { count: reason.length })}
                  </div>
                </div>

                <div className="flex justify-end">
                  <Button
                    type="submit"
                    disabled={createMutation.isPending || !leaveTypeId || reason.trim().length === 0}
                    className="gap-1.5 w-full sm:w-auto rounded-full"
                  >
                    <Send className="h-4 w-4" />
                    {createMutation.isPending ? t('leave.my.submitting') : t('leave.my.submit')}
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
      )}

      {/* My Leave Requests Table */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h2 className="text-base font-extrabold text-foreground">
            {t('leave.my.requestsTitle')}
          </h2>
          <PillTabs
            items={tabItems}
            value={statusFilter}
            onChange={setStatusFilter}
            ariaLabel={t('leave.approvals.filterLabel')}
          />
        </div>

        {myRequestsQuery.isLoading ? (
          <Card>
            <CardContent className="flex items-center justify-center py-8 text-muted-foreground">
              <RefreshCw className="h-4 w-4 animate-spin mr-2" />
              <span className="text-sm">{t('common.loading')}</span>
            </CardContent>
          </Card>
        ) : (
          <DataTable
            testId="my-leave-table"
            columns={columns}
            data={myRequests}
            getRowKey={(r) => r.id}
            emptyState={
              <EmptyState
                icon={<CalendarDays className="h-5 w-5" />}
                title={t('leave.my.requestsTitle')}
                description={t('leave.my.requestsEmpty')}
              />
            }
          />
        )}
      </div>

      {/* View Request Details & Documents Dialog */}
      <Dialog
        open={Boolean(viewingRequest)}
        onOpenChange={(open) => {
          if (!open) setViewingRequest(null);
        }}
      >
        <DialogContent onClose={() => setViewingRequest(null)} className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 flex-wrap">
              <span>{viewingRequest?.leaveType?.name ?? t('leave.my.requestsTitle')}</span>
              {viewingRequest && (
                <StatusChip
                  status={viewingRequest.status}
                  label={t(`leave.status.${viewingRequest.status}`)}
                />
              )}
            </DialogTitle>
            <DialogDescription>
              {viewingRequest &&
                `${viewingRequest.startDate} – ${viewingRequest.endDate} (${formatLeaveDays(viewingRequest.days)}d)`}
            </DialogDescription>
          </DialogHeader>

          {viewingRequest && (
            <div className="space-y-4">
              <div className="rounded-xl border border-imac-border bg-muted/30 p-3 text-sm whitespace-pre-wrap break-words">
                {viewingRequest.reason}
              </div>

              {(viewingRequest.decidedByUser || viewingRequest.decisionNote) && (
                <div className="text-xs text-muted-foreground space-y-1 border-t pt-3">
                  {viewingRequest.decidedByUser && (
                    <div>
                      {t('leave.my.decidedBy', { name: viewingRequest.decidedByUser.displayName })}
                    </div>
                  )}
                  {viewingRequest.decisionNote && (
                    <div className="break-words">
                      <span className="font-bold">{t('leave.my.decisionNoteLabel')}: </span>
                      {viewingRequest.decisionNote}
                    </div>
                  )}
                </div>
              )}

              <AttachmentsSection
                compact
                entityType="leave_request"
                entityId={viewingRequest.id}
                title={t('leave.my.documentsTitle')}
                canUpload={canUploadToLeaveRequest(viewingRequest, user?.id, user?.systemRole)}
                currentUserId={user?.id}
                systemRole={user?.systemRole}
                leaveStatus={viewingRequest.status}
                readOnlyNotice={
                  viewingRequest.status !== 'pending'
                    ? t('leave.my.documentsReadOnlyNotice')
                    : undefined
                }
              />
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
        title={t('leave.my.cancelTitle')}
        description={
          cancellingRequest?.status === 'approved'
            ? t('leave.my.cancelApprovedDesc')
            : t('leave.my.cancelPendingDesc')
        }
        confirmLabel={t('leave.my.cancelButton')}
        cancelLabel={t('common.close')}
        variant="destructive"
        isLoading={cancelMutation.isPending}
      />
    </div>
  );
}
