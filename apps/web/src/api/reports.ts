import { apiClient } from './client.js';
import type {
  LeaveReportResponse,
  OvertimeReportResponse,
  SystemRole,
  TeamCalendarResponse,
} from '../types/index.js';

function getReportBasePrefix(systemRole?: SystemRole | string | null): string {
  return systemRole === 'project_manager' ? '' : '/admin';
}

function triggerCsvBlobDownload(filename: string, data: BlobPart): void {
  const blob = new Blob([data], { type: 'text/csv;charset=utf-8;' });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(url);
}

export async function fetchTeamCalendar(month: string): Promise<TeamCalendarResponse> {
  const res = await apiClient.get<TeamCalendarResponse>('/leave/calendar', {
    params: { month },
  });
  return res.data;
}

export async function fetchLeaveReport(
  year: number,
  systemRole?: SystemRole | string | null
): Promise<LeaveReportResponse> {
  const prefix = getReportBasePrefix(systemRole);
  const res = await apiClient.get<LeaveReportResponse>(`${prefix}/leave/report`, {
    params: { year },
  });
  return res.data;
}

export async function downloadLeaveReportCsv(
  year: number,
  section: 'types' | 'employees',
  systemRole?: SystemRole | string | null
): Promise<void> {
  const prefix = getReportBasePrefix(systemRole);
  const res = await apiClient.get<Blob>(`${prefix}/leave/report/export`, {
    params: { year, section },
    responseType: 'blob',
  });
  triggerCsvBlobDownload(`leave-report-${section}-${year}.csv`, res.data);
}

export async function fetchOvertimeReport(
  from: string,
  to: string,
  systemRole?: SystemRole | string | null
): Promise<OvertimeReportResponse> {
  const prefix = getReportBasePrefix(systemRole);
  const res = await apiClient.get<OvertimeReportResponse>(`${prefix}/overtime/report`, {
    params: { from, to },
  });
  return res.data;
}

export async function downloadOvertimeReportCsv(
  from: string,
  to: string,
  section: 'employees' | 'weeks',
  systemRole?: SystemRole | string | null
): Promise<void> {
  const prefix = getReportBasePrefix(systemRole);
  const res = await apiClient.get<Blob>(`${prefix}/overtime/report/export`, {
    params: { from, to, section },
    responseType: 'blob',
  });
  triggerCsvBlobDownload(`overtime-report-${section}-${from}-to-${to}.csv`, res.data);
}
