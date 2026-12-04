import { apiClient } from './client.js';
import type {
  OvertimeCompensation,
  OvertimePolicy,
  OvertimeRequestItem,
  OvertimeRequestStatus,
} from '../types/index.js';

export interface CreateOvertimeRequestPayload {
  workDate: string;
  hours: number;
  compensation: OvertimeCompensation;
  reason: string;
}

export interface MyOvertimeRequestsResponse {
  hasProfile: boolean;
  hasEligibleApprover: boolean;
  policy: OvertimePolicy;
  items: OvertimeRequestItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface OvertimeApprovalsResponse {
  items: OvertimeRequestItem[];
  total: number;
  limit: number;
  offset: number;
}

export async function fetchOvertimePolicy(): Promise<OvertimePolicy> {
  const res = await apiClient.get<{ policy: OvertimePolicy }>('/overtime/policy');
  return res.data.policy;
}

export async function fetchMyOvertimeRequests(params?: {
  status?: OvertimeRequestStatus | 'all';
  limit?: number;
  offset?: number;
}): Promise<MyOvertimeRequestsResponse> {
  const res = await apiClient.get<MyOvertimeRequestsResponse>('/overtime/requests/my', {
    params,
  });
  return res.data;
}

export async function createOvertimeRequest(
  data: CreateOvertimeRequestPayload
): Promise<OvertimeRequestItem> {
  const res = await apiClient.post<{ request: OvertimeRequestItem }>(
    '/overtime/requests',
    data
  );
  return res.data.request;
}

export async function cancelOvertimeRequest(id: string): Promise<OvertimeRequestItem> {
  const res = await apiClient.post<{ request: OvertimeRequestItem }>(
    `/overtime/requests/${id}/cancel`
  );
  return res.data.request;
}

export async function fetchOvertimeApprovals(params?: {
  status?: OvertimeRequestStatus | 'all';
  limit?: number;
  offset?: number;
}): Promise<OvertimeApprovalsResponse> {
  const res = await apiClient.get<OvertimeApprovalsResponse>(
    '/overtime/requests/approvals',
    { params }
  );
  return res.data;
}

export async function approveOvertimeRequest(
  id: string,
  decisionNote?: string | null
): Promise<OvertimeRequestItem> {
  const res = await apiClient.post<{ request: OvertimeRequestItem }>(
    `/overtime/requests/${id}/approve`,
    decisionNote && decisionNote.trim().length > 0
      ? { decisionNote: decisionNote.trim() }
      : {}
  );
  return res.data.request;
}

export async function rejectOvertimeRequest(
  id: string,
  decisionNote: string
): Promise<OvertimeRequestItem> {
  const res = await apiClient.post<{ request: OvertimeRequestItem }>(
    `/overtime/requests/${id}/reject`,
    { decisionNote: decisionNote.trim() }
  );
  return res.data.request;
}
