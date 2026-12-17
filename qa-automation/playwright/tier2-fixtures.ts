import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import type { APIRequestContext } from '@playwright/test';
import { getKathmanduTodayStr } from './helpers.js';
import type { Tier1Meta } from './global-setup.js';

assertQaDatabaseUrl();

export const WEB_BASE_URL = 'http://localhost:5173';

const WORKING_DAYS_BY_COUNT: Record<number, readonly number[]> = {
  1: [1],
  2: [1, 2],
  3: [1, 2, 3],
  4: [1, 2, 3, 4],
  5: [1, 2, 3, 4, 5],
  6: [1, 2, 3, 4, 5, 6],
  7: [0, 1, 2, 3, 4, 5, 6],
};

export interface ApiJsonResult<T = unknown> {
  status: number;
  data: T | null;
  rawText: string;
}

export function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

export function addCalendarDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

export function getYmdDow(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
}

export function isWorkingDayForCount(ymd: string, workingDaysPerWeek: number): boolean {
  const allowed = WORKING_DAYS_BY_COUNT[workingDaysPerWeek] ?? WORKING_DAYS_BY_COUNT[5]!;
  return allowed.includes(getYmdDow(ymd));
}

export function getKathmanduWeekBounds(ymd: string): { weekStart: string; weekEnd: string } {
  const dow = getYmdDow(ymd);
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  const weekStart = addCalendarDaysYmd(ymd, diffToMon);
  const weekEnd = addCalendarDaysYmd(weekStart, 6);
  return { weekStart, weekEnd };
}

export async function fetchCsrfToken(req: APIRequestContext): Promise<string> {
  const res = await req.get(`${WEB_BASE_URL}/api/auth/csrf`);
  if (res.status() !== 200) {
    throw new Error(`GET ${WEB_BASE_URL}/api/auth/csrf failed: HTTP ${res.status()}`);
  }
  const body: unknown = await res.json().catch(() => null);
  if (!isPlainRecord(body) || typeof body['csrfToken'] !== 'string' || !body['csrfToken']) {
    throw new Error(`Unexpected CSRF payload from ${WEB_BASE_URL}/api/auth/csrf`);
  }
  return body['csrfToken'];
}

