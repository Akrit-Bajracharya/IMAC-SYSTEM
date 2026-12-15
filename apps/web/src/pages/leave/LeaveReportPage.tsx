import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertCircle, BarChart3, Download, RefreshCw } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';
import { fetchLeaveReport, downloadLeaveReportCsv } from '../../api/reports.js';
import { getKathmanduTodayDateStr } from '../../lib/leaveHelpers.js';
import {
  canAccessReports,
  resolveReportError,
} from '../../lib/reportHelpers.js';
import { UnauthorizedPage } from '../errors/UnauthorizedPage.js';
import { Button } from '../../components/ui/button.js';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '../../components/ui/card.js';
import { Input } from '../../components/ui/input.js';
import { Label } from '../../components/ui/label.js';

export function LeaveReportPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const canView = canAccessReports(user?.systemRole);
  const [exportingSection, setExportingSection] = useState<'types' | 'employees' | null>(null);

  const currentYear = useMemo(
    () => parseInt(getKathmanduTodayDateStr().slice(0, 4), 10),
    []
  );
  const [yearInput, setYearInput] = useState<string>(String(currentYear));
  const selectedYear = /^\d{4}$/.test(yearInput)
    ? Math.min(2100, Math.max(2000, parseInt(yearInput, 10)))
    : currentYear;

  const reportQuery = useQuery({
    queryKey: ['reports', 'leave', user?.systemRole ?? 'unknown', selectedYear],
    queryFn: () => fetchLeaveReport(selectedYear, user?.systemRole),
    enabled: Boolean(user && canView),
  });

  if (!canView) {
    return <UnauthorizedPage />;
  }

  const byLeaveType = reportQuery.data?.byLeaveType ?? [];
  const byEmployee = reportQuery.data?.byEmployee ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <BarChart3 className="h-6 w-6 text-primary" />
            <span>{t('reports.leave.title')}</span>
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t('reports.leave.subtitle')}
          </p>
        </div>

        <div className="w-40 space-y-1">
          <Label htmlFor="leave-report-year">{t('reports.leave.yearLabel')}</Label>
          <Input
            id="leave-report-year"
            type="number"
            min={2000}
            max={2100}
            value={yearInput}
            onChange={(e) => setYearInput(e.target.value)}
          />
        </div>
      </div>

      {reportQuery.error ? (
        <Card className="border-destructive/40">
          <CardHeader className="pb-2">
            <div className="flex items-center gap-2 text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <CardTitle className="text-sm font-semibold">{t('common.error')}</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm">
              {(() => {
                const resolved = resolveReportError(reportQuery.error);
                return t(resolved.messageKey, resolved.defaultMessage);
              })()}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void reportQuery.refetch();
              }}
              className="gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t('common.retry')}
            </Button>
          </CardContent>
        </Card>
      ) : reportQuery.isLoading ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            {t('common.loading')}
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Section 1: Summary by Leave Type */}
          <Card>
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle>{t('reports.leave.byTypeTitle')}</CardTitle>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5 self-start sm:self-auto"
                disabled={byLeaveType.length === 0 || exportingSection !== null}
                onClick={() => {
                  setExportingSection('types');
                  void downloadLeaveReportCsv(selectedYear, 'types', user?.systemRole)
                    .catch(() => {})
                    .finally(() => setExportingSection(null));
                }}
              >
                <Download className="h-4 w-4" />
                {t('reports.leave.downloadTypesCsv')}
              </Button>
            </CardHeader>
            <CardContent>
              {byLeaveType.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t('reports.leave.emptyTypes')}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-4 font-medium">{t('reports.leave.typeCode')}</th>
                        <th className="py-2 pr-4 font-medium">{t('reports.leave.typeName')}</th>
                        <th className="py-2 pr-4 font-medium text-right">{t('reports.leave.approvedDays')}</th>
                        <th className="py-2 pr-4 font-medium text-right">{t('reports.leave.pendingCount')}</th>
                        <th className="py-2 pr-4 font-medium text-right">{t('reports.leave.approvedCount')}</th>
                        <th className="py-2 pr-4 font-medium text-right">{t('reports.leave.rejectedCount')}</th>
                        <th className="py-2 font-medium text-right">{t('reports.leave.cancelledCount')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {byLeaveType.map((lt) => (
                        <tr key={lt.leaveTypeId} className="border-b last:border-b-0">
                          <td className="py-2.5 pr-4 font-medium">{lt.code}</td>
                          <td className="py-2.5 pr-4">{lt.name}</td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{lt.approvedDays}</td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{lt.countsByStatus.pending}</td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{lt.countsByStatus.approved}</td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{lt.countsByStatus.rejected}</td>
                          <td className="py-2.5 text-right tabular-nums">{lt.countsByStatus.cancelled}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Section 2: Employee Used vs Allocated Balances */}
          <Card>
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle>{t('reports.leave.byEmployeeTitle')}</CardTitle>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5 self-start sm:self-auto"
                disabled={byEmployee.length === 0 || exportingSection !== null}
                onClick={() => {
                  setExportingSection('employees');
                  void downloadLeaveReportCsv(selectedYear, 'employees', user?.systemRole)
                    .catch(() => {})
                    .finally(() => setExportingSection(null));
                }}
              >
                <Download className="h-4 w-4" />
                {t('reports.leave.downloadEmployeesCsv')}
              </Button>
            </CardHeader>
            <CardContent>
              {byEmployee.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t('reports.leave.emptyEmployees', { year: selectedYear })}
                </p>
              ) : (
                <div className="space-y-4">
                  {byEmployee.map((emp) => (
                    <div key={emp.employeeProfileId} className="rounded-lg border p-3 space-y-2">
                      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <span className="font-semibold text-sm">{emp.displayName}</span>
                          <span className="text-xs text-muted-foreground ml-2">
                            {emp.employeeCode}
                            {emp.department ? ` · ${emp.department}` : ''}
                          </span>
                        </div>
                        <div className="text-xs text-muted-foreground tabular-nums">
                          {t('reports.leave.allocated')}: {emp.totalAllocated} ·{' '}
                          {t('reports.leave.adjusted')}: {emp.totalAdjusted} ·{' '}
                          {t('reports.leave.used')}: {emp.totalUsed} ·{' '}
                          {t('reports.leave.remaining')}: {emp.totalRemaining}
                        </div>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b text-left text-muted-foreground">
                              <th className="py-1.5 pr-3 font-medium">{t('reports.leave.typeCode')}</th>
                              <th className="py-1.5 pr-3 font-medium">{t('reports.leave.typeName')}</th>
                              <th className="py-1.5 pr-3 font-medium text-right">{t('reports.leave.allocated')}</th>
                              <th className="py-1.5 pr-3 font-medium text-right">{t('reports.leave.adjusted')}</th>
                              <th className="py-1.5 pr-3 font-medium text-right">{t('reports.leave.used')}</th>
                              <th className="py-1.5 font-medium text-right">{t('reports.leave.remaining')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {emp.balances.map((bal) => (
                              <tr key={bal.leaveTypeId} className="border-b last:border-b-0">
                                <td className="py-1.5 pr-3 font-medium">{bal.leaveTypeCode}</td>
                                <td className="py-1.5 pr-3">{bal.leaveTypeName}</td>
                                <td className="py-1.5 pr-3 text-right tabular-nums">{bal.allocated}</td>
                                <td className="py-1.5 pr-3 text-right tabular-nums">{bal.adjusted}</td>
                                <td className="py-1.5 pr-3 text-right tabular-nums">{bal.used}</td>
                                <td className="py-1.5 text-right tabular-nums">{bal.remaining}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
