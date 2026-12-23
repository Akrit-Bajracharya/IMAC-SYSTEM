import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../ui/dialog.js';
import { Button } from '../ui/button.js';
import { Input } from '../ui/input.js';
import { Label } from '../ui/label.js';
import { Select } from '../ui/select.js';
import { Alert, AlertDescription } from '../ui/alert.js';
import { ActiveManagerPicker } from './ActiveManagerPicker.js';
import { EmployeePhotoControl } from '../common/EmployeePhotoControl.js';
import type { AdminUser } from '../../types/index.js';
import { updateEmployeeProfile, updateUserRole } from '../../api/adminUsers.js';
import { useAuth } from '../../hooks/useAuth.js';
import {
  buildProfileUpdatePayload,
  getProfileModalInitialValues,
  resolveUserProfileError,
  type ProfileFormValues,
} from '../../lib/userProfileHelpers.js';

interface EmployeeProfileModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: AdminUser | null;
  onSuccess: () => void;
}

export function EmployeeProfileModal({
  open,
  onOpenChange,
  user,
  onSuccess,
}: EmployeeProfileModalProps) {
  const { t } = useTranslation();
  const { user: currentUser } = useAuth();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isSystemAdmin = currentUser?.systemRole === 'system_admin';
  const isEditingSelf = currentUser?.id === user?.id;

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<ProfileFormValues>({
    defaultValues: {
      systemRole: 'employee',
      employeeCode: '',
      department: '',
      jobTitle: '',
      startDate: '',
      standardShiftHours: 8,
      workingDaysPerWeek: 5,
      managerUserId: '',
    },
  });

  const selectedManagerId = watch('managerUserId');

  useEffect(() => {
    if (open && user) {
      setErrorMsg(null);
      reset(getProfileModalInitialValues(user));
    }
  }, [open, user, reset]);

  const onSubmit = async (data: ProfileFormValues) => {
    if (!user) return;
    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      // 1. Update system role if changed and actor is system admin and not self
      if (isSystemAdmin && !isEditingSelf && data.systemRole && data.systemRole !== user.systemRole) {
        await updateUserRole(user.id, data.systemRole);
      }

      // 2. Update employee profile with normalized null/date/manager payload
      const payload = buildProfileUpdatePayload(data, user);
      await updateEmployeeProfile(user.id, payload);

      onSuccess();
      onOpenChange(false);
    } catch (err: unknown) {
      const resolved = resolveUserProfileError(err);
      setErrorMsg(t(resolved.messageKey, resolved.defaultMessage));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onClose={() => onOpenChange(false)} className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('admin.users.profileModal.title')}</DialogTitle>
          <DialogDescription>
            {t('admin.users.profileModal.description', {
              name: user?.displayName,
              username: user?.username,
            })}
          </DialogDescription>
        </DialogHeader>

        {errorMsg && (
          <Alert variant="destructive" className="mb-4">
            <AlertDescription>{errorMsg}</AlertDescription>
          </Alert>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Employee Photo */}
            {user && (
              <div className="space-y-1.5 sm:col-span-2 pb-2 border-b">
                <Label>{t('profile.photo.label', { defaultValue: 'Profile photo' })}</Label>
                <EmployeePhotoControl
                  targetId={user.id}
                  name={user.displayName || user.username}
                  photoUrl={user.photoUrl ?? null}
                />
              </div>
            )}

            {/* System Role */}
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="systemRole">
                {t('admin.users.fields.systemRole')}
              </Label>
              <Select
                id="systemRole"
                disabled={!isSystemAdmin || isEditingSelf}
                {...register('systemRole')}
              >
                <option value="employee">{t('roles.employee')}</option>
                <option value="project_manager">{t('roles.project_manager')}</option>
                <option value="hr_admin">{t('roles.hr_admin')}</option>
                <option value="system_admin">{t('roles.system_admin')}</option>
                <option value="viewer">{t('roles.viewer')}</option>
              </Select>
              {isEditingSelf && (
                <p className="text-xs text-muted-foreground">
                  {t('admin.users.profileModal.selfRoleNote')}
                </p>
              )}
              {!isSystemAdmin && (
                <p className="text-xs text-muted-foreground">
                  {t('admin.users.profileModal.hrRoleNote')}
                </p>
              )}
            </div>

            {/* Employee Code */}
            <div className="space-y-1.5">
              <Label htmlFor="employeeCode">
                {t('admin.users.fields.employeeCode')}
              </Label>
              <Input
                id="employeeCode"
                {...register('employeeCode', { required: true })}
                placeholder="e.g. EMP-101"
              />
              {errors.employeeCode && (
                <p className="text-xs text-destructive">
                  {t('common.required')}
                </p>
              )}
            </div>

            {/* Department */}
            <div className="space-y-1.5">
              <Label htmlFor="department">
                {t('admin.users.fields.department')}
              </Label>
              <Input
                id="department"
                {...register('department')}
                placeholder="e.g. Engineering"
              />
            </div>

            {/* Job Title */}
            <div className="space-y-1.5">
              <Label htmlFor="jobTitle">
                {t('admin.users.fields.jobTitle')}
              </Label>
              <Input
                id="jobTitle"
                {...register('jobTitle')}
                placeholder="e.g. Senior Software Engineer"
              />
            </div>

            {/* Start Date */}
            <div className="space-y-1.5">
              <Label htmlFor="startDate">
                {t('admin.users.fields.startDate')}
              </Label>
              <Input id="startDate" type="date" {...register('startDate')} />
            </div>

            {/* Shift Hours */}
            <div className="space-y-1.5">
              <Label htmlFor="standardShiftHours">
                {t('admin.users.fields.standardShiftHours')}
              </Label>
              <Input
                id="standardShiftHours"
                type="number"
                step="0.5"
                min="1"
                max="24"
                {...register('standardShiftHours', {
                  valueAsNumber: true,
                  min: 1,
                  max: 24,
                })}
              />
            </div>

            {/* Working Days Per Week */}
            <div className="space-y-1.5">
              <Label htmlFor="workingDaysPerWeek">
                {t('admin.users.fields.workingDaysPerWeek')}
              </Label>
              <Input
                id="workingDaysPerWeek"
                type="number"
                min="1"
                max="7"
                {...register('workingDaysPerWeek', {
                  valueAsNumber: true,
                  min: 1,
                  max: 7,
                })}
              />
            </div>

            {/* Manager Searchable Active-User Picker */}
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="edit-manager-search">
                {t('admin.users.fields.managerUserId')}
              </Label>
              <ActiveManagerPicker
                inputId="edit-manager-search"
                value={selectedManagerId || null}
                excludeUserId={user?.id}
                disabled={isSubmitting}
                onChange={(nextId) =>
                  setValue('managerUserId', nextId ?? '', { shouldDirty: true })
                }
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? t('common.saving') : t('common.saveChanges')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
