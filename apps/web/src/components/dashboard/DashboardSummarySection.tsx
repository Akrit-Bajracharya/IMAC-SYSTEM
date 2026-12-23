import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, ArrowUpRight, RefreshCw } from 'lucide-react';
import {
  buildDashboardSummaryCards,
  isValidDashboardSummary,
  resolveDashboardError,
} from '../../lib/dashboardHelpers.js';
import type { SystemRole, TodayWorkLogStatus } from '../../types/index.js';
import { Button } from '../ui/button.js';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card.js';
import { cn } from '../../lib/utils.js';

interface DashboardSummarySectionProps {
  data: unknown;
  expectedRole?: SystemRole;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  authoritativeWorkLogStatus?: TodayWorkLogStatus;
  filterCardIds?: readonly string[];
  suppressSectionTestId?: boolean;
}

export function DashboardSummarySection({
  data,
  expectedRole,
  isLoading,
  error,
  onRetry,
  authoritativeWorkLogStatus,
  filterCardIds,
  suppressSectionTestId = false,
}: DashboardSummarySectionProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  if (isLoading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <h2 className="text-sm font-semibold tracking-wide uppercase text-muted-foreground">
          {t('dashboard.summary.sectionTitle')}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <Card key={n} className="animate-pulse">
              <CardHeader className="pb-2">
                <div className="h-3.5 w-28 rounded bg-muted" />
              </CardHeader>
              <CardContent>
                <div className="h-7 w-16 rounded bg-muted" />
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  const invalidRolePayload = Boolean(data) && !isValidDashboardSummary(data, expectedRole);

  if (error || invalidRolePayload) {
    const resolved = resolveDashboardError(error);
    return (
      <div className="space-y-3">
        <h2 className="text-sm font-semibold tracking-wide uppercase text-muted-foreground">
          {t('dashboard.summary.sectionTitle')}
        </h2>
        <Card className="border-destructive/40" data-testid="dashboard-summary-error">
          <CardHeader className="pb-2">
            <div className="flex items-center gap-2 text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <CardTitle className="text-sm font-semibold">
                {t('common.error')}
              </CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-foreground">
              {invalidRolePayload
                ? t('dashboard.summary.errors.generic')
                : t(resolved.messageKey, resolved.defaultMessage)}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRetry}
              className="gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t('common.retry')}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!isValidDashboardSummary(data, expectedRole)) {
    return null;
  }

  const allCards = buildDashboardSummaryCards(data, authoritativeWorkLogStatus);
  const cards = filterCardIds
    ? allCards.filter((card) => filterCardIds.includes(card.id))
    : allCards;

  if (cards.length === 0) {
    return null;
  }

  return (
    <div
      className="space-y-3"
      data-testid={suppressSectionTestId ? undefined : 'dashboard-summary-section'}
    >
      <h2 className="text-sm font-semibold tracking-wide uppercase text-muted-foreground">
        {t('dashboard.summary.sectionTitle')}
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {cards.map((card) => {
          const isClickable = Boolean(card.to);
          const valueClass =
            card.tone === 'danger'
              ? 'text-imac-reject'
              : card.tone === 'warning'
                ? 'text-imac-pending'
                : card.tone === 'muted'
                  ? 'text-muted-foreground text-base'
                  : 'text-foreground';

          const displayValue =
            card.valueLabelKey !== undefined
              ? t(card.valueLabelKey)
              : card.id === 'hoursLoggedThisWeek'
                ? t('dashboard.summary.hoursUnit', { hours: card.value ?? 0 })
                : card.id === 'myApprovedUpcomingLeaveDays'
                  ? t('dashboard.summary.daysUnit', { days: card.value ?? 0 })
                  : String(card.value ?? 0);

          return (
            <Card
              key={card.id}
              data-testid={`dashboard-card-${card.id}`}
              role={isClickable ? 'button' : undefined}
              tabIndex={isClickable ? 0 : undefined}
              onClick={isClickable ? () => navigate(card.to!) : undefined}
              onKeyDown={
                isClickable
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate(card.to!);
                      }
                    }
                  : undefined
              }
              className={cn(
                'rounded-[var(--imac-card-radius,18px)] border-[color:var(--imac-card-border,var(--imac-border))] transition',
                isClickable && 'cursor-pointer hover:border-primary hover:shadow-sm'
              )}
            >
              <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  {t(card.titleKey)}
                </CardTitle>
                {isClickable && (
                  <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                )}
              </CardHeader>
              <CardContent className="space-y-2">
                <div className={cn('text-2xl font-bold tracking-tight', valueClass)}>
                  {displayValue}
                </div>
                {card.subItems && card.subItems.length > 0 && (
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1 border-t text-[11px] text-muted-foreground">
                    {card.subItems.map((sub) => (
                      <div
                        key={sub.labelKey}
                        className="flex items-center justify-between gap-1 truncate"
                      >
                        <span className="truncate">{t(sub.labelKey)}</span>
                        <span className="font-mono font-semibold text-foreground">
                          {String(sub.count)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
