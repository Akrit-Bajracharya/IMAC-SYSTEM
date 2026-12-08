import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  Settings,
  Save,
  CheckCircle2,
  AlertCircle,
  Clock,
  ShieldCheck,
  Sliders,
  RefreshCw,
  Paperclip,
  HardDrive,
} from 'lucide-react';

import { useAuth } from '../../hooks/useAuth.js';
import { fetchSettings, updateSetting } from '../../api/settings.js';
import { fetchAttachmentOrphanReport } from '../../api/attachments.js';
import {
  resolveWorkLogErrorInfo,
  shouldHydrateSettings,
} from '../../lib/workLogReviewHelpers.js';
import { isQuarterHourStep } from '../../lib/overtimeHelpers.js';
import { resolveAttachmentError } from '../../lib/attachmentHelpers.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Label } from '../../components/ui/label.js';
import { Select } from '../../components/ui/select.js';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card.js';
import { Alert, AlertDescription } from '../../components/ui/alert.js';
import { Spinner } from '../../components/layout/Spinner.js';
import { UnauthorizedPage } from '../errors/UnauthorizedPage.js';
import type { AttachmentOrphanReport, SystemSettingItem } from '../../types/index.js';

// Stable module-level empty constant to prevent recreation in dependency arrays
const EMPTY_SETTINGS: SystemSettingItem[] = [];