export async function apiRequestJson<T = unknown>(
  req: APIRequestContext,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  apiPath: string,
  body?: unknown
): Promise<ApiJsonResult<T>> {
  const url = `${WEB_BASE_URL}${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;
  const headers: Record<string, string> = {};
  if (method !== 'GET') {
    headers['x-csrf-token'] = await fetchCsrfToken(req);
  }

  const options = {
    headers,
    ...(body !== undefined ? { data: body } : {}),
  };

  const res =
    method === 'GET'
      ? await req.get(url)
      : method === 'POST'
      ? await req.post(url, options)
      : method === 'PATCH'
      ? await req.patch(url, options)
      : await req.delete(url, options);

  const rawText = await res.text();
  let parsed: T | null = null;
  try {
    parsed = JSON.parse(rawText) as T;
  } catch {
    parsed = null;
  }
  return { status: res.status(), data: parsed, rawText };
}

export interface DevProfileCheckResult {
  ok: boolean;
  managerUserId: string | null;
  workingDaysPerWeek: number;
  reason?: string;
}

/**
 * Confirms via API (`GET /api/employees/me`) that `demo_pm` is `demo_dev`'s managerUserId.
 */
export async function verifyDevManagerIsPm(
  devReq: APIRequestContext,
  pmUserId: string
): Promise<DevProfileCheckResult> {
  const res = await apiRequestJson<{
    employeeProfile?: {
      managerUserId?: string | null;
      workingDaysPerWeek?: number;
    } | null;
  }>(devReq, 'GET', '/api/employees/me');

  if (res.status !== 200 || !res.data?.employeeProfile) {
    return {
      ok: false,
      managerUserId: null,
      workingDaysPerWeek: 5,
      reason: `GET /api/employees/me failed for demo_dev: HTTP ${res.status}`,
    };
  }

  const managerUserId = res.data.employeeProfile.managerUserId ?? null;
  const workingDaysPerWeek = res.data.employeeProfile.workingDaysPerWeek ?? 5;
  if (managerUserId !== pmUserId) {
    return {
      ok: false,
      managerUserId,
      workingDaysPerWeek,
      reason: `Expected demo_dev managerUserId=${pmUserId} (demo_pm), got ${String(managerUserId)}`,
    };
  }

  return { ok: true, managerUserId, workingDaysPerWeek };
}

export async function getNonOptionalHolidayDates(
  req: APIRequestContext,
  year: number
): Promise<Set<string>> {
  const res = await apiRequestJson<{
    items?: Array<{ date: string; optional: boolean }>;
  }>(req, 'GET', `/api/leave/holidays?year=${year}`);

  const dates = new Set<string>();
  if (res.status === 200 && Array.isArray(res.data?.items)) {
    for (const h of res.data.items) {
      if (!h.optional && typeof h.date === 'string') {
        dates.add(h.date.slice(0, 10));
      }
    }
  }
  return dates;
}

export interface LeaveSetupContext {
  ok: boolean;
  reason?: string;
  year: number;
  ktmToday: string;
  workingDaysPerWeek: number;
  leaveTypeId: string;
  leaveTypeCode: string;
  initialUsed: number;
  initialRemaining: number;
  rangeStart: string;
  rangeEnd: string;
  cancelSingleDate: string;
}

export async function prepareLeaveFixtureContext(
  devReq: APIRequestContext
): Promise<LeaveSetupContext> {
  const ktmToday = getKathmanduTodayStr();
  const year = parseInt(ktmToday.slice(0, 4), 10);

  const meRes = await apiRequestJson<{
    employeeProfile?: { workingDaysPerWeek?: number } | null;
  }>(devReq, 'GET', '/api/employees/me');
  const workingDaysPerWeek = meRes.data?.employeeProfile?.workingDaysPerWeek ?? 5;

  const [typesRes, balRes, myReqRes, holidays] = await Promise.all([
    apiRequestJson<{
      items?: Array<{
        id: string;
        code: string;
        active: boolean;
        preventNegativeBalance: boolean;
      }>;
    }>(devReq, 'GET', '/api/leave/types'),
    apiRequestJson<{
      items?: Array<{
        leaveTypeId: string;
        used: number;
        remaining: number;
        leaveType?: { code: string };
      }>;
    }>(devReq, 'GET', `/api/leave/balances/my?year=${year}`),
    apiRequestJson<{
      items?: Array<{
        startDate: string;
        endDate: string;
        status: string;
      }>;
    }>(devReq, 'GET', `/api/leave/requests/my?year=${year}`),
    getNonOptionalHolidayDates(devReq, year),
  ]);

  const activeTypes = (typesRes.data?.items ?? []).filter((t) => t.active);
  const balances = balRes.data?.items ?? [];
  if (typesRes.status !== 200 || activeTypes.length === 0) {
    return {
      ok: false,
      reason: `No active leave types available (HTTP ${typesRes.status})`,
      year,
      ktmToday,
      workingDaysPerWeek,
      leaveTypeId: '',
      leaveTypeCode: '',
      initialUsed: 0,
      initialRemaining: 0,
      rangeStart: '',
      rangeEnd: '',
      cancelSingleDate: '',
    };
  }

  // Prefer AL or any active type with >= 3 days remaining (or preventNegativeBalance=false).
  let chosenType = activeTypes.find((t) => t.code === 'AL') ?? activeTypes[0]!;
  let chosenBal = balances.find((b) => b.leaveTypeId === chosenType.id);
  for (const lt of activeTypes) {
    const b = balances.find((item) => item.leaveTypeId === lt.id);
    if (!lt.preventNegativeBalance || (b && b.remaining >= 3)) {
      if (lt.code === 'AL' || !chosenBal || chosenBal.remaining < 3) {
        chosenType = lt;
        chosenBal = b;
        if (lt.code === 'AL') break;
      }
    }
  }

  const remaining = chosenBal?.remaining ?? 0;
  if (chosenType.preventNegativeBalance && remaining < 3) {
    return {
      ok: false,
      reason: `Insufficient remaining ${chosenType.code} balance for demo_dev (remaining=${remaining}, need >= 3)`,
      year,
      ktmToday,
      workingDaysPerWeek,
      leaveTypeId: chosenType.id,
      leaveTypeCode: chosenType.code,
      initialUsed: chosenBal?.used ?? 0,
      initialRemaining: remaining,
      rangeStart: '',
      rangeEnd: '',
      cancelSingleDate: '',
    };
  }

  const bookedDates = new Set<string>();
  for (const r of myReqRes.data?.items ?? []) {
    if (r.status === 'pending' || r.status === 'approved') {
      let cur = r.startDate.slice(0, 10);
      const end = r.endDate.slice(0, 10);
      let guard = 0;
      while (cur <= end && guard < 400) {
        bookedDates.add(cur);
        cur = addCalendarDaysYmd(cur, 1);
        guard += 1;
      }
    }
  }

  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const minAllowed = addCalendarDaysYmd(ktmToday, -25) < yearStart ? yearStart : addCalendarDaysYmd(ktmToday, -25);

  const isFreeWorkday = (ymd: string): boolean =>
    ymd >= minAllowed &&
    ymd <= yearEnd &&
    isWorkingDayForCount(ymd, workingDaysPerWeek) &&
    !holidays.has(ymd) &&
    !bookedDates.has(ymd);

  // Build candidate dates preferring ktmToday..yearEnd, then ktmToday-1..minAllowed.
  const candidates: string[] = [];
  for (let d = ktmToday; d <= yearEnd && candidates.length < 120; d = addCalendarDaysYmd(d, 1)) {
    if (isFreeWorkday(d)) candidates.push(d);
  }
  if (candidates.length < 3) {
    for (let d = addCalendarDaysYmd(ktmToday, -1); d >= minAllowed && candidates.length < 120; d = addCalendarDaysYmd(d, -1)) {
      if (isFreeWorkday(d)) candidates.push(d);
    }
    candidates.sort();
  }

  let rangeStart = '';
  let rangeEnd = '';
  for (let i = 0; i < candidates.length - 1; i += 1) {
    const a = candidates[i]!;
    const b = candidates[i + 1]!;
    // Ensure a..b spans exclusively free working days (consecutive working days with no booked days between)
    let validSpan = true;
    let workingInSpan = 0;
    for (let cur = a; cur <= b; cur = addCalendarDaysYmd(cur, 1)) {
      if (bookedDates.has(cur)) {
        validSpan = false;
        break;
      }
      if (isWorkingDayForCount(cur, workingDaysPerWeek) && !holidays.has(cur)) {
        workingInSpan += 1;
      }
    }
    if (validSpan && workingInSpan === 2) {
      rangeStart = a;
      rangeEnd = b;
      break;
    }
  }

  const cancelSingleDate =
    candidates.find((d) => !rangeStart || d < rangeStart || d > rangeEnd) ?? '';

  if (!rangeStart || !rangeEnd || !cancelSingleDate) {
    return {
      ok: false,
      reason: `Could not find 2 consecutive free working days + 1 separate free working day in ${year}`,
      year,
      ktmToday,
      workingDaysPerWeek,
      leaveTypeId: chosenType.id,
      leaveTypeCode: chosenType.code,
      initialUsed: chosenBal?.used ?? 0,
      initialRemaining: remaining,
      rangeStart: '',
      rangeEnd: '',
      cancelSingleDate: '',
    };
  }

  return {
    ok: true,
    year,
    ktmToday,
    workingDaysPerWeek,
    leaveTypeId: chosenType.id,
    leaveTypeCode: chosenType.code,
    initialUsed: chosenBal?.used ?? 0,
    initialRemaining: remaining,
    rangeStart,
    rangeEnd,
    cancelSingleDate,
  };
}

export interface OvertimeWeekPlan {
  ok: boolean;
  reason?: string;
  ktmToday: string;
  dailyMaxHours: number;
  weeklyMaxHours: number;
  maxDaysPast: number;
  maxDaysAhead: number;
  weekStart: string;
  weekEnd: string;
  existingWeekHours: number;
  freeDatesInWeek: string[];
}

export async function prepareOvertimeWeekPlan(
  devReq: APIRequestContext
): Promise<OvertimeWeekPlan> {
  const ktmToday = getKathmanduTodayStr();
  const year = parseInt(ktmToday.slice(0, 4), 10);

  const [meRes, otRes, leaveRes, holidays] = await Promise.all([
    apiRequestJson<{ employeeProfile?: { workingDaysPerWeek?: number } | null }>(
      devReq,
      'GET',
      '/api/employees/me'
    ),
    apiRequestJson<{
      items?: Array<{ workDate: string; hours: number | string; status: string }>;
      policy?: {
        dailyMaxHours: number;
        weeklyMaxHours: number;
        maxDaysPast: number;
        maxDaysAhead: number;
      };
    }>(devReq, 'GET', '/api/overtime/requests/my?status=all&limit=100'),
    apiRequestJson<{
      items?: Array<{ startDate: string; endDate: string; status: string }>;
    }>(devReq, 'GET', `/api/leave/requests/my?year=${year}`),
    getNonOptionalHolidayDates(devReq, year),
  ]);

  const workingDaysPerWeek = meRes.data?.employeeProfile?.workingDaysPerWeek ?? 5;
  const policy = otRes.data?.policy ?? {
    dailyMaxHours: 4,
    weeklyMaxHours: 12,
    maxDaysPast: 30,
    maxDaysAhead: 7,
  };

  if (otRes.status !== 200) {
    return {
      ok: false,
      reason: `GET /api/overtime/requests/my failed: HTTP ${otRes.status}`,
      ktmToday,
      ...policy,
      weekStart: '',
      weekEnd: '',
      existingWeekHours: 0,
      freeDatesInWeek: [],
    };
  }

  const activeOtByDate = new Map<string, number>();
  for (const item of otRes.data?.items ?? []) {
    if (item.status === 'pending' || item.status === 'approved') {
      const d = item.workDate.slice(0, 10);
      activeOtByDate.set(d, (activeOtByDate.get(d) ?? 0) + Number(item.hours));
    }
  }

  const approvedLeaveDates = new Set<string>();
  for (const lr of leaveRes.data?.items ?? []) {
    if (lr.status === 'approved') {
      let cur = lr.startDate.slice(0, 10);
      const end = lr.endDate.slice(0, 10);
      let guard = 0;
      while (cur <= end && guard < 400) {
        approvedLeaveDates.add(cur);
        cur = addCalendarDaysYmd(cur, 1);
        guard += 1;
      }
    }
  }

  const minDate = addCalendarDaysYmd(ktmToday, -policy.maxDaysPast);
  const maxDate = addCalendarDaysYmd(ktmToday, policy.maxDaysAhead);

  // Candidate weeks: current week, prior week, next week, two weeks back.
  const weekCandidates: string[] = [];
  const seenWeeks = new Set<string>();
  for (const offset of [0, -7, 7, -14, -21]) {
    const { weekStart } = getKathmanduWeekBounds(addCalendarDaysYmd(ktmToday, offset));
    if (!seenWeeks.has(weekStart)) {
      seenWeeks.add(weekStart);
      weekCandidates.push(weekStart);
    }
  }

  let bestPartial: OvertimeWeekPlan | null = null;

  for (const weekStart of weekCandidates) {
    const weekEnd = addCalendarDaysYmd(weekStart, 6);
    let existingWeekCents = 0;
    for (const [d, hrs] of activeOtByDate.entries()) {
      if (d >= weekStart && d <= weekEnd) {
        existingWeekCents += Math.round(hrs * 100);
      }
    }

    const freeDatesInWeek: string[] = [];
    for (let d = weekStart; d <= weekEnd; d = addCalendarDaysYmd(d, 1)) {
      if (
        d >= minDate &&
        d <= maxDate &&
        isWorkingDayForCount(d, workingDaysPerWeek) &&
        !holidays.has(d) &&
        !approvedLeaveDates.has(d) &&
        !activeOtByDate.has(d)
      ) {
        freeDatesInWeek.push(d);
      }
    }

    const existingWeekHours = Math.round(existingWeekCents) / 100;
    const maxAdditional = freeDatesInWeek.length * policy.dailyMaxHours;
    const candidatePlan: OvertimeWeekPlan = {
      ok: true,
      ktmToday,
      ...policy,
      weekStart,
      weekEnd,
      existingWeekHours,
      freeDatesInWeek,
    };

    // Ideal week: enough free days so 2h (PW2-OT-01) + cap-exceeding sum (PW2-OT-05) both fit
    if (
      freeDatesInWeek.length >= 2 &&
      existingWeekHours + 2 <= policy.weeklyMaxHours &&
      existingWeekHours + maxAdditional > policy.weeklyMaxHours
    ) {
      return candidatePlan;
    }

    if (!bestPartial && freeDatesInWeek.length >= 1 && existingWeekHours + 2 <= policy.weeklyMaxHours) {
      bestPartial = candidatePlan;
    }
  }

  if (bestPartial) {
    return bestPartial;
  }

  const currentBounds = getKathmanduWeekBounds(ktmToday);
  let currentUsed = 0;
  for (const [d, hrs] of activeOtByDate.entries()) {
    if (d >= currentBounds.weekStart && d <= currentBounds.weekEnd) {
      currentUsed += hrs;
    }
  }

  return {
    ok: false,
    reason: `No eligible week within [${minDate}, ${maxDate}] has headroom for overtime (current week ${currentBounds.weekStart}..${currentBounds.weekEnd} used=${currentUsed}h / weeklyMax=${policy.weeklyMaxHours}h)`,
    ktmToday,
    ...policy,
    weekStart: currentBounds.weekStart,
    weekEnd: currentBounds.weekEnd,
    existingWeekHours: currentUsed,
    freeDatesInWeek: [],
  };
}

export async function findFreeWorkLogDate(
  devReq: APIRequestContext
): Promise<{ ok: boolean; date: string; roleId: string; roleName: string; reason?: string }> {
  const ktmToday = getKathmanduTodayStr();
  const year = parseInt(ktmToday.slice(0, 4), 10);

  const [meRes, rolesRes, holidays] = await Promise.all([
    apiRequestJson<{ employeeProfile?: { workingDaysPerWeek?: number } | null }>(
      devReq,
      'GET',
      '/api/employees/me'
    ),
    apiRequestJson<Array<{ id: string; name: string }> | { items?: Array<{ id: string; name: string }> }>(
      devReq,
      'GET',
      '/api/work-roles/my-roles'
    ),
    getNonOptionalHolidayDates(devReq, year),
  ]);

  const workingDaysPerWeek = meRes.data?.employeeProfile?.workingDaysPerWeek ?? 5;
  const roles = Array.isArray(rolesRes.data)
    ? rolesRes.data
    : Array.isArray(rolesRes.data?.items)
    ? rolesRes.data.items
    : [];

  if (rolesRes.status !== 200 || roles.length === 0) {
    return {
      ok: false,
      date: '',
      roleId: '',
      roleName: '',
      reason: `No assigned work roles for demo_dev (HTTP ${rolesRes.status})`,
    };
  }

  const chosenRole =
    roles.find((r) => r.name.includes('Full Stack')) ?? roles[0]!;

  // Check weeks backwards up to 84 days in Kathmandu window (-90..+1)
  for (let weekOffset = 0; weekOffset >= -77; weekOffset -= 7) {
    const { weekStart } = getKathmanduWeekBounds(addCalendarDaysYmd(ktmToday, weekOffset));
    const weekRes = await apiRequestJson<{
      workLogs?: Array<{ date: string; status: string }>;
    }>(devReq, 'GET', `/api/work-logs/by-week?startDate=${weekStart}`);

    if (weekRes.status !== 200) {
      return {
        ok: false,
        date: '',
        roleId: chosenRole.id,
        roleName: chosenRole.name,
        reason: `GET /api/work-logs/by-week failed: HTTP ${weekRes.status}`,
      };
    }

    const existingByDate = new Map<string, string>();
    for (const wl of weekRes.data?.workLogs ?? []) {
      existingByDate.set(wl.date.slice(0, 10), wl.status);
    }

    const weekEnd = addCalendarDaysYmd(weekStart, 6);
    for (let d = weekEnd < ktmToday ? weekEnd : ktmToday; d >= weekStart; d = addCalendarDaysYmd(d, -1)) {
      if (
        d >= addCalendarDaysYmd(ktmToday, -85) &&
        isWorkingDayForCount(d, workingDaysPerWeek) &&
        !holidays.has(d) &&
        !existingByDate.has(d)
      ) {
        return { ok: true, date: d, roleId: chosenRole.id, roleName: chosenRole.name };
      }
    }
  }

  return {
    ok: false,
    date: '',
    roleId: chosenRole.id,
    roleName: chosenRole.name,
    reason: 'No empty working date found in last 84 days for demo_dev work log',
  };
}

export interface Tier2TimeLogFixture {
  ok: boolean;
  reason?: string;
  projectId: string;
  taskId: string;
  workDate: string;
}

export async function ensureTier2TimeLogFixture(
  adminReq: APIRequestContext,
  pmReq: APIRequestContext,
  designerReq: APIRequestContext,
  users: Tier1Meta['users']
): Promise<Tier2TimeLogFixture> {
  const PROJECT_NAME = 'QA FIXTURES: Playwright Tier 2 TimeLog Project';
  const TASK_TITLE = 'QA FIXTURES: Playwright Tier 2 TimeLog Task';

  if (!users.demo_designer?.id) {
    return {
      ok: false,
      reason: 'demo_designer metadata missing from tier2-meta.json',
      projectId: '',
      taskId: '',
      workDate: '',
    };
  }

  const listRes = await apiRequestJson<{
    items?: Array<{ id: string; name: string }>;
  }>(adminReq, 'GET', '/api/projects?limit=100');
  if (listRes.status !== 200 || !Array.isArray(listRes.data?.items)) {
    return {
      ok: false,
      reason: `GET /api/projects failed: HTTP ${listRes.status}`,
      projectId: '',
      taskId: '',
      workDate: '',
    };
  }

  let projectId = listRes.data.items.find((p) => p.name === PROJECT_NAME)?.id ?? '';
  if (!projectId) {
    const createProj = await apiRequestJson<{ id?: string }>(pmReq, 'POST', '/api/projects', {
      name: PROJECT_NAME,
      description: 'QA FIXTURES disposable project for Playwright Tier 2 Time Logs',
    });
    if (createProj.status !== 201 || !createProj.data?.id) {
      return {
        ok: false,
        reason: `POST /api/projects failed: HTTP ${createProj.status} ${createProj.rawText}`,
        projectId: '',
        taskId: '',
        workDate: '',
      };
    }
    projectId = createProj.data.id;
  }

  const detailRes = await apiRequestJson<{
    members?: Array<{ userId: string; projectRole: string }>;
  }>(adminReq, 'GET', `/api/projects/${projectId}`);
  const existingMembers = new Set((detailRes.data?.members ?? []).map((m) => m.userId));

  const required: Array<{ userId: string; projectRole: 'manager' | 'member' }> = [
    { userId: users.demo_pm.id, projectRole: 'manager' },
    { userId: users.demo_designer.id, projectRole: 'member' },
    { userId: users.demo_dev.id, projectRole: 'member' },
  ];

  for (const m of required) {
    if (!existingMembers.has(m.userId)) {
      const addRes = await apiRequestJson(
        adminReq,
        'POST',
        `/api/projects/${projectId}/members`,
        m
      );
      if (addRes.status !== 201 && addRes.status !== 409) {
        return {
          ok: false,
          reason: `POST /api/projects/${projectId}/members failed for ${m.userId}: HTTP ${addRes.status}`,
          projectId: '',
          taskId: '',
          workDate: '',
        };
      }
    }
  }

  const tasksRes = await apiRequestJson<{
    items?: Array<{ id: string; title: string }>;
  }>(adminReq, 'GET', `/api/projects/${projectId}/tasks?limit=50`);
  let taskId = (tasksRes.data?.items ?? []).find((t) => t.title === TASK_TITLE)?.id ?? '';

  if (!taskId) {
    const createTask = await apiRequestJson<{ id?: string }>(
      pmReq,
      'POST',
      `/api/projects/${projectId}/tasks`,
      {
        title: TASK_TITLE,
        assigneeUserId: users.demo_designer.id,
      }
    );
    if (createTask.status !== 201 || !createTask.data?.id) {
      return {
        ok: false,
        reason: `POST /api/projects/${projectId}/tasks failed: HTTP ${createTask.status}`,
        projectId: '',
        taskId: '',
        workDate: '',
      };
    }
    taskId = createTask.data.id;
  }

  // Pick a working day in [-30d, today] where demo_designer has <= 20h logged on this project
  const ktmToday = getKathmanduTodayStr();
  const tlRes = await apiRequestJson<{
    items?: Array<{ workDate: string; hours: number | string }>;
  }>(designerReq, 'GET', `/api/projects/${projectId}/time-logs?limit=100`);

  const hoursByDate = new Map<string, number>();
  for (const row of tlRes.data?.items ?? []) {
    const d = row.workDate.slice(0, 10);
    hoursByDate.set(d, (hoursByDate.get(d) ?? 0) + Number(row.hours));
  }

  let chosenWorkDate = ktmToday;
  for (let delta = 0; delta >= -30; delta -= 1) {
    const candidate = addCalendarDaysYmd(ktmToday, delta);
    if (isWorkingDayForCount(candidate, 5) && (hoursByDate.get(candidate) ?? 0) <= 20) {
      chosenWorkDate = candidate;
      break;
    }
  }

  return {
    ok: true,
    projectId,
    taskId,
    workDate: chosenWorkDate,
  };
}
