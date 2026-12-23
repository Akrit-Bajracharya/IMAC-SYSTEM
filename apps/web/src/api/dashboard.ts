import { apiClient } from './client.js';
import type {
  DashboardChartsResponse,
  DashboardSummaryResponse,
} from '../types/index.js';

/**
 * Fetches the role-scoped dashboard summary for the current authenticated user.
 * Calls GET /api/dashboard/summary with NO query parameters.
 */
export async function fetchDashboardSummary(): Promise<DashboardSummaryResponse> {
  const res = await apiClient.get<DashboardSummaryResponse>('/dashboard/summary');
  return res.data;
}

/**
 * Fetches per-user dashboard chart series (this week's daily hours + 5-week task completions).
 */
export async function fetchDashboardCharts(): Promise<DashboardChartsResponse> {
  const res = await apiClient.get<DashboardChartsResponse>('/dashboard/charts');
  return res.data;
}
