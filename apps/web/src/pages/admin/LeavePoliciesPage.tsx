import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  CalendarOff,
  CalendarDays,
  Scale,
  Plus,
  Edit2,
  Trash2,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  SlidersHorizontal,
} from 'lucide-react';
import {
  fetchAdminLeaveTypes,
  createLeaveType,
  updateLeaveType,
  fetchAdminHolidays,
  createHoliday,
  updateHoliday,
  deleteHoliday,
  fetchAdminLeaveBalances,
  allocateLeaveBalance,
  adjustLeaveBalance,
  type CreateLeaveTypePayload,
  type CreateHolidayPayload,
} from '../../api/leave.js';
import { fetchAdminUsers } from '../../api/adminUsers.js';
import {
  extractLeaveApiErrorMessage,
  formatLeaveDays,
  getCurrentKathmanduYear,
} from '../../lib/leaveHelpers.js';
import type {
  AdminLeaveBalance,
  Holiday,
  LeaveAccrualMode,
  LeaveType,
} from '../../types/index.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Label } from '../../components/ui/label.js';
import { Select } from '../../components/ui/select.js';
import { Badge } from '../../components/ui/badge.js';
import { Alert, AlertDescription } from '../../components/ui/alert.js';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card.js';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../../components/ui/dialog.js';
import { ConfirmationModal } from '../../components/common/ConfirmationModal.js';

type ActiveTab = 'types' | 'holidays' | 'balances';

interface LeaveTypeFormState {
  code: string;
  name: string;
  paid: boolean;
  annualAllowanceDays: string;
  accrualMode: LeaveAccrualMode;
  carryOverMaxDays: string;
  requiresDocumentAfterDays: string;
  allowsHalfDay: boolean;
  preventNegativeBalance: boolean;
  active: boolean;
}

const DEFAULT_TYPE_FORM: LeaveTypeFormState = {
  code: '',
  name: '',
  paid: true,
  annualAllowanceDays: '12',
  accrualMode: 'annual_upfront',
  carryOverMaxDays: '0',
  requiresDocumentAfterDays: '',
  allowsHalfDay: true,
  preventNegativeBalance: false,
  active: true,
};

interface HolidayFormState {
  date: string;
  name: string;
  optional: boolean;
}

