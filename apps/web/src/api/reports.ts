import { apiClient } from './client.js';
import type {
  LeaveReportResponse,
  OvertimeReportResponse,
  TeamCalendarResponse,
} from '../types/index.js';

export async function fetchTeamCalendar(month: string): Promise<TeamCalendarResponse> {
  const res = await apiClient.get<TeamCalendarResponse>('/leave/calendar', {
    params: { month },
  });
  return res.data;
}

export async function fetchLeaveReport(year: number): Promise<LeaveReportResponse> {
  const res = await apiClient.get<LeaveReportResponse>('/admin/leave/report', {
    params: { year },
  });
  return res.data;
}

export async function fetchOvertimeReport(
  from: string,
  to: string
): Promise<OvertimeReportResponse> {
  const res = await apiClient.get<OvertimeReportResponse>('/admin/overtime/report', {
    params: { from, to },
  });
  return res.data;
}