export function WorkLogSettingsPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const isSystemAdmin = user?.systemRole === 'system_admin';

  // Form field states
  const [requiresApproval, setRequiresApproval] = useState<string>('true');
  const [mismatchHandling, setMismatchHandling] = useState<'block' | 'warn' | 'allow'>('warn');
  const [editWindowHours, setEditWindowHours] = useState<string>('24');
  const [otDailyMaxHours, setOtDailyMaxHours] = useState<string>('4');
  const [otWeeklyMaxHours, setOtWeeklyMaxHours] = useState<string>('12');
  const [otMaxDaysPast, setOtMaxDaysPast] = useState<string>('30');
  const [otMaxDaysAhead, setOtMaxDaysAhead] = useState<string>('7');
  const [attMaxSizeMb, setAttMaxSizeMb] = useState<string>('10');
  const [attMaxPerEntity, setAttMaxPerEntity] = useState<string>('10');
  const [orphanReport, setOrphanReport] = useState<AttachmentOrphanReport | null>(null);
  const [orphanError, setOrphanError] = useState<string | null>(null);
  const [orphanLoading, setOrphanLoading] = useState<boolean>(false);

  // Hydration and user modification tracking
  const [isHydrated, setIsHydrated] = useState<boolean>(false);
  const [isDirty, setIsDirty] = useState<boolean>(false);

  const [formError, setFormError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  // Fetch settings from API - query enabled only for system_admin
  const {
    data: settings = EMPTY_SETTINGS,
    isLoading,
    isSuccess,
    isError,
    refetch,
  } = useQuery<SystemSettingItem[]>({
    queryKey: ['admin', 'settings'],
    queryFn: fetchSettings,
    enabled: isSystemAdmin,
  });

  // Populate form state when settings load
  // Hydrates only once per load or when user has not edited (never overwrites typed input on background refetches)
  useEffect(() => {
    if (isSuccess && shouldHydrateSettings(isHydrated, isDirty)) {
      if (settings && settings.length > 0) {
        const approvalItem = settings.find((s) => s.key === 'worklog.requiresApproval');
        if (approvalItem) {
          setRequiresApproval(approvalItem.value === 'true' ? 'true' : 'false');
        }

        const mismatchItem = settings.find((s) => s.key === 'worklog.mismatchHandling');
        if (
          mismatchItem &&
          ['block', 'warn', 'allow'].includes(mismatchItem.value.toLowerCase())
        ) {
          setMismatchHandling(mismatchItem.value.toLowerCase() as 'block' | 'warn' | 'allow');
        }

        const windowItem = settings.find((s) => s.key === 'worklog.editWindowHours');
        if (windowItem) {
          setEditWindowHours(windowItem.value);
        }

        const otDailyItem = settings.find((s) => s.key === 'overtime.dailyMaxHours');
        if (otDailyItem) setOtDailyMaxHours(otDailyItem.value);

        const otWeeklyItem = settings.find((s) => s.key === 'overtime.weeklyMaxHours');
        if (otWeeklyItem) setOtWeeklyMaxHours(otWeeklyItem.value);

        const otPastItem = settings.find((s) => s.key === 'overtime.maxDaysPast');
        if (otPastItem) setOtMaxDaysPast(otPastItem.value);

        const otAheadItem = settings.find((s) => s.key === 'overtime.maxDaysAhead');
        if (otAheadItem) setOtMaxDaysAhead(otAheadItem.value);

        const attSizeItem = settings.find((s) => s.key === 'attachments.maxFileSizeMb');
        if (attSizeItem) setAttMaxSizeMb(attSizeItem.value);

        const attPerEntityItem = settings.find((s) => s.key === 'attachments.maxPerEntity');
        if (attPerEntityItem) setAttMaxPerEntity(attPerEntityItem.value);
      }
      setIsHydrated(true);
      setIsDirty(false);
    }
  }, [isSuccess, settings, isHydrated, isDirty]);

  // Save mutation
  const saveMutation = useMutation({
    mutationFn: async () => {
      // Validate editWindowHours: positive whole number > 0
      const trimmedHours = editWindowHours.trim();
      const numHours = parseInt(trimmedHours, 10);
      if (
        !/^\d+$/.test(trimmedHours) ||
        isNaN(numHours) ||
        numHours <= 0 ||
        numHours > 8760
      ) {
        throw new Error('invalid_edit_window');
      }

      const dailyNum = Number(otDailyMaxHours.trim());
      const weeklyNum = Number(otWeeklyMaxHours.trim());
      if (
        !Number.isFinite(dailyNum) ||
        dailyNum < 0.25 ||
        dailyNum > 24 ||
        !isQuarterHourStep(dailyNum) ||
        !Number.isFinite(weeklyNum) ||
        weeklyNum < 0.25 ||
        weeklyNum > 168 ||
        !isQuarterHourStep(weeklyNum)
      ) {
        throw new Error('invalid_overtime_hours');
      }
      if (Math.round(weeklyNum * 100) < Math.round(dailyNum * 100)) {
        throw new Error('weekly_below_daily');
      }

      const trimmedPast = otMaxDaysPast.trim();
      const trimmedAhead = otMaxDaysAhead.trim();
      const pastNum = parseInt(trimmedPast, 10);
      const aheadNum = parseInt(trimmedAhead, 10);
      if (
        !/^\d+$/.test(trimmedPast) ||
        !/^\d+$/.test(trimmedAhead) ||
        pastNum < 0 ||
        pastNum > 366 ||
        aheadNum < 0 ||
        aheadNum > 366
      ) {
        throw new Error('invalid_overtime_days');
      }

      const existingDailyRaw = settings.find((s) => s.key === 'overtime.dailyMaxHours')?.value ?? '4';
      const existingDailyNum = Number(existingDailyRaw);

      const trimmedAttSize = attMaxSizeMb.trim();
      const trimmedAttPerEntity = attMaxPerEntity.trim();
      const attSizeNum = parseInt(trimmedAttSize, 10);
      const attPerEntityNum = parseInt(trimmedAttPerEntity, 10);
      if (
        !/^\d+$/.test(trimmedAttSize) ||
        !/^\d+$/.test(trimmedAttPerEntity) ||
        attSizeNum < 1 ||
        attSizeNum > 25 ||
        attPerEntityNum < 1 ||
        attPerEntityNum > 50
      ) {
        throw new Error('invalid_attachment_settings');
      }

      await Promise.all([
        updateSetting('worklog.requiresApproval', requiresApproval),
        updateSetting('worklog.mismatchHandling', mismatchHandling),
        updateSetting('worklog.editWindowHours', trimmedHours),
        updateSetting('overtime.maxDaysPast', trimmedPast),
        updateSetting('overtime.maxDaysAhead', trimmedAhead),
        updateSetting('attachments.maxFileSizeMb', trimmedAttSize),
        updateSetting('attachments.maxPerEntity', trimmedAttPerEntity),
      ]);

      // Update weekly/daily caps in safe order so weeklyMax >= dailyMax always holds
      if (!Number.isFinite(existingDailyNum) || weeklyNum >= existingDailyNum) {
        await updateSetting('overtime.weeklyMaxHours', String(weeklyNum));
        await updateSetting('overtime.dailyMaxHours', String(dailyNum));
      } else {
        await updateSetting('overtime.dailyMaxHours', String(dailyNum));
        await updateSetting('overtime.weeklyMaxHours', String(weeklyNum));
      }
    },
    onSuccess: () => {
      setFormError(null);
      setSuccessBanner(t('admin.settings.notifications.saved'));
      // isDirty and isHydrated reset after successful save
      setIsDirty(false);
      setIsHydrated(false);
      queryClient.invalidateQueries({ queryKey: ['admin', 'settings'] });
      queryClient.invalidateQueries({ queryKey: ['overtime'] });
      setTimeout(() => setSuccessBanner(null), 5000);
    },
    onError: (err: any) => {
      // Resolve error code and use translated message
      if (err instanceof Error && err.message === 'invalid_edit_window') {
        setFormError(t('admin.settings.errors.invalidEditWindow'));
        return;
      }
      if (err instanceof Error && err.message === 'invalid_overtime_hours') {
        setFormError(t('admin.settings.errors.invalidOvertimeHours'));
        return;
      }
      if (err instanceof Error && err.message === 'weekly_below_daily') {
        setFormError(t('admin.settings.errors.weeklyBelowDaily'));
        return;
      }
      if (err instanceof Error && err.message === 'invalid_overtime_days') {
        setFormError(t('admin.settings.errors.invalidOvertimeDays'));
        return;
      }
      if (err instanceof Error && err.message === 'invalid_attachment_settings') {
        setFormError(t('admin.settings.errors.invalidAttachmentSettings'));
        return;
      }
      const errInfo = resolveWorkLogErrorInfo(err);
      if (errInfo.isNetworkError) {
        setFormError(t('common.networkError'));
      } else if (errInfo.code === 'forbidden') {
        setFormError(t('common.forbidden'));
      } else if (errInfo.code === 'unauthorized') {
        setFormError(t('common.unauthorized'));
      } else {
        const translated = t(`admin.settings.errors.${errInfo.code}`, {
          defaultValue: t('admin.settings.errors.saveFailed'),
        });
        setFormError(translated);
      }
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessBanner(null);
    saveMutation.mutate();
  };

  const handleRetry = () => {
    // Reset dirty and hydrated markers on retry
    setIsDirty(false);
    setIsHydrated(false);
    setFormError(null);
    refetch();
  };

  // Defense-in-depth: only system_admin can view or configure system settings
  // Checked after all hooks are invoked
  if (!isSystemAdmin) {
    return <UnauthorizedPage />;
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[300px]">
        <Spinner />
      </div>
    );
  }

  // Error card with Retry when settings load fails - do NOT render the form
  if (isError) {
    return (
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              {t('admin.settings.pageTitle')}
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              {t('admin.settings.pageSubtitle')}
            </p>
          </div>
        </div>

        <Card className="border-destructive/30 bg-destructive/5">
          <CardContent className="flex flex-col items-center justify-center p-8 text-center space-y-4">
            <div className="flex items-center justify-center w-12 h-12 rounded-full bg-destructive/10 text-destructive">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <CardTitle className="text-base font-semibold">
                {t('admin.settings.loadErrorTitle')}
              </CardTitle>
              <CardDescription className="text-xs max-w-md">
                {t('admin.settings.loadErrorDesc')}
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleRetry}
              className="gap-2"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{t('common.retry')}</span>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Render form only when query succeeded (isSuccess)
  if (!isSuccess) {
    return null;
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Title */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {t('admin.settings.pageTitle')}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {t('admin.settings.pageSubtitle')}
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleRetry}
          className="gap-2 self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>{t('common.refresh')}</span>
        </Button>
      </div>

      {/* Notifications */}
      {successBanner && (
        <Alert className="border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription className="text-xs">{successBanner}</AlertDescription>
        </Alert>
      )}

      {formError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription className="text-xs">{formError}</AlertDescription>
        </Alert>
      )}

      {/* Policy Settings Form */}
      <form onSubmit={handleSubmit} className="space-y-6">
        {/* 1. Requires Approval Setting */}
        <Card>
          <CardHeader className="pb-3 border-b">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-muted-foreground" />
              <div>
                <CardTitle className="text-base font-semibold">
                  {t('admin.settings.requiresApprovalTitle')}
                </CardTitle>
                <CardDescription className="text-xs">
                  {t('admin.settings.requiresApprovalDesc')}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-4 sm:p-6 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label
                className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  requiresApproval === 'true'
                    ? 'border-primary bg-primary/5 text-primary'
                    : 'border-border hover:bg-muted/40'
                }`}
              >
                <input
                  type="radio"
                  name="requiresApproval"
                  value="true"
                  checked={requiresApproval === 'true'}
                  onChange={(e) => {
                    setRequiresApproval(e.target.value);
                    setIsDirty(true);
                  }}
                  className="w-4 h-4 text-primary"
                  disabled={saveMutation.isPending}
                />
                <div>
                  <span className="text-xs font-semibold block">
                    {t('admin.settings.enabled')}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    Logs transition to 'submitted' awaiting management sign-off
                  </span>
                </div>
              </label>

              <label
                className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  requiresApproval === 'false'
                    ? 'border-primary bg-primary/5 text-primary'
                    : 'border-border hover:bg-muted/40'
                }`}
              >
                <input
                  type="radio"
                  name="requiresApproval"
                  value="false"
                  checked={requiresApproval === 'false'}
                  onChange={(e) => {
                    setRequiresApproval(e.target.value);
                    setIsDirty(true);
                  }}
                  className="w-4 h-4 text-primary"
                  disabled={saveMutation.isPending}
                />
                <div>
                  <span className="text-xs font-semibold block">
                    {t('admin.settings.disabled')}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    Logs transition directly to 'approved' status upon submission
                  </span>
                </div>
              </label>
            </div>
          </CardContent>
        </Card>

        {/* 2. Mismatch Handling Setting */}
        <Card>
          <CardHeader className="pb-3 border-b">
            <div className="flex items-center gap-2">
              <Sliders className="w-5 h-5 text-muted-foreground" />
              <div>
                <CardTitle className="text-base font-semibold">
                  {t('admin.settings.mismatchHandlingTitle')}
                </CardTitle>
                <CardDescription className="text-xs">
                  {t('admin.settings.mismatchHandlingDesc')}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-4 sm:p-6 space-y-3">
            <div className="space-y-2">
              <label
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  mismatchHandling === 'block'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:bg-muted/40'
                }`}
              >
                <input
                  type="radio"
                  name="mismatchHandling"
                  value="block"
                  checked={mismatchHandling === 'block'}
                  onChange={() => {
                    setMismatchHandling('block');
                    setIsDirty(true);
                  }}
                  className="w-4 h-4 text-primary mt-0.5"
                  disabled={saveMutation.isPending}
                />
                <div className="text-xs space-y-0.5">
                  <span className="font-semibold block">
                    {t('admin.settings.mismatchModes.block')}
                  </span>
                  <span className="text-muted-foreground">
                    Strict enforcement: logged hours must strictly match the expected shift length.
                  </span>
                </div>
              </label>

              <label
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  mismatchHandling === 'warn'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:bg-muted/40'
                }`}
              >
                <input
                  type="radio"
                  name="mismatchHandling"
                  value="warn"
                  checked={mismatchHandling === 'warn'}
                  onChange={() => {
                    setMismatchHandling('warn');
                    setIsDirty(true);
                  }}
                  className="w-4 h-4 text-primary mt-0.5"
                  disabled={saveMutation.isPending}
                />
                <div className="text-xs space-y-0.5">
                  <span className="font-semibold block">
                    {t('admin.settings.mismatchModes.warn')}
                  </span>
                  <span className="text-muted-foreground">
                    Permissive with feedback: accepts submission but returns an explicit warning notification.
                  </span>
                </div>
              </label>

              <label
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  mismatchHandling === 'allow'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:bg-muted/40'
                }`}
              >
                <input
                  type="radio"
                  name="mismatchHandling"
                  value="allow"
                  checked={mismatchHandling === 'allow'}
                  onChange={() => {
                    setMismatchHandling('allow');
                    setIsDirty(true);
                  }}
                  className="w-4 h-4 text-primary mt-0.5"
                  disabled={saveMutation.isPending}
                />
                <div className="text-xs space-y-0.5">
                  <span className="font-semibold block">
                    {t('admin.settings.mismatchModes.allow')}
                  </span>
                  <span className="text-muted-foreground">
                    Quiet acceptance: accepts submission without validation alerts or mismatch warnings.
                  </span>
                </div>
              </label>
            </div>
          </CardContent>
        </Card>

        {/* 3. Edit Window Hours Setting */}
        <Card>
          <CardHeader className="pb-3 border-b">
            <div className="flex items-center gap-2">
              <Clock className="w-5 h-5 text-muted-foreground" />
              <div>
                <CardTitle className="text-base font-semibold">
                  {t('admin.settings.editWindowTitle')}
                </CardTitle>
                <CardDescription className="text-xs">
                  {t('admin.settings.editWindowDesc')}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-4 sm:p-6 space-y-4">
            <div className="max-w-xs space-y-2">
              <Label htmlFor="edit-window-hours" className="text-xs font-semibold">
                Hours Allowed for Post-Submission Edits
              </Label>
              <div className="relative">
                <Input
                  id="edit-window-hours"
                  type="number"
                  min="1"
                  step="1"
                  value={editWindowHours}
                  onChange={(e) => {
                    setEditWindowHours(e.target.value);
                    setIsDirty(true);
                  }}
                  placeholder={t('admin.settings.editWindowPlaceholder')}
                  disabled={saveMutation.isPending}
                  className="w-full text-xs font-mono pr-14"
                  required
                />
                <span className="absolute right-3 top-2.5 text-xs text-muted-foreground font-mono">
                  hours
                </span>
              </div>
              <span className="text-[11px] text-muted-foreground block">
                Must be a positive whole number greater than 0 (standard default: 24 hours).
              </span>
            </div>
          </CardContent>
        </Card>

        {/* 4. Overtime Policy Settings */}
        <Card>
          <CardHeader className="pb-3 border-b">
            <div className="flex items-center gap-2">
              <Clock className="w-5 h-5 text-muted-foreground" />
              <div>
                <CardTitle className="text-base font-semibold">
                  {t('admin.settings.overtimeTitle')}
                </CardTitle>
                <CardDescription className="text-xs">
                  {t('admin.settings.overtimeDesc')}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-4 sm:p-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="ot-daily-max" className="text-xs font-semibold">
                  {t('admin.settings.overtimeDailyMaxLabel')}
                </Label>
                <Input
                  id="ot-daily-max"
                  type="number"
                  min="0.25"
                  max="24"
                  step="0.25"
                  value={otDailyMaxHours}
                  onChange={(e) => {
                    setOtDailyMaxHours(e.target.value);
                    setIsDirty(true);
                  }}
                  disabled={saveMutation.isPending}
                  className="text-xs font-mono"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ot-weekly-max" className="text-xs font-semibold">
                  {t('admin.settings.overtimeWeeklyMaxLabel')}
                </Label>
                <Input
                  id="ot-weekly-max"
                  type="number"
                  min="0.25"
                  max="168"
                  step="0.25"
                  value={otWeeklyMaxHours}
                  onChange={(e) => {
                    setOtWeeklyMaxHours(e.target.value);
                    setIsDirty(true);
                  }}
                  disabled={saveMutation.isPending}
                  className="text-xs font-mono"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ot-max-past" className="text-xs font-semibold">
                  {t('admin.settings.overtimeMaxDaysPastLabel')}
                </Label>
                <Input
                  id="ot-max-past"
                  type="number"
                  min="0"
                  max="366"
                  step="1"
                  value={otMaxDaysPast}
                  onChange={(e) => {
                    setOtMaxDaysPast(e.target.value);
                    setIsDirty(true);
                  }}
                  disabled={saveMutation.isPending}
                  className="text-xs font-mono"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ot-max-ahead" className="text-xs font-semibold">
                  {t('admin.settings.overtimeMaxDaysAheadLabel')}
                </Label>
                <Input
                  id="ot-max-ahead"
                  type="number"
                  min="0"
                  max="366"
                  step="1"
                  value={otMaxDaysAhead}
                  onChange={(e) => {
                    setOtMaxDaysAhead(e.target.value);
                    setIsDirty(true);
                  }}
                  disabled={saveMutation.isPending}
                  className="text-xs font-mono"
                  required
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 5. Attachment Policy Limits */}
        <Card>
          <CardHeader className="pb-3 border-b">
            <div className="flex items-center gap-2">
              <Paperclip className="w-5 h-5 text-muted-foreground" />
              <div>
                <CardTitle className="text-base font-semibold">
                  {t('admin.settings.attachmentsTitle')}
                </CardTitle>
                <CardDescription className="text-xs">
                  {t('admin.settings.attachmentsDesc')}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-4 sm:p-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="att-max-size" className="text-xs font-semibold">
                  {t('admin.settings.attachmentsMaxSizeMbLabel')}
                </Label>
                <Input
                  id="att-max-size"
                  type="number"
                  min="1"
                  max="25"
                  step="1"
                  value={attMaxSizeMb}
                  onChange={(e) => {
                    setAttMaxSizeMb(e.target.value);
                    setIsDirty(true);
                  }}
                  disabled={saveMutation.isPending}
                  className="text-xs font-mono"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="att-max-per-entity" className="text-xs font-semibold">
                  {t('admin.settings.attachmentsMaxPerEntityLabel')}
                </Label>
                <Input
                  id="att-max-per-entity"
                  type="number"
                  min="1"
                  max="50"
                  step="1"
                  value={attMaxPerEntity}
                  onChange={(e) => {
                    setAttMaxPerEntity(e.target.value);
                    setIsDirty(true);
                  }}
                  disabled={saveMutation.isPending}
                  className="text-xs font-mono"
                  required
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Submit Actions */}
        <div className="flex justify-end pt-2">
          <Button
            type="submit"
            variant="default"
            disabled={saveMutation.isPending}
            className="w-full sm:w-auto gap-2"
          >
            <Save className="w-4 h-4" />
            <span>
              {saveMutation.isPending
                ? t('admin.settings.savingSettings')
                : t('admin.settings.saveSettings')}
            </span>
          </Button>
        </div>
      </form>

      {/* 6. Read-only Orphan Attachments Report */}
      <Card>
        <CardHeader className="pb-3 border-b">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-center gap-2">
              <HardDrive className="w-5 h-5 text-muted-foreground" />
              <div>
                <CardTitle className="text-base font-semibold">
                  {t('admin.settings.orphansTitle')}
                </CardTitle>
                <CardDescription className="text-xs">
                  {t('admin.settings.orphansDesc')}
                </CardDescription>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={orphanLoading}
              onClick={async () => {
                setOrphanError(null);
                setOrphanLoading(true);
                try {
                  const data = await fetchAttachmentOrphanReport();
                  setOrphanReport(data);
                } catch (err) {
                  const resolved = resolveAttachmentError(err);
                  setOrphanError(
                    t(resolved.messageKey, {
                      defaultValue: t('admin.settings.errors.orphansLoadFailed'),
                    })
                  );
                } finally {
                  setOrphanLoading(false);
                }
              }}
              className="gap-1.5 self-start sm:self-auto"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${orphanLoading ? 'animate-spin' : ''}`} />
              <span>
                {orphanLoading
                  ? t('admin.settings.orphansChecking')
                  : t('admin.settings.orphansCheckButton')}
              </span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-4 sm:p-6 space-y-3 text-xs">
          {orphanError && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{orphanError}</AlertDescription>
            </Alert>
          )}

          {orphanReport && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-4 font-mono text-muted-foreground">
                <span>
                  {t('admin.settings.orphansFilesOnDisk', {
                    count: orphanReport.totalFilesOnDisk,
                  })}
                </span>
                <span>
                  {t('admin.settings.orphansRowsInDb', {
                    count: orphanReport.totalRowsInDb,
                  })}
                </span>
              </div>

              <div className="space-y-1">
                <p className="font-semibold">
                  {t('admin.settings.orphansFilesWithoutRow', {
                    count: orphanReport.filesWithoutRow.length,
                  })}
                </p>
                {orphanReport.filesWithoutRow.length === 0 ? (
                  <p className="text-muted-foreground">{t('admin.settings.orphansNone')}</p>
                ) : (
                  <ul className="list-disc pl-5 font-mono break-all space-y-0.5">
                    {orphanReport.filesWithoutRow.map((name) => (
                      <li key={name}>{name}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-1">
                <p className="font-semibold">
                  {t('admin.settings.orphansRowsWithoutFile', {
                    count: orphanReport.rowsWithoutFile.length,
                  })}
                </p>
                {orphanReport.rowsWithoutFile.length === 0 ? (
                  <p className="text-muted-foreground">{t('admin.settings.orphansNone')}</p>
                ) : (
                  <ul className="list-disc pl-5 font-mono break-all space-y-0.5">
                    {orphanReport.rowsWithoutFile.map((row) => (
                      <li key={row.id}>
                        {row.id} — {row.originalName} ({row.storedName})
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
