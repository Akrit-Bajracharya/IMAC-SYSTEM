import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  Users,
  Search,
  Plus,
  KeyRound,
  UserCheck,
  UserX,
  Briefcase,
  Edit2,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { fetchAdminUsers, deactivateUser, reactivateUser, resetUserPassword } from '../../api/adminUsers.js';
import type { AdminUser } from '../../types/index.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Select } from '../../components/ui/select.js';
import { Badge } from '../../components/ui/badge.js';
import { Alert, AlertDescription } from '../../components/ui/alert.js';
import { CreateUserModal } from '../../components/admin/CreateUserModal.js';
import { EmployeeProfileModal } from '../../components/admin/EmployeeProfileModal.js';
import { ConfirmationModal } from '../../components/common/ConfirmationModal.js';
import { TemporaryPasswordModal } from '../../components/common/TemporaryPasswordModal.js';
import { DataTable, type DataTableColumn } from '../../components/common/DataTable.js';
import { Avatar } from '../../components/common/Avatar.js';
import { ActionButtons, type ActionButtonItem } from '../../components/common/ActionButtons.js';
import { EmptyState } from '../../components/common/EmptyState.js';
import { useAuth } from '../../hooks/useAuth.js';

export function UsersListPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();
  const isSystemAdmin = currentUser?.systemRole === 'system_admin';

  // Search & Filter state
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Modals state
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);
  const [deactivatingUser, setDeactivatingUser] = useState<AdminUser | null>(null);
  const [reactivatingUser, setReactivatingUser] = useState<AdminUser | null>(null);
  const [resettingUser, setResettingUser] = useState<AdminUser | null>(null);
  const [tempPasswordState, setTempPasswordState] = useState<{
    username: string;
    temporaryPassword: string;
  } | null>(null);

  // Success & Error message banner state
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const showSuccess = (msg: string) => {
    setSuccessBanner(msg);
    setTimeout(() => setSuccessBanner(null), 5000);
  };

  // Queries & Mutations
  const {
    data: users = [],
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: fetchAdminUsers,
  });

  const deactivateMutation = useMutation({
    mutationFn: (userId: string) => deactivateUser(userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      setActionError(null);
      showSuccess(t('admin.users.notifications.deactivated'));
      setDeactivatingUser(null);
    },
    onError: (err: any) => {
      setActionError(
        err?.response?.data?.message ||
          t('admin.users.errors.deactivateFailed', {
            defaultValue: 'Failed to deactivate user account.',
          })
      );
      setDeactivatingUser(null);
    },
  });

  const reactivateMutation = useMutation({
    mutationFn: (userId: string) => reactivateUser(userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      setActionError(null);
      showSuccess(t('admin.users.notifications.reactivated'));
      setReactivatingUser(null);
    },
    onError: (err: any) => {
      setActionError(
        err?.response?.data?.message ||
          t('admin.users.errors.reactivateFailed', {
            defaultValue: 'Failed to reactivate user account.',
          })
      );
      setReactivatingUser(null);
    },
  });

  const resetPasswordMutation = useMutation({
    mutationFn: (userId: string) => resetUserPassword(userId),
    onSuccess: (data, userId) => {
      const targetUser = users.find((u) => u.id === userId);
      setResettingUser(null);
      setTempPasswordState({
        username: targetUser?.username || userId,
        temporaryPassword: data.temporaryPassword,
      });
      showSuccess(t('admin.users.notifications.passwordReset'));
    },
  });

  // Filtered users
  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.systemRole !== roleFilter) return false;
      if (statusFilter === 'active' && !u.isActive) return false;
      if (statusFilter === 'inactive' && u.isActive) return false;

      if (search.trim()) {
        const query = search.toLowerCase();
        const matchesName = u.displayName.toLowerCase().includes(query);
        const matchesUsername = u.username.toLowerCase().includes(query);
        const matchesCode = u.employeeProfile?.employeeCode?.toLowerCase().includes(query) ?? false;
        const matchesDept = u.employeeProfile?.department?.toLowerCase().includes(query) ?? false;
        const matchesJob = u.employeeProfile?.jobTitle?.toLowerCase().includes(query) ?? false;
        return matchesName || matchesUsername || matchesCode || matchesDept || matchesJob;
      }

      return true;
    });
  }, [users, roleFilter, statusFilter, search]);

  const columns: DataTableColumn<AdminUser>[] = [
    {
      key: 'user',
      header: t('admin.users.table.user'),
      render: (u) => {
        const isSelf = currentUser?.id === u.id;
        return (
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar name={u.displayName} size="sm" />
            <div className="min-w-0">
              <div className="font-bold text-foreground truncate">
                {u.displayName}
                {isSelf && (
                  <span className="ml-1.5 text-xs text-primary font-semibold">
                    ({t('common.you')})
                  </span>
                )}
              </div>
              <div className="text-xs text-muted-foreground truncate">@{u.username}</div>
            </div>
          </div>
        );
      },
    },
    {
      key: 'role',
      header: t('admin.users.table.role'),
      render: (u) => (
        <Badge variant="secondary" className="capitalize text-xs font-bold">
          {t(`roles.${u.systemRole}`, { defaultValue: u.systemRole })}
        </Badge>
      ),
    },
    {
      key: 'employeeCode',
      header: t('admin.users.table.employeeCode'),
      render: (u) => (
        <span className="font-mono text-xs">
          {u.employeeProfile?.employeeCode || '—'}
        </span>
      ),
    },
    {
      key: 'department',
      header: t('admin.users.table.department'),
      render: (u) => (
        <div className="flex flex-col">
          <span className="text-xs font-bold">
            {u.employeeProfile?.department || '—'}
          </span>
          <span className="text-xs text-muted-foreground">
            {u.employeeProfile?.jobTitle || '—'}
          </span>
        </div>
      ),
    },
    {
      key: 'status',
      header: t('admin.users.table.status'),
      render: (u) =>
        u.isActive ? (
          <span className="inline-flex items-center rounded-full bg-imac-approve px-3 py-0.5 text-xs font-extrabold text-white">
            {t('admin.users.status.active')}
          </span>
        ) : (
          <span className="inline-flex items-center rounded-full bg-imac-cancelled px-3 py-0.5 text-xs font-extrabold text-white">
            {t('admin.users.status.inactive')}
          </span>
        ),
    },
    {
      key: 'actions',
      header: t('admin.users.table.actions'),
      align: 'right',
      render: (u) => {
        const isSelf = currentUser?.id === u.id;
        const actions: ActionButtonItem[] = [
          {
            key: 'edit',
            label: t('admin.users.actions.editProfile'),
            variant: 'view',
            icon: <Edit2 className="h-4 w-4" />,
            onClick: () => setEditingUser(u),
          },
          ...(isSystemAdmin
            ? [
                {
                  key: 'work-roles',
                  label: t('admin.users.actions.assignWorkRoles'),
                  variant: 'neutral' as const,
                  icon: <Briefcase className="h-4 w-4" />,
                  onClick: () => navigate(`/admin/users/${u.id}/work-roles`),
                },
                {
                  key: 'reset-password',
                  label: isSelf
                    ? t('admin.users.tooltips.cannotResetSelf')
                    : t('admin.users.actions.resetPassword'),
                  variant: 'neutral' as const,
                  icon: <KeyRound className="h-4 w-4" />,
                  disabled: isSelf,
                  onClick: () => setResettingUser(u),
                },
                u.isActive
                  ? {
                      key: 'deactivate',
                      label: isSelf
                        ? t('admin.users.tooltips.cannotDeactivateSelf')
                        : t('admin.users.actions.deactivate'),
                      variant: 'reject' as const,
                      icon: <UserX className="h-4 w-4" />,
                      disabled: isSelf,
                      onClick: () => {
                        setActionError(null);
                        setDeactivatingUser(u);
                      },
                    }
                  : {
                      key: 'reactivate',
                      label: t('admin.users.actions.reactivate'),
                      variant: 'approve' as const,
                      icon: <UserCheck className="h-4 w-4" />,
                      onClick: () => {
                        setActionError(null);
                        setReactivatingUser(u);
                      },
                    },
              ]
            : []),
        ];
        return <ActionButtons actions={actions} />;
      },
    },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">
            {t('admin.users.pageTitle')}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t('admin.users.pageSubtitle')}
          </p>
        </div>
        {isSystemAdmin && (
          <Button onClick={() => setIsCreateOpen(true)} className="gap-2 rounded-full">
            <Plus className="h-4 w-4" />
            <span>{t('admin.users.actions.createUser')}</span>
          </Button>
        )}
      </div>

      {/* Success Banner */}
      {successBanner && (
        <Alert className="border-imac-approve/40 bg-imac-approve/10 text-foreground">
          <CheckCircle2 className="h-4 w-4 text-imac-approve" />
          <AlertDescription>{successBanner}</AlertDescription>
        </Alert>
      )}

      {/* Action Error Banner */}
      {actionError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}

      {/* Filters Bar */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3 imac-card p-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={t('admin.users.filters.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 rounded-full"
          />
        </div>

        <div className="w-full md:w-48">
          <Select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
          >
            <option value="all">{t('admin.users.filters.allRoles')}</option>
            <option value="system_admin">{t('roles.system_admin')}</option>
            <option value="hr_admin">{t('roles.hr_admin')}</option>
            <option value="project_manager">{t('roles.project_manager')}</option>
            <option value="employee">{t('roles.employee')}</option>
            <option value="viewer">{t('roles.viewer')}</option>
          </Select>
        </div>

        <div className="w-full md:w-40">
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">{t('admin.users.filters.allStatuses')}</option>
            <option value="active">{t('admin.users.filters.active')}</option>
            <option value="inactive">{t('admin.users.filters.inactive')}</option>
          </Select>
        </div>

        <Button
          variant="outline"
          size="icon"
          onClick={() => refetch()}
          title={t('common.refresh')}
          className="shrink-0 rounded-full"
        >
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>

      {/* Main Table / State View */}
      {isLoading ? (
        <div className="flex flex-col items-center justify-center p-12 imac-card text-center space-y-3">
          <RefreshCw className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm font-medium text-muted-foreground">
            {t('admin.users.states.loading')}
          </p>
        </div>
      ) : isError ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{t('admin.users.errors.loadFailed')}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void refetch();
              }}
              className="gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t('common.retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <DataTable
          testId="users-table"
          columns={columns}
          data={filteredUsers}
          getRowKey={(u) => u.id}
          emptyState={
            <EmptyState
              icon={<Users className="h-6 w-6" />}
              title={t('admin.users.states.emptyTitle')}
              description={
                users.length === 0
                  ? t('admin.users.states.emptyDescription')
                  : t('admin.users.states.noMatches')
              }
              action={
                users.length === 0 && isSystemAdmin ? (
                  <Button onClick={() => setIsCreateOpen(true)} className="gap-2 rounded-full">
                    <Plus className="h-4 w-4" />
                    <span>{t('admin.users.actions.createUser')}</span>
                  </Button>
                ) : undefined
              }
            />
          }
        />
      )}

      {/* Modal: Create User */}
      <CreateUserModal
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        onSuccess={(createdUser, tempPassword) => {
          queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
          setTempPasswordState({
            username: createdUser.username,
            temporaryPassword: tempPassword,
          });
          showSuccess(t('admin.users.notifications.created'));
        }}
      />

      {/* Modal: Edit Profile & Role */}
      <EmployeeProfileModal
        open={!!editingUser}
        onOpenChange={(open) => !open && setEditingUser(null)}
        user={editingUser}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
          showSuccess(t('admin.users.notifications.profileUpdated'));
        }}
      />

      {/* Modal: Deactivate Confirmation */}
      <ConfirmationModal
        open={!!deactivatingUser}
        onOpenChange={(open) => !open && setDeactivatingUser(null)}
        title={t('admin.users.confirmDeactivate.title')}
        description={t('admin.users.confirmDeactivate.description', {
          name: deactivatingUser?.displayName,
          username: deactivatingUser?.username,
        })}
        confirmLabel={t('admin.users.confirmDeactivate.confirmButton')}
        variant="destructive"
        isLoading={deactivateMutation.isPending}
        onConfirm={() => {
          if (deactivatingUser) {
            deactivateMutation.mutate(deactivatingUser.id);
          }
        }}
      />

      {/* Modal: Reactivate Confirmation */}
      <ConfirmationModal
        open={!!reactivatingUser}
        onOpenChange={(open) => !open && setReactivatingUser(null)}
        title={t('admin.users.confirmReactivate.title')}
        description={t('admin.users.confirmReactivate.description', {
          name: reactivatingUser?.displayName,
          username: reactivatingUser?.username,
        })}
        confirmLabel={t('admin.users.confirmReactivate.confirmButton')}
        variant="default"
        isLoading={reactivateMutation.isPending}
        onConfirm={() => {
          if (reactivatingUser) {
            setActionError(null);
            reactivateMutation.mutate(reactivatingUser.id);
          }
        }}
      />

      {/* Modal: Reset Password Confirmation */}
      <ConfirmationModal
        open={!!resettingUser}
        onOpenChange={(open) => !open && setResettingUser(null)}
        title={t('admin.users.confirmReset.title')}
        description={t('admin.users.confirmReset.description', {
          name: resettingUser?.displayName,
        })}
        confirmLabel={t('admin.users.confirmReset.confirmButton')}
        isLoading={resetPasswordMutation.isPending}
        onConfirm={() => {
          if (resettingUser) {
            resetPasswordMutation.mutate(resettingUser.id);
          }
        }}
      />

      {/* Modal: One-Time Temporary Password Display */}
      {tempPasswordState && (
        <TemporaryPasswordModal
          open={!!tempPasswordState}
          onOpenChange={(open) => !open && setTempPasswordState(null)}
          username={tempPasswordState.username}
          temporaryPassword={tempPasswordState.temporaryPassword}
        />
      )}
    </div>
  );
}
