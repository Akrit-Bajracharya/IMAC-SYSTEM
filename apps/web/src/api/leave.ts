import { apiClient } from './client.js';
import type {
  AdminLeaveBalance,
  Holiday,
  LeaveAccrualMode,
  LeaveBalance,
  LeaveRequestItem,
  LeaveRequestStatus,
  LeaveType,
} from '../types/index.js';

export interface CreateLeaveTypePayload {
  code: string;
  name: string;
  paid: boolean;
  annualAllowanceDays: number;
  accrualMode: LeaveAccrualMode;
  carryOverMaxDays: number;
  requiresDocumentAfterDays: number | null;
  allowsHalfDay: boolean;
  preventNegativeBalance: boolean;
  active: boolean;
}

export type UpdateLeaveTypePayload = Partial<CreateLeaveTypePayload>;

export interface CreateHolidayPayload {
  date: string;
  name: string;
  optional: boolean;
}

export type UpdateHolidayPayload = Partial<CreateHolidayPayload>;

export interface AllocateLeaveBalancePayload {
  employeeProfileId: string;
  leaveTypeId: string;
  year: number;
  allocated: number;
}

export interface AdjustLeaveBalancePayload {
  employeeProfileId: string;
  leaveTypeId: string;
  year: number;
  direction: 'add' | 'deduct';
  amount: number;
  reason: string;
}

export async function fetchAdminLeaveTypes(): Promise<LeaveType[]> {
  const res = await apiClient.get<{ items: LeaveType[] }>('/admin/leave/types');
  return res.data.items;
}

export async function createLeaveType(data: CreateLeaveTypePayload): Promise<LeaveType> {
  const res = await apiClient.post<{ leaveType: LeaveType }>('/admin/leave/types', data);
  return res.data.leaveType;
}

export async function updateLeaveType(
  id: string,
  data: UpdateLeaveTypePayload
): Promise<LeaveType> {
  const res = await apiClient.patch<{ leaveType: LeaveType }>(`/admin/leave/types/${id}`, data);
  return res.data.leaveType;
}

export async function fetchAdminHolidays(year: number): Promise<{ year: number; items: Holiday[] }> {
  const res = await apiClient.get<{ year: number; items: Holiday[] }>('/admin/leave/holidays', {
    params: { year },
  });
  return res.data;
}

export async function createHoliday(data: CreateHolidayPayload): Promise<Holiday> {
  const res = await apiClient.post<{ holiday: Holiday }>('/admin/leave/holidays', data);
  return res.data.holiday;
}

export async function updateHoliday(
  id: string,
  data: UpdateHolidayPayload
): Promise<Holiday> {
  const res = await apiClient.patch<{ holiday: Holiday }>(`/admin/leave/holidays/${id}`, data);
  return res.data.holiday;
}

export async function deleteHoliday(id: string): Promise<void> {
  await apiClient.delete(`/admin/leave/holidays/${id}`);
}

export async function fetchAdminLeaveBalances(params: {
  year: number;
  employeeProfileId?: string;
  leaveTypeId?: string;
}): Promise<{ year: number; items: AdminLeaveBalance[] }> {
  const res = await apiClient.get<{ year: number; items: AdminLeaveBalance[] }>(
    '/admin/leave/balances',
    { params }
  );
  return res.data;
}

export async function allocateLeaveBalance(
  data: AllocateLeaveBalancePayload
): Promise<LeaveBalance> {
  const res = await apiClient.post<{ balance: LeaveBalance }>(
    '/admin/leave/balances/allocate',
    data
  );
  return res.data.balance;
}

export async function adjustLeaveBalance(
  data: AdjustLeaveBalancePayload
): Promise<LeaveBalance> {
  const res = await apiClient.post<{ balance: LeaveBalance }>(
    '/admin/leave/balances/adjust',
    data
  );
  return res.data.balance;
}

export async function fetchMyLeaveBalances(
  year?: number
): Promise<{ year: number; items: LeaveBalance[] }> {
  const res = await apiClient.get<{ year: number; items: LeaveBalance[] }>(
    '/leave/balances/my',
    year !== undefined ? { params: { year } } : undefined
  );
  return res.data;
}

export async function fetchPublicHolidays(
  year?: number
): Promise<{ year: number; items: Holiday[] }> {
  const res = await apiClient.get<{ year: number; items: Holiday[] }>(
    '/leave/holidays',
    year !== undefined ? { params: { year } } : undefined
  );
  return res.data;
}

export interface CreateLeaveRequestPayload {
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  startHalf: boolean;
  endHalf: boolean;
  reason: string;
}

export interface MyLeaveRequestsResponse {
  hasProfile: boolean;
  hasEligibleApprover: boolean;
  workingDaysPerWeek: number | null;
  items: LeaveRequestItem[];
}

export async function fetchActiveLeaveTypes(): Promise<LeaveType[]> {
  const res = await apiClient.get<{ items: LeaveType[] }>('/leave/types');
  return res.data.items;
}

export async function fetchMyLeaveRequests(params?: {
  status?: LeaveRequestStatus;
  year?: number;
}): Promise<MyLeaveRequestsResponse> {
  const res = await apiClient.get<MyLeaveRequestsResponse>('/leave/requests/my', {
    params,
  });
  return res.data;
}

export async function createLeaveRequest(
  data: CreateLeaveRequestPayload
): Promise<LeaveRequestItem> {
  const res = await apiClient.post<{ request: LeaveRequestItem }>('/leave/requests', data);
  return res.data.request;
}

export async function cancelLeaveRequest(id: string): Promise<LeaveRequestItem> {
  const res = await apiClient.post<{ request: LeaveRequestItem }>(
    `/leave/requests/${id}/cancel`
  );
  return res.data.request;
}

export async function fetchLeaveApprovals(
  status: LeaveRequestStatus | 'all' = 'pending'
): Promise<LeaveRequestItem[]> {
  const res = await apiClient.get<{ items: LeaveRequestItem[] }>(
    '/leave/requests/approvals',
    { params: { status } }
  );
  return res.data.items;
}

export async function approveLeaveRequest(
  id: string,
  decisionNote?: string | null
): Promise<LeaveRequestItem> {
  const res = await apiClient.post<{ request: LeaveRequestItem }>(
    `/leave/requests/${id}/approve`,
    decisionNote && decisionNote.trim().length > 0 ? { decisionNote: decisionNote.trim() } : {}
  );
  return res.data.request;
}

export async function rejectLeaveRequest(
  id: string,
  decisionNote: string
): Promise<LeaveRequestItem> {
  const res = await apiClient.post<{ request: LeaveRequestItem }>(
    `/leave/requests/${id}/reject`,
    { decisionNote: decisionNote.trim() }
  );
  return res.data.request;
}