export function LeavePoliciesPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const currentKtmYear = useMemo(() => getCurrentKathmanduYear(), []);
  const [activeTab, setActiveTab] = useState<ActiveTab>('types');
  const [selectedYear, setSelectedYear] = useState<number>(currentKtmYear);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Leave Type Modal State
  const [isTypeModalOpen, setIsTypeModalOpen] = useState(false);
  const [editingLeaveType, setEditingLeaveType] = useState<LeaveType | null>(null);
  const [typeForm, setTypeForm] = useState<LeaveTypeFormState>(DEFAULT_TYPE_FORM);

  // Holiday Modal State
  const [isHolidayModalOpen, setIsHolidayModalOpen] = useState(false);
  const [editingHoliday, setEditingHoliday] = useState<Holiday | null>(null);
  const [deletingHoliday, setDeletingHoliday] = useState<Holiday | null>(null);
  const [holidayForm, setHolidayForm] = useState<HolidayFormState>({
    date: `${currentKtmYear}-01-01`,
    name: '',
    optional: false,
  });

  // Balance Filter & Modal State
  const [filterEmployeeId, setFilterEmployeeId] = useState<string>('');
  const [filterLeaveTypeId, setFilterLeaveTypeId] = useState<string>('');
  const [isAllocateOpen, setIsAllocateOpen] = useState(false);
  const [allocateForm, setAllocateForm] = useState({
    employeeProfileId: '',
    leaveTypeId: '',
    allocated: '12',
  });

  const [adjustingTarget, setAdjustingTarget] = useState<{
    employeeProfileId: string;
    employeeLabel: string;
    leaveTypeId: string;
    leaveTypeLabel: string;
  } | null>(null);
  const [adjustForm, setAdjustForm] = useState({
    direction: 'add' as 'add' | 'deduct',
    amount: '0.5',
    reason: '',
  });

  const showSuccess = (msg: string) => {
    setSuccessBanner(msg);
    setTimeout(() => setSuccessBanner(null), 5000);
  };

  // Queries
  const leaveTypesQuery = useQuery({
    queryKey: ['admin', 'leave', 'types'],
    queryFn: fetchAdminLeaveTypes,
  });

  const holidaysQuery = useQuery({
    queryKey: ['admin', 'leave', 'holidays', selectedYear],
    queryFn: () => fetchAdminHolidays(selectedYear),
  });

  const balancesQuery = useQuery({
    queryKey: ['admin', 'leave', 'balances', selectedYear, filterEmployeeId, filterLeaveTypeId],
    queryFn: () =>
      fetchAdminLeaveBalances({
        year: selectedYear,
        ...(filterEmployeeId ? { employeeProfileId: filterEmployeeId } : {}),
        ...(filterLeaveTypeId ? { leaveTypeId: filterLeaveTypeId } : {}),
      }),
  });

  const usersQuery = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: fetchAdminUsers,
  });

  const staffProfiles = useMemo(() => {
    const users = usersQuery.data ?? [];
    return users
      .filter((u) => Boolean(u.employeeProfile))
      .map((u) => ({
        profileId: u.employeeProfile!.id,
        employeeCode: u.employeeProfile!.employeeCode,
        displayName: u.displayName,
        username: u.username,
      }));
  }, [usersQuery.data]);

  // Mutations — Leave Types
  const createTypeMutation = useMutation({
    mutationFn: (payload: CreateLeaveTypePayload) => createLeaveType(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'leave', 'types'] });
      setIsTypeModalOpen(false);
      setFormError(null);
      showSuccess(t('admin.leave.notifications.typeCreated'));
    },
    onError: (err) => {
      setFormError(extractLeaveApiErrorMessage(err, t('admin.leave.errors.generic')));
    },
  });

  const updateTypeMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Partial<CreateLeaveTypePayload> }) =>
      updateLeaveType(id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'leave', 'types'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'leave', 'balances'] });
      setIsTypeModalOpen(false);
      setEditingLeaveType(null);
      setFormError(null);
      showSuccess(t('admin.leave.notifications.typeUpdated'));
    },
    onError: (err) => {
      setFormError(extractLeaveApiErrorMessage(err, t('admin.leave.errors.generic')));
    },
  });

  // Mutations — Holidays
  const createHolidayMutation = useMutation({
    mutationFn: (payload: CreateHolidayPayload) => createHoliday(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'leave', 'holidays'] });
      setIsHolidayModalOpen(false);
      setFormError(null);
      showSuccess(t('admin.leave.notifications.holidayCreated'));
    },
    onError: (err) => {
      setFormError(extractLeaveApiErrorMessage(err, t('admin.leave.errors.generic')));
    },
  });

  const updateHolidayMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Partial<CreateHolidayPayload> }) =>
      updateHoliday(id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'leave', 'holidays'] });
      setIsHolidayModalOpen(false);
      setEditingHoliday(null);
      setFormError(null);
      showSuccess(t('admin.leave.notifications.holidayUpdated'));
    },
    onError: (err) => {
      setFormError(extractLeaveApiErrorMessage(err, t('admin.leave.errors.generic')));
    },
  });

  const deleteHolidayMutation = useMutation({
    mutationFn: (id: string) => deleteHoliday(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'leave', 'holidays'] });
      setDeletingHoliday(null);
      showSuccess(t('admin.leave.notifications.holidayDeleted'));
    },
  });

  // Mutations — Balances
  const allocateMutation = useMutation({
    mutationFn: allocateLeaveBalance,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'leave', 'balances'] });
      setIsAllocateOpen(false);
      setFormError(null);
      showSuccess(t('admin.leave.notifications.balanceAllocated'));
    },
    onError: (err) => {
      setFormError(extractLeaveApiErrorMessage(err, t('admin.leave.errors.generic')));
    },
  });

  const adjustMutation = useMutation({
    mutationFn: adjustLeaveBalance,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'leave', 'balances'] });
      setAdjustingTarget(null);
      setFormError(null);
      showSuccess(t('admin.leave.notifications.balanceAdjusted'));
    },
    onError: (err) => {
      setFormError(extractLeaveApiErrorMessage(err, t('admin.leave.errors.generic')));
    },
  });

  // Handlers
  const openCreateTypeModal = () => {
    setFormError(null);
    setEditingLeaveType(null);
    setTypeForm(DEFAULT_TYPE_FORM);
    setIsTypeModalOpen(true);
  };

  const openEditTypeModal = (lt: LeaveType) => {
    setFormError(null);
    setEditingLeaveType(lt);
    setTypeForm({
      code: lt.code,
      name: lt.name,
      paid: lt.paid,
      annualAllowanceDays: String(lt.annualAllowanceDays),
      accrualMode: lt.accrualMode,
      carryOverMaxDays: String(lt.carryOverMaxDays),
      requiresDocumentAfterDays:
        lt.requiresDocumentAfterDays !== null ? String(lt.requiresDocumentAfterDays) : '',
      allowsHalfDay: lt.allowsHalfDay,
      preventNegativeBalance: lt.preventNegativeBalance,
      active: lt.active,
    });
    setIsTypeModalOpen(true);
  };

  const handleSaveLeaveType = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const payload: CreateLeaveTypePayload = {
      code: typeForm.code.trim().toUpperCase(),
      name: typeForm.name.trim(),
      paid: typeForm.paid,
      annualAllowanceDays: Number(typeForm.annualAllowanceDays),
      accrualMode: typeForm.accrualMode,
      carryOverMaxDays: Number(typeForm.carryOverMaxDays),
      requiresDocumentAfterDays:
        typeForm.requiresDocumentAfterDays.trim() === ''
          ? null
          : Number(typeForm.requiresDocumentAfterDays),
      allowsHalfDay: typeForm.allowsHalfDay,
      preventNegativeBalance: typeForm.preventNegativeBalance,
      active: typeForm.active,
    };

    if (editingLeaveType) {
      updateTypeMutation.mutate({ id: editingLeaveType.id, payload });
    } else {
      createTypeMutation.mutate(payload);
    }
  };

  const handleToggleTypeActive = (lt: LeaveType) => {
    updateTypeMutation.mutate({
      id: lt.id,
      payload: { active: !lt.active },
    });
  };

  const openCreateHolidayModal = () => {
    setFormError(null);
    setEditingHoliday(null);
    setHolidayForm({
      date: `${selectedYear}-01-01`,
      name: '',
      optional: false,
    });
    setIsHolidayModalOpen(true);
  };

  const openEditHolidayModal = (h: Holiday) => {
    setFormError(null);
    setEditingHoliday(h);
    setHolidayForm({
      date: h.date,
      name: h.name,
      optional: h.optional,
    });
    setIsHolidayModalOpen(true);
  };

  const handleSaveHoliday = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const payload: CreateHolidayPayload = {
      date: holidayForm.date.trim(),
      name: holidayForm.name.trim(),
      optional: holidayForm.optional,
    };

    if (editingHoliday) {
      updateHolidayMutation.mutate({ id: editingHoliday.id, payload });
    } else {
      createHolidayMutation.mutate(payload);
    }
  };

  const openAllocateModal = () => {
    setFormError(null);
    const firstProfile = staffProfiles[0]?.profileId ?? '';
    const firstType = (leaveTypesQuery.data ?? []).find((t) => t.active) ?? leaveTypesQuery.data?.[0];
    setAllocateForm({
      employeeProfileId: filterEmployeeId || firstProfile,
      leaveTypeId: filterLeaveTypeId || (firstType?.id ?? ''),
      allocated: firstType ? String(firstType.annualAllowanceDays) : '12',
    });
    setIsAllocateOpen(true);
  };

  const handleAllocateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    allocateMutation.mutate({
      employeeProfileId: allocateForm.employeeProfileId,
      leaveTypeId: allocateForm.leaveTypeId,
      year: selectedYear,
      allocated: Number(allocateForm.allocated),
    });
  };

  const openAdjustModal = (row: AdminLeaveBalance) => {
    setFormError(null);
    setAdjustingTarget({
      employeeProfileId: row.employeeProfileId,
      employeeLabel: `${row.employeeProfile.user.displayName} (${row.employeeProfile.employeeCode})`,
      leaveTypeId: row.leaveTypeId,
      leaveTypeLabel: row.leaveType ? `${row.leaveType.code} — ${row.leaveType.name}` : row.leaveTypeId,
    });
    setAdjustForm({
      direction: 'add',
      amount: '0.5',
      reason: '',
    });
  };

  const handleAdjustSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustingTarget) return;
    setFormError(null);
    adjustMutation.mutate({
      employeeProfileId: adjustingTarget.employeeProfileId,
      leaveTypeId: adjustingTarget.leaveTypeId,
      year: selectedYear,
      direction: adjustForm.direction,
      amount: Number(adjustForm.amount),
      reason: adjustForm.reason.trim(),
    });
  };

  const yearOptions = useMemo(() => {
    const years: number[] = [];
    for (let y = currentKtmYear - 2; y <= currentKtmYear + 2; y += 1) {
      years.push(y);
    }
    return years;
  }, [currentKtmYear]);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {t('admin.leave.pageTitle')}
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t('admin.leave.pageSubtitle')}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Label htmlFor="leave-year-select" className="text-xs text-muted-foreground">
            {t('admin.leave.yearLabel')}
          </Label>
          <Select
            id="leave-year-select"
            value={String(selectedYear)}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            className="w-28"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {successBanner && (
        <Alert className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription>{successBanner}</AlertDescription>
        </Alert>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b pb-3">
        <Button
          type="button"
          variant={activeTab === 'types' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setActiveTab('types')}
          className="gap-2"
        >
          <CalendarOff className="h-4 w-4" />
          {t('admin.leave.tabs.types')}
        </Button>
        <Button
          type="button"
          variant={activeTab === 'holidays' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setActiveTab('holidays')}
          className="gap-2"
        >
          <CalendarDays className="h-4 w-4" />
          {t('admin.leave.tabs.holidays')}
        </Button>
        <Button
          type="button"
          variant={activeTab === 'balances' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setActiveTab('balances')}
          className="gap-2"
        >
          <Scale className="h-4 w-4" />
          {t('admin.leave.tabs.balances')}
        </Button>
      </div>

      {/* TAB 1: LEAVE TYPES */}
      {activeTab === 'types' && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base font-semibold">
              {t('admin.leave.types.title')}
            </CardTitle>
            <Button size="sm" onClick={openCreateTypeModal} className="gap-1.5">
              <Plus className="h-4 w-4" />
              {t('admin.leave.types.create')}
            </Button>
          </CardHeader>
          <CardContent>
            {leaveTypesQuery.isLoading ? (
              <div className="flex items-center justify-center p-8 text-muted-foreground">
                <RefreshCw className="h-5 w-5 animate-spin mr-2" />
                <span className="text-sm">{t('common.loading')}</span>
              </div>
            ) : leaveTypesQuery.isError ? (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{t('admin.leave.errors.loadTypes')}</AlertDescription>
              </Alert>
            ) : (leaveTypesQuery.data?.length ?? 0) === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                {t('admin.leave.types.empty')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="py-2 pr-3">{t('admin.leave.types.columns.code')}</th>
                      <th className="py-2 pr-3">{t('admin.leave.types.columns.name')}</th>
                      <th className="py-2 pr-3">{t('admin.leave.types.columns.allowance')}</th>
                      <th className="py-2 pr-3">{t('admin.leave.types.columns.accrual')}</th>
                      <th className="py-2 pr-3">{t('admin.leave.types.columns.carryOver')}</th>
                      <th className="py-2 pr-3">{t('admin.leave.types.columns.rules')}</th>
                      <th className="py-2 pr-3">{t('admin.leave.types.columns.status')}</th>
                      <th className="py-2 text-right">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaveTypesQuery.data!.map((lt) => (
                      <tr key={lt.id} className="border-b last:border-0">
                        <td className="py-2.5 pr-3 font-mono text-xs font-semibold">{lt.code}</td>
                        <td className="py-2.5 pr-3 font-medium">
                          {lt.name}
                          <div className="text-[11px] text-muted-foreground">
                            {lt.paid ? t('admin.leave.types.paid') : t('admin.leave.types.unpaid')}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono">{formatLeaveDays(lt.annualAllowanceDays)}d</td>
                        <td className="py-2.5 pr-3 text-xs">
                          {t(`admin.leave.accrualModes.${lt.accrualMode}`)}
                        </td>
                        <td className="py-2.5 pr-3 font-mono">{formatLeaveDays(lt.carryOverMaxDays)}d</td>
                        <td className="py-2.5 pr-3 text-xs space-y-0.5">
                          <div>
                            {lt.allowsHalfDay
                              ? t('admin.leave.types.halfDayAllowed')
                              : t('admin.leave.types.halfDayDisallowed')}
                          </div>
                          <div>
                            {lt.preventNegativeBalance
                              ? t('admin.leave.types.negativeBlocked')
                              : t('admin.leave.types.negativeAllowed')}
                          </div>
                          {lt.requiresDocumentAfterDays !== null && (
                            <div>
                              {t('admin.leave.types.docAfterDays', {
                                days: lt.requiresDocumentAfterDays,
                              })}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge variant={lt.active ? 'default' : 'secondary'}>
                            {lt.active
                              ? t('admin.users.status.active')
                              : t('admin.users.status.inactive')}
                          </Badge>
                        </td>
                        <td className="py-2.5 text-right space-x-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openEditTypeModal(lt)}
                          >
                            <Edit2 className="h-3.5 w-3.5 mr-1" />
                            {t('common.edit')}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleToggleTypeActive(lt)}
                          >
                            {lt.active
                              ? t('admin.leave.types.deactivate')
                              : t('admin.leave.types.activate')}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 2: HOLIDAYS */}
      {activeTab === 'holidays' && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base font-semibold">
              {t('admin.leave.holidays.title', { year: selectedYear })}
            </CardTitle>
            <Button size="sm" onClick={openCreateHolidayModal} className="gap-1.5">
              <Plus className="h-4 w-4" />
              {t('admin.leave.holidays.create')}
            </Button>
          </CardHeader>
          <CardContent>
            {holidaysQuery.isLoading ? (
              <div className="flex items-center justify-center p-8 text-muted-foreground">
                <RefreshCw className="h-5 w-5 animate-spin mr-2" />
                <span className="text-sm">{t('common.loading')}</span>
              </div>
            ) : holidaysQuery.isError ? (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{t('admin.leave.errors.loadHolidays')}</AlertDescription>
              </Alert>
            ) : (holidaysQuery.data?.items.length ?? 0) === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                {t('admin.leave.holidays.empty', { year: selectedYear })}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="py-2 pr-3">{t('admin.leave.holidays.columns.date')}</th>
                      <th className="py-2 pr-3">{t('admin.leave.holidays.columns.name')}</th>
                      <th className="py-2 pr-3">{t('admin.leave.holidays.columns.type')}</th>
                      <th className="py-2 text-right">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {holidaysQuery.data!.items.map((h) => (
                      <tr key={h.id} className="border-b last:border-0">
                        <td className="py-2.5 pr-3 font-mono text-xs">{h.date}</td>
                        <td className="py-2.5 pr-3 font-medium">{h.name}</td>
                        <td className="py-2.5 pr-3">
                          <Badge variant={h.optional ? 'outline' : 'secondary'}>
                            {h.optional
                              ? t('admin.leave.holidays.optionalLabel')
                              : t('admin.leave.holidays.publicLabel')}
                          </Badge>
                        </td>
                        <td className="py-2.5 text-right space-x-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openEditHolidayModal(h)}
                          >
                            <Edit2 className="h-3.5 w-3.5 mr-1" />
                            {t('common.edit')}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-destructive"
                            onClick={() => setDeletingHoliday(h)}
                          >
                            <Trash2 className="h-3.5 w-3.5 mr-1" />
                            {t('common.delete')}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 3: EMPLOYEE BALANCES */}
      {activeTab === 'balances' && (
        <Card>
          <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 space-y-0">
            <CardTitle className="text-base font-semibold">
              {t('admin.leave.balances.title', { year: selectedYear })}
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={filterEmployeeId}
                onChange={(e) => setFilterEmployeeId(e.target.value)}
                className="w-48"
              >
                <option value="">{t('admin.leave.balances.allEmployees')}</option>
                {staffProfiles.map((sp) => (
                  <option key={sp.profileId} value={sp.profileId}>
                    {sp.displayName} ({sp.employeeCode})
                  </option>
                ))}
              </Select>
              <Select
                value={filterLeaveTypeId}
                onChange={(e) => setFilterLeaveTypeId(e.target.value)}
                className="w-44"
              >
                <option value="">{t('admin.leave.balances.allTypes')}</option>
                {(leaveTypesQuery.data ?? []).map((lt) => (
                  <option key={lt.id} value={lt.id}>
                    {lt.code} — {lt.name}
                  </option>
                ))}
              </Select>
              <Button size="sm" onClick={openAllocateModal} className="gap-1.5">
                <Plus className="h-4 w-4" />
                {t('admin.leave.balances.allocate')}
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {balancesQuery.isLoading ? (
              <div className="flex items-center justify-center p-8 text-muted-foreground">
                <RefreshCw className="h-5 w-5 animate-spin mr-2" />
                <span className="text-sm">{t('common.loading')}</span>
              </div>
            ) : balancesQuery.isError ? (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{t('admin.leave.errors.loadBalances')}</AlertDescription>
              </Alert>
            ) : (balancesQuery.data?.items.length ?? 0) === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                {t('admin.leave.balances.empty', { year: selectedYear })}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="py-2 pr-3">{t('admin.leave.balances.columns.employee')}</th>
                      <th className="py-2 pr-3">{t('admin.leave.balances.columns.leaveType')}</th>
                      <th className="py-2 pr-3">{t('admin.leave.balances.columns.allocated')}</th>
                      <th className="py-2 pr-3">{t('admin.leave.balances.columns.adjusted')}</th>
                      <th className="py-2 pr-3">{t('admin.leave.balances.columns.used')}</th>
                      <th className="py-2 pr-3">{t('admin.leave.balances.columns.remaining')}</th>
                      <th className="py-2 text-right">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {balancesQuery.data!.items.map((bal) => (
                      <tr key={bal.id} className="border-b last:border-0">
                        <td className="py-2.5 pr-3">
                          <div className="font-medium">{bal.employeeProfile.user.displayName}</div>
                          <div className="text-xs text-muted-foreground font-mono">
                            {bal.employeeProfile.employeeCode}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className="font-mono text-xs font-semibold mr-1.5">
                            {bal.leaveType?.code}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {bal.leaveType?.name}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 font-mono">{formatLeaveDays(bal.allocated)}</td>
                        <td className="py-2.5 pr-3 font-mono">{formatLeaveDays(bal.adjusted)}</td>
                        <td className="py-2.5 pr-3 font-mono text-muted-foreground">
                          {formatLeaveDays(bal.used)}
                        </td>
                        <td
                          className={`py-2.5 pr-3 font-mono font-semibold ${
                            bal.remaining < 0 ? 'text-destructive' : ''
                          }`}
                        >
                          {formatLeaveDays(bal.remaining)}
                        </td>
                        <td className="py-2.5 text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openAdjustModal(bal)}
                            className="gap-1.5"
                          >
                            <SlidersHorizontal className="h-3.5 w-3.5" />
                            {t('admin.leave.balances.adjust')}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* DIALOG: CREATE / EDIT LEAVE TYPE */}
      <Dialog open={isTypeModalOpen} onOpenChange={setIsTypeModalOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingLeaveType
                ? t('admin.leave.types.editTitle')
                : t('admin.leave.types.createTitle')}
            </DialogTitle>
            <DialogDescription>
              {t('admin.leave.types.modalDesc')}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveLeaveType} className="space-y-4">
            {formError && (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="lt-code">{t('admin.leave.types.fields.code')}</Label>
                <Input
                  id="lt-code"
                  value={typeForm.code}
                  onChange={(e) => setTypeForm({ ...typeForm, code: e.target.value.toUpperCase() })}
                  placeholder="ANNUAL_LEAVE"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="lt-name">{t('admin.leave.types.fields.name')}</Label>
                <Input
                  id="lt-name"
                  value={typeForm.name}
                  onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })}
                  placeholder="Annual Leave"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="lt-allowance">{t('admin.leave.types.fields.annualAllowance')}</Label>
                <Input
                  id="lt-allowance"
                  type="number"
                  step="0.5"
                  min="0"
                  max="366"
                  value={typeForm.annualAllowanceDays}
                  onChange={(e) =>
                    setTypeForm({ ...typeForm, annualAllowanceDays: e.target.value })
                  }
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="lt-carryover">{t('admin.leave.types.fields.carryOverMax')}</Label>
                <Input
                  id="lt-carryover"
                  type="number"
                  step="0.5"
                  min="0"
                  max="366"
                  value={typeForm.carryOverMaxDays}
                  onChange={(e) => setTypeForm({ ...typeForm, carryOverMaxDays: e.target.value })}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="lt-accrual">{t('admin.leave.types.fields.accrualMode')}</Label>
                <Select
                  id="lt-accrual"
                  value={typeForm.accrualMode}
                  onChange={(e) =>
                    setTypeForm({ ...typeForm, accrualMode: e.target.value as LeaveAccrualMode })
                  }
                >
                  <option value="annual_upfront">{t('admin.leave.accrualModes.annual_upfront')}</option>
                  <option value="monthly">{t('admin.leave.accrualModes.monthly')}</option>
                  <option value="none">{t('admin.leave.accrualModes.none')}</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="lt-doc-days">{t('admin.leave.types.fields.requiresDocAfter')}</Label>
                <Input
                  id="lt-doc-days"
                  type="number"
                  min="0"
                  max="366"
                  value={typeForm.requiresDocumentAfterDays}
                  onChange={(e) =>
                    setTypeForm({ ...typeForm, requiresDocumentAfterDays: e.target.value })
                  }
                  placeholder="Optional"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1 text-sm">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={typeForm.paid}
                  onChange={(e) => setTypeForm({ ...typeForm, paid: e.target.checked })}
                />
                {t('admin.leave.types.fields.paid')}
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={typeForm.allowsHalfDay}
                  onChange={(e) => setTypeForm({ ...typeForm, allowsHalfDay: e.target.checked })}
                />
                {t('admin.leave.types.fields.allowsHalfDay')}
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={typeForm.preventNegativeBalance}
                  onChange={(e) =>
                    setTypeForm({ ...typeForm, preventNegativeBalance: e.target.checked })
                  }
                />
                {t('admin.leave.types.fields.preventNegative')}
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={typeForm.active}
                  onChange={(e) => setTypeForm({ ...typeForm, active: e.target.checked })}
                />
                {t('admin.leave.types.fields.active')}
              </label>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIsTypeModalOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                type="submit"
                disabled={createTypeMutation.isPending || updateTypeMutation.isPending}
              >
                {t('common.saveChanges')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* DIALOG: CREATE / EDIT HOLIDAY */}
      <Dialog open={isHolidayModalOpen} onOpenChange={setIsHolidayModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingHoliday
                ? t('admin.leave.holidays.editTitle')
                : t('admin.leave.holidays.createTitle')}
            </DialogTitle>
            <DialogDescription>{t('admin.leave.holidays.modalDesc')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveHoliday} className="space-y-4">
            {formError && (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
            <div className="space-y-1">
              <Label htmlFor="hol-date">{t('admin.leave.holidays.columns.date')}</Label>
              <Input
                id="hol-date"
                type="date"
                value={holidayForm.date}
                onChange={(e) => setHolidayForm({ ...holidayForm, date: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="hol-name">{t('admin.leave.holidays.columns.name')}</Label>
              <Input
                id="hol-name"
                value={holidayForm.name}
                onChange={(e) => setHolidayForm({ ...holidayForm, name: e.target.value })}
                required
              />
            </div>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={holidayForm.optional}
                onChange={(e) => setHolidayForm({ ...holidayForm, optional: e.target.checked })}
              />
              {t('admin.leave.holidays.fields.optional')}
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIsHolidayModalOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                type="submit"
                disabled={createHolidayMutation.isPending || updateHolidayMutation.isPending}
              >
                {t('common.saveChanges')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* CONFIRM DELETE HOLIDAY */}
      <ConfirmationModal
        open={Boolean(deletingHoliday)}
        onOpenChange={(open) => {
          if (!open) setDeletingHoliday(null);
        }}
        title={t('admin.leave.holidays.deleteTitle')}
        description={t('admin.leave.holidays.deleteDesc', {
          name: deletingHoliday?.name ?? '',
          date: deletingHoliday?.date ?? '',
        })}
        confirmLabel={t('common.delete')}
        variant="destructive"
        isLoading={deleteHolidayMutation.isPending}
        onConfirm={() => {
          if (deletingHoliday) {
            deleteHolidayMutation.mutate(deletingHoliday.id);
          }
        }}
      />

      {/* DIALOG: ALLOCATE BALANCE */}
      <Dialog open={isAllocateOpen} onOpenChange={setIsAllocateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('admin.leave.balances.allocateTitle', { year: selectedYear })}</DialogTitle>
            <DialogDescription>{t('admin.leave.balances.allocateDesc')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAllocateSubmit} className="space-y-4">
            {formError && (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
            <div className="space-y-1">
              <Label htmlFor="alloc-emp">{t('admin.leave.balances.columns.employee')}</Label>
              <Select
                id="alloc-emp"
                value={allocateForm.employeeProfileId}
                onChange={(e) =>
                  setAllocateForm({ ...allocateForm, employeeProfileId: e.target.value })
                }
                required
              >
                {staffProfiles.map((sp) => (
                  <option key={sp.profileId} value={sp.profileId}>
                    {sp.displayName} ({sp.employeeCode})
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="alloc-lt">{t('admin.leave.balances.columns.leaveType')}</Label>
              <Select
                id="alloc-lt"
                value={allocateForm.leaveTypeId}
                onChange={(e) =>
                  setAllocateForm({ ...allocateForm, leaveTypeId: e.target.value })
                }
                required
              >
                {(leaveTypesQuery.data ?? []).map((lt) => (
                  <option key={lt.id} value={lt.id}>
                    {lt.code} — {lt.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="alloc-days">{t('admin.leave.balances.columns.allocated')}</Label>
              <Input
                id="alloc-days"
                type="number"
                step="0.5"
                min="0"
                max="366"
                value={allocateForm.allocated}
                onChange={(e) => setAllocateForm({ ...allocateForm, allocated: e.target.value })}
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIsAllocateOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={allocateMutation.isPending}>
                {t('common.saveChanges')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* DIALOG: ADJUST BALANCE */}
      <Dialog
        open={Boolean(adjustingTarget)}
        onOpenChange={(open) => {
          if (!open) setAdjustingTarget(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('admin.leave.balances.adjustTitle', { year: selectedYear })}</DialogTitle>
            <DialogDescription>
              {adjustingTarget
                ? `${adjustingTarget.employeeLabel} • ${adjustingTarget.leaveTypeLabel}`
                : ''}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAdjustSubmit} className="space-y-4">
            {formError && (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="adj-dir">{t('admin.leave.balances.directionLabel')}</Label>
                <Select
                  id="adj-dir"
                  value={adjustForm.direction}
                  onChange={(e) =>
                    setAdjustForm({
                      ...adjustForm,
                      direction: e.target.value as 'add' | 'deduct',
                    })
                  }
                >
                  <option value="add">{t('admin.leave.balances.directionAdd')}</option>
                  <option value="deduct">{t('admin.leave.balances.directionDeduct')}</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="adj-amount">{t('admin.leave.balances.amountLabel')}</Label>
                <Input
                  id="adj-amount"
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="366"
                  value={adjustForm.amount}
                  onChange={(e) => setAdjustForm({ ...adjustForm, amount: e.target.value })}
                  required
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="adj-reason">{t('admin.leave.balances.reasonLabel')}</Label>
              <Input
                id="adj-reason"
                value={adjustForm.reason}
                onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })}
                maxLength={200}
                placeholder={t('admin.leave.balances.reasonPlaceholder')}
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdjustingTarget(null)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={adjustMutation.isPending}>
                {t('common.saveChanges')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
