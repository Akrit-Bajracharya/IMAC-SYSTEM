import { apiClient } from './client.js';
import type { DashboardSummaryResponse } from '../types/index.js';

/**
 * Fetches the role-scoped dashboard summary for the current authenticated user.
 * Calls GET /api/dashboard/summary with NO query parameters.
 */
export async function fetchDashboardSummary(): Promise<DashboardSummaryResponse> {
  const res = await apiClient.get<DashboardSummaryResponse>('/dashboard/summary');
  return res.data;
}
