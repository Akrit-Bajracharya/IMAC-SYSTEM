import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';
import { fetchTeamCalendar } from '../../api/reports.js';
import {
  canAccessTeamCalendar,
  getKathmanduMonthBounds,
  isMonthWithinCalendarRange,
  resolveReportError,
  shiftMonthString,
} from '../../lib/reportHelpers.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/card.js';
import { Input } from '../../components/ui/input.js';

const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function TeamCalendarPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const canView = canAccessTeamCalendar(user?.systemRole);

  const monthBounds = useMemo(() => getKathmanduMonthBounds(), []);
  const [selectedMonth, setSelectedMonth] = useState<string>(monthBounds.currentMonth);

  const calendarQuery = useQuery({
    queryKey: ['leave', 'calendar', selectedMonth],
    queryFn: () => fetchTeamCalendar(selectedMonth),
    enabled: Boolean(user && canView),
  });

  if (!canView) {
    return (
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>{t('calendar.viewerTitle')}</CardTitle>
            <CardDescription>{t('calendar.viewerDesc')}</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const prevMonth = shiftMonthString(selectedMonth, -1);
  const nextMonth = shiftMonthString(selectedMonth, 1);
  const canGoPrev = isMonthWithinCalendarRange(
    prevMonth,
    monthBounds.minMonth,
    monthBounds.maxMonth
  );
  const canGoNext = isMonthWithinCalendarRange(
    nextMonth,
    monthBounds.minMonth,
    monthBounds.maxMonth
  );

  const days = calendarQuery.data?.days ?? [];
  const firstDayOffset = (() => {
    const [y, m] = selectedMonth.split('-').map((n) => parseInt(n, 10));
    const dow = new Date(Date.UTC(y!, m! - 1, 1)).getUTCDay(); // 0=Sun..6=Sat
    return dow === 0 ? 6 : dow - 1; // Monday=0 .. Sunday=6
  })();

  const activeMobileDays = days.filter(
    (d) => d.approvedCount > 0 || d.holidays.length > 0
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <CalendarDays className="h-6 w-6 text-primary" />
            <span>{t('calendar.title')}</span>
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t('calendar.subtitle')}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!canGoPrev}
            onClick={() => canGoPrev && setSelectedMonth(prevMonth)}
            aria-label={t('calendar.prevMonth')}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Input
            type="month"
            value={selectedMonth}
            min={monthBounds.minMonth}
            max={monthBounds.maxMonth}
            onChange={(e) => {
              const val = e.target.value;
              if (
                /^\d{4}-(0[1-9]|1[0-2])$/.test(val) &&
                isMonthWithinCalendarRange(val, monthBounds.minMonth, monthBounds.maxMonth)
              ) {
                setSelectedMonth(val);
              }
            }}
            aria-label={t('calendar.monthLabel')}
            className="w-40"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!canGoNext}
            onClick={() => canGoNext && setSelectedMonth(nextMonth)}
            aria-label={t('calendar.nextMonth')}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">{t('calendar.visibilityNote')}</p>

      {calendarQuery.error ? (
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
                const resolved = resolveReportError(calendarQuery.error);
                return t(resolved.messageKey, resolved.defaultMessage);
              })()}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void calendarQuery.refetch();
              }}
              className="gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t('common.retry')}
            </Button>
          </CardContent>
        </Card>
      ) : calendarQuery.isLoading ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            {t('common.loading')}
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Desktop Monthly Grid */}
          <div className="hidden md:block">
            <div className="grid grid-cols-7 gap-2 mb-2">
              {WEEKDAY_HEADERS.map((wd) => (
                <div
                  key={wd}
                  className="text-xs font-semibold text-muted-foreground text-center py-1"
                >
                  {wd}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-2">
              {Array.from({ length: firstDayOffset }).map((_, idx) => (
                <div key={`pad-${idx}`} className="min-h-28 rounded-lg border bg-muted/20 p-2" />
              ))}
              {days.map((day) => {
                const dayNum = parseInt(day.date.slice(8, 10), 10);
                return (
                  <div
                    key={day.date}
                    className="min-h-28 rounded-lg border bg-card p-2 flex flex-col gap-1.5"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold tabular-nums">{dayNum}</span>
                      {day.approvedCount > 0 && (
                        <Badge variant="secondary" className="text-[11px] tabular-nums">
                          {t('calendar.onLeaveCount', { count: day.approvedCount })}
                        </Badge>
                      )}
                    </div>

                    {day.holidays.map((h) => (
                      <div
                        key={h.id}
                        className="rounded px-1.5 py-0.5 text-[11px] bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200 truncate"
                        title={h.name}
                      >
                        {h.optional
                          ? `${t('calendar.optionalHolidayBadge')}: `
                          : `${t('calendar.holidayBadge')}: `}
                        {h.name}
                      </div>
                    ))}

                    <div className="space-y-1">
                      {day.entries.map((entry, idx) => (
                        <div
                          key={`${entry.employeeProfileId}-${idx}`}
                          className="rounded px-1.5 py-0.5 text-[11px] bg-muted text-foreground truncate"
                          title={entry.displayName}
                        >
                          <span>{entry.displayName}</span>
                          {entry.isOwn && entry.leaveTypeCode ? (
                            <span className="text-muted-foreground">
                              {' '}
                              ({entry.leaveTypeCode})
                            </span>
                          ) : null}
                          {entry.isHalfDay ? (
                            <span className="text-muted-foreground">
                              {' '}
                              · {t('calendar.halfDay')}
                            </span>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Mobile List Layout */}
          <div className="md:hidden space-y-3">
            {activeMobileDays.length === 0 ? (
              <Card>
                <CardContent className="py-8 text-center text-sm text-muted-foreground">
                  {t('calendar.noActivity')}
                </CardContent>
              </Card>
            ) : (
              activeMobileDays.map((day) => (
                <Card key={day.date}>
                  <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
                    <CardTitle className="text-sm font-semibold tabular-nums">
                      {day.date}
                    </CardTitle>
                    {day.approvedCount > 0 && (
                      <Badge variant="secondary" className="tabular-nums">
                        {t('calendar.onLeaveCount', { count: day.approvedCount })}
                      </Badge>
                    )}
                  </CardHeader>
                  <CardContent className="space-y-2 text-sm">
                    {day.holidays.map((h) => (
                      <div
                        key={h.id}
                        className="rounded px-2 py-1 text-xs bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                      >
                        {h.optional
                          ? `${t('calendar.optionalHolidayBadge')}: `
                          : `${t('calendar.holidayBadge')}: `}
                        {h.name}
                      </div>
                    ))}
                    {day.entries.map((entry, idx) => (
                      <div
                        key={`${entry.employeeProfileId}-${idx}`}
                        className="flex items-center justify-between gap-2 rounded bg-muted/60 px-2.5 py-1.5 text-xs"
                      >
                        <span className="font-medium">
                          {entry.displayName}
                          {entry.isOwn ? ` (${t('calendar.ownBadge')})` : ''}
                        </span>
                        <span className="text-muted-foreground">
                          {[
                            entry.isOwn && entry.leaveTypeCode ? entry.leaveTypeCode : null,
                            entry.isHalfDay ? t('calendar.halfDay') : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
