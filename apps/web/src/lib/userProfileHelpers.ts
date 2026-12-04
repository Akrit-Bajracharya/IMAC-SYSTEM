import type { UpdateEmployeeProfileInput } from '../api/adminUsers.js';
import type { AdminUser, DirectoryEmployee, SystemRole } from '../types/index.js';
import { resolveWorkLogErrorInfo } from './workLogReviewHelpers.js';

export interface ProfileFormValues {
  systemRole: SystemRole;
  employeeCode: string;
  department: string;
  jobTitle: string;
  startDate: string;
  standardShiftHours: number;
  workingDaysPerWeek: number;
  managerUserId: string;
}

export function formatProfileStartDateForInput(startDate: unknown): string {
  if (typeof startDate !== 'string') return '';
  const trimmed = startDate.trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

export function getProfileModalInitialValues(user: AdminUser): ProfileFormValues {
  const profile = user.employeeProfile;
  const shiftHours =
    typeof profile?.standardShiftHours === 'number' &&
    Number.isFinite(profile.standardShiftHours)
      ? profile.standardShiftHours
      : 8;
  const workingDays =
    typeof profile?.workingDaysPerWeek === 'number' &&
    Number.isFinite(profile.workingDaysPerWeek)
      ? profile.workingDaysPerWeek
      : 5;

  return {
    systemRole: user.systemRole,
    employeeCode:
      typeof profile?.employeeCode === 'string' && profile.employeeCode.trim().length > 0
        ? profile.employeeCode.trim()
        : `EMP-${user.username.toUpperCase()}`,
    department: typeof profile?.department === 'string' ? profile.department : '',
    jobTitle: typeof profile?.jobTitle === 'string' ? profile.jobTitle : '',
    startDate: formatProfileStartDateForInput(profile?.startDate),
    standardShiftHours: shiftHours,
    workingDaysPerWeek: workingDays,
    managerUserId:
      typeof profile?.managerUserId === 'string' ? profile.managerUserId : '',
  };
}

export function buildProfileUpdatePayload(
  data: Partial<ProfileFormValues>,
  user: Pick<AdminUser, 'id' | 'username' | 'employeeProfile'>
): UpdateEmployeeProfileInput {
  const codeTrimmed = typeof data.employeeCode === 'string' ? data.employeeCode.trim() : '';
  const deptTrimmed = typeof data.department === 'string' ? data.department.trim() : '';
  const titleTrimmed = typeof data.jobTitle === 'string' ? data.jobTitle.trim() : '';
  const dateTrimmed = typeof data.startDate === 'string' ? data.startDate.trim() : '';
  const managerTrimmed =
    typeof data.managerUserId === 'string' ? data.managerUserId.trim() : '';

  const fallbackCode =
    user.employeeProfile?.employeeCode?.trim() || `EMP-${user.username.toUpperCase()}`;

  const shiftNum = Number(data.standardShiftHours);
  const workingNum = Number(data.workingDaysPerWeek);

  return {
    employeeCode: codeTrimmed || fallbackCode,
    department: deptTrimmed || null,
    jobTitle: titleTrimmed || null,
    startDate: dateTrimmed || null,
    standardShiftHours:
      Number.isFinite(shiftNum) && shiftNum >= 1 && shiftNum <= 24 ? shiftNum : 8,
    workingDaysPerWeek:
      Number.isInteger(workingNum) && workingNum >= 1 && workingNum <= 7
        ? workingNum
        : 5,
    managerUserId:
      managerTrimmed && managerTrimmed !== user.id ? managerTrimmed : null,
  };
}

export function filterManagerCandidates(
  directory: readonly DirectoryEmployee[],
  searchQuery: string,
  excludeUserId?: string | null
): DirectoryEmployee[] {
  const q = searchQuery.trim().toLowerCase();
  return directory.filter((emp) => {
    if (emp.isActive === false) return false;
    if (excludeUserId && emp.id === excludeUserId) return false;
    if (!q) return true;
    const nameMatch = emp.displayName.toLowerCase().includes(q);
    const usernameMatch =
      typeof emp.username === 'string' && emp.username.toLowerCase().includes(q);
    return nameMatch || usernameMatch;
  });
}

export function resolveUserProfileError(error: unknown): {
  messageKey: string;
  defaultMessage: string;
} {
  const info = resolveWorkLogErrorInfo(error);
  if (info.isNetworkError) {
    return {
      messageKey: 'common.networkError',
      defaultMessage:
        'Unable to connect to the server. Please check your connection and try again.',
    };
  }
  if (info.status === 409) {
    return {
      messageKey: 'admin.users.profileModal.errorConflict',
      defaultMessage: 'Employee code is already assigned to another staff member.',
    };
  }
  if (info.status === 403) {
    return {
      messageKey: 'common.forbidden',
      defaultMessage: 'You do not have permission to perform this action.',
    };
  }
  if (info.status === 400) {
    return {
      messageKey: 'admin.users.profileModal.errorValidation',
      defaultMessage: 'Please check the entered profile details and try again.',
    };
  }
  return {
    messageKey: 'admin.users.profileModal.errorGeneric',
    defaultMessage: 'Failed to update employee profile.',
  };
}
