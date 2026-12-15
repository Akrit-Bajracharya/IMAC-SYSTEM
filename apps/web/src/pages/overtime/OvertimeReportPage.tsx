import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Clock, Download, RefreshCw } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';
import { fetchOvertimeReport, downloadOvertimeReportCsv } from '../../api/reports.js';
import { getKathmanduTodayDateStr } from '../../lib/leaveHelpers.js';
import {
  canAccessReports,
  resolveReportError,
  shiftCalendarDate,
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

function isValidRange(from: string, to: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return false;
  }
  if (to < from) return false;
  const fromMs = Date.parse(`${from}T00:00:00.000Z`);
  const toMs = Date.parse(`${to}T00:00:00.000Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return false;
  const inclusiveDays = Math.round((toMs - fromMs) / (24 * 60 * 60 * 1000)) + 1;
  return inclusiveDays >= 1 && inclusiveDays <= 366;
}

export function OvertimeReportPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const canView = canAccessReports(user?.systemRole);
  const [exportingSection, setExportingSection] = useState<'employees' | 'weeks' | null>(null);

  const defaultDates = useMemo(() => {
    const today = getKathmanduTodayDateStr();
    return {
      from: shiftCalendarDate(today, -29),
      to: today,
    };
  }, []);

  const [fromDate, setFromDate] = useState<string>(defaultDates.from);
  const [toDate, setToDate] = useState<string>(defaultDates.to);
  const rangeOk = isValidRange(fromDate, toDate);

  const reportQuery = useQuery({
    queryKey: ['reports', 'overtime', user?.systemRole ?? 'unknown', fromDate, toDate],
    queryFn: () => fetchOvertimeReport(fromDate, toDate, user?.systemRole),
    enabled: Boolean(user && canView && rangeOk),
  });

  if (!canView) {
    return <UnauthorizedPage />;
  }

  const byEmployee = reportQuery.data?.byEmployee ?? [];
  const byWeek = reportQuery.data?.byWeek ?? [];
  const totals = reportQuery.data?.totals ?? {
    paidHours: 0,
    compensatoryHours: 0,
    totalHours: 0,
    requestCount: 0,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Clock className="h-6 w-6 text-primary" />
            <span>{t('reports.overtime.title')}</span>
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t('reports.overtime.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="ot-report-from">{t('reports.overtime.fromLabel')}</Label>
            <Input
              id="ot-report-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ot-report-to">{t('reports.overtime.toLabel')}</Label>
            <Input
              id="ot-report-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </div>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">{t('reports.overtime.rangeHint')}</p>

      {!rangeOk ? (
        <Card className="border-destructive/40">
          <CardContent className="py-4 text-sm text-destructive">
            {t('reports.overtime.invalidRangeClient')}
          </CardContent>
        </Card>
      ) : reportQuery.error ? (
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
          {/* Summary Totals */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  {t('reports.overtime.paidHours')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold tabular-nums">{totals.paidHours}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  {t('reports.overtime.compensatoryHours')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold tabular-nums">{totals.compensatoryHours}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  {t('reports.overtime.totalHours')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold tabular-nums">{totals.totalHours}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  {t('reports.overtime.requestCount')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold tabular-nums">{totals.requestCount}</div>
              </CardContent>
            </Card>
          </div>

          {/* By Employee */}
          <Card>
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle>{t('reports.overtime.byEmployeeTitle')}</CardTitle>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5 self-start sm:self-auto"
                disabled={byEmployee.length === 0 || exportingSection !== null}
                onClick={() => {
                  setExportingSection('employees');
                  void downloadOvertimeReportCsv(
                    fromDate,
                    toDate,
                    'employees',
                    user?.systemRole
                  )
                    .catch(() => {})
                    .finally(() => setExportingSection(null));
                }}
              >
                <Download className="h-4 w-4" />
                {t('reports.overtime.downloadEmployeesCsv')}
              </Button>
            </CardHeader>
            <CardContent>
              {byEmployee.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t('reports.overtime.emptyEmployees')}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-4 font-medium">{t('reports.overtime.employee')}</th>
                        <th className="py-2 pr-4 font-medium">{t('reports.overtime.department')}</th>
                        <th className="py-2 pr-4 font-medium text-right">{t('reports.overtime.paidHours')}</th>
                        <th className="py-2 pr-4 font-medium text-right">{t('reports.overtime.compensatoryHours')}</th>
                        <th className="py-2 pr-4 font-medium text-right">{t('reports.overtime.totalHours')}</th>
                        <th className="py-2 font-medium text-right">{t('reports.overtime.requestCount')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {byEmployee.map((row) => (
                        <tr key={row.employeeProfileId} className="border-b last:border-b-0">
                          <td className="py-2.5 pr-4 font-medium">
                            {row.displayName}
                            <span className="text-xs text-muted-foreground ml-1.5">
                              ({row.employeeCode})
                            </span>
                          </td>
                          <td className="py-2.5 pr-4 text-muted-foreground">
                            {row.department ?? '—'}
                          </td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{row.paidHours}</td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{row.compensatoryHours}</td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{row.totalHours}</td>
                          <td className="py-2.5 text-right tabular-nums">{row.requestCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* By Week */}
          <Card>
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle>{t('reports.overtime.byWeekTitle')}</CardTitle>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5 self-start sm:self-auto"
                disabled={byWeek.length === 0 || exportingSection !== null}
                onClick={() => {
                  setExportingSection('weeks');
                  void downloadOvertimeReportCsv(fromDate, toDate, 'weeks', user?.systemRole)
                    .catch(() => {})
                    .finally(() => setExportingSection(null));
                }}
              >
                <Download className="h-4 w-4" />
                {t('reports.overtime.downloadWeeksCsv')}
              </Button>
            </CardHeader>
            <CardContent>
              {byWeek.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t('reports.overtime.emptyWeeks')}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-4 font-medium">{t('reports.overtime.weekRange')}</th>
                        <th className="py-2 pr-4 font-medium text-right">{t('reports.overtime.paidHours')}</th>
                        <th className="py-2 pr-4 font-medium text-right">{t('reports.overtime.compensatoryHours')}</th>
                        <th className="py-2 pr-4 font-medium text-right">{t('reports.overtime.totalHours')}</th>
                        <th className="py-2 font-medium text-right">{t('reports.overtime.requestCount')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {byWeek.map((row) => (
                        <tr key={row.weekStart} className="border-b last:border-b-0">
                          <td className="py-2.5 pr-4 font-medium tabular-nums">
                            {row.weekStart} – {row.weekEnd}
                          </td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{row.paidHours}</td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{row.compensatoryHours}</td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{row.totalHours}</td>
                          <td className="py-2.5 text-right tabular-nums">{row.requestCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
