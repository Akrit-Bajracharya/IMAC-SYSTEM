import { useLayoutEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { LucideIcon } from 'lucide-react';
import { LogOut, Menu, Moon, Sun, X } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';
import { fetchEmployeeDetails } from '../../api/directory.js';
import { cn } from '../../lib/utils.js';
import { Avatar } from '../common/Avatar.js';
import { NotificationBell } from './NotificationBell.js';

export interface PortalNavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end: boolean;
}

interface PortalShellProps {
  navItems: readonly PortalNavItem[];
  pageTitle: string;
  photoSrc?: string | null;
}

export function PortalShell({ navItems, pageTitle, photoSrc }: PortalShellProps) {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkOverride, setDarkOverride] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return document.documentElement.getAttribute('data-theme') === 'dark';
  });

  const toggleTheme = () => {
    const nextDark = !darkOverride;
    setDarkOverride(nextDark);
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', nextDark ? 'dark' : 'light');
      document.documentElement.classList.toggle('dark', nextDark);
    }
  };

  useLayoutEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.add('portal-theme');
    return () => {
      document.documentElement.classList.remove('portal-theme');
    };
  }, []);

  const roleLabel = user
    ? t(`roles.${user.systemRole}`, { defaultValue: user.systemRole })
    : '';
  const userName = user?.displayName || user?.username || '';

  const myProfileQuery = useQuery({
    queryKey: ['employees', 'me', user?.id],
    queryFn: () => fetchEmployeeDetails('me'),
    enabled: Boolean(user?.id),
    retry: false,
  });
  const myProfile = myProfileQuery.data?.employeeProfile ?? null;
  const resolvedPhotoSrc = photoSrc ?? myProfileQuery.data?.user?.photoUrl ?? user?.photoUrl ?? null;
  const jobTitle = myProfile?.jobTitle || null;
  const department = myProfile?.department || null;

  return (
    <div className="portal-theme min-h-screen flex flex-col md:flex-row bg-imac-bg text-foreground">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-[232px] md:sticky md:top-0 md:h-screen shrink-0 flex-col bg-imac-sidebar text-white border-r border-black dark:border-[#334155] px-3.5 py-4 gap-2">
        <div className="flex items-center gap-2.5 px-2.5 pb-2 pt-1 shrink-0">
          <img
            src="/imac-logo.png"
            alt="IMAC Nepal"
            className="h-9 w-9 shrink-0 rounded-lg bg-white p-1 object-contain"
          />
          <span className="text-lg font-semibold tracking-tight text-white">
            {t('brand.name')}
          </span>
        </div>

        {user && (
          <div className="shrink-0 rounded-[10px] bg-white/10 px-3 py-3.5 flex flex-col items-center text-center gap-2">
            <Avatar name={userName} src={resolvedPhotoSrc} size="lg" className="border-white/40" />
            <div className="w-full min-w-0 space-y-0.5">
              <div className="text-sm font-semibold text-white leading-snug break-words">
                {userName}
              </div>
              {jobTitle && (
                <div className="text-[11px] text-[#dbe2ef] leading-snug break-words">
                  {jobTitle}
                </div>
              )}
              {department && (
                <div className="text-[11px] text-[#a9b6cf] leading-snug break-words">
                  {department}
                </div>
              )}
              <div className="text-[11px] font-medium text-white/85 leading-snug break-words pt-0.5">
                {roleLabel}
              </div>
            </div>
          </div>
        )}

        <nav
          className="sidebar-scroll flex-1 min-h-0 space-y-1 overflow-y-auto pr-1"
          aria-label={t('nav.mainAria', { defaultValue: 'Main navigation' })}
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-2.5 rounded-[6px] px-3.5 py-2 text-[13.5px] transition-colors',
                    isActive
                      ? 'bg-white text-[#16233f] font-semibold shadow-sm'
                      : 'text-[#dbe2ef] font-medium hover:bg-white/10 hover:text-white'
                  )
                }
                title={item.label}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        {user && (
          <div className="shrink-0 pt-2 border-t border-white/15">
            <button
              type="button"
              onClick={() => logout()}
              title={t('auth.logout')}
              aria-label={t('auth.logout')}
              className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 rounded-[6px] bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 transition-colors"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              <span>{t('auth.logout')}</span>
            </button>
          </div>
        )}
      </aside>

      {/* Mobile Header & Collapsible Nav */}
      <div className="md:hidden bg-imac-sidebar text-white border-b border-black dark:border-[#334155] px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-label={t('nav.toggleMenu', { defaultValue: 'Toggle navigation menu' })}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <img
              src="/imac-logo.png"
              alt="IMAC Nepal"
              className="h-8 w-8 shrink-0 rounded-lg bg-white p-1 object-contain"
            />
            <span className="truncate text-base font-semibold text-white">
              {t('brand.name')}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={t('ui.theme.toggle', { defaultValue: 'Toggle dark mode' })}
              title={t('ui.theme.toggle', { defaultValue: 'Toggle dark mode' })}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            >
              {darkOverride ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            {user && <Avatar name={userName} src={resolvedPhotoSrc} size="sm" className="border-white/40" />}
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="sidebar-scroll mt-3 space-y-2 border-t border-white/20 pt-3 max-h-[75vh] overflow-y-auto pr-1">
            {user && (
              <div className="rounded-[10px] bg-white/10 px-3 py-3 flex flex-col items-center text-center gap-2">
                <Avatar name={userName} src={resolvedPhotoSrc} size="lg" className="border-white/40" />
                <div className="w-full min-w-0 space-y-0.5">
                  <div className="text-sm font-semibold text-white leading-snug break-words">{userName}</div>
                  {jobTitle && (
                    <div className="text-[11px] text-[#dbe2ef] leading-snug break-words">{jobTitle}</div>
                  )}
                  {department && (
                    <div className="text-[11px] text-[#a9b6cf] leading-snug break-words">{department}</div>
                  )}
                  <div className="text-[11px] text-white/85 leading-snug break-words pt-0.5">{roleLabel}</div>
                </div>
                <button
                  type="button"
                  onClick={() => logout()}
                  className="mt-1 inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-white/20 px-4 py-1.5 text-xs font-semibold text-white hover:bg-white/30"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>{t('auth.logout')}</span>
                </button>
              </div>
            )}

            <nav className="grid grid-cols-1 gap-1" aria-label={t('nav.mainAria', { defaultValue: 'Main navigation' })}>
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-2.5 rounded-[6px] px-3.5 py-2 text-sm transition-colors',
                        isActive
                          ? 'bg-white text-[#16233f] font-semibold shadow-sm'
                          : 'text-[#dbe2ef] font-medium hover:bg-white/10 hover:text-white'
                      )
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </div>
        )}
      </div>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col bg-imac-bg overflow-hidden">
        <header className="px-4 md:px-8 py-4 flex items-center justify-between gap-3 border-b border-imac-border bg-card">
          <h2 className="text-lg md:text-[22px] font-semibold text-[#16233f] dark:text-foreground truncate">
            {pageTitle}
          </h2>

          <div className="flex items-center gap-2.5">
            <NotificationBell />
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={t('ui.theme.toggle', { defaultValue: 'Toggle dark mode' })}
              title={t('ui.theme.toggle', { defaultValue: 'Toggle dark mode' })}
              className="hidden md:inline-flex h-9 w-9 items-center justify-center rounded-full border border-imac-border bg-card text-foreground hover:bg-accent transition-colors"
            >
              {darkOverride ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 min-w-0 p-4 md:p-6 overflow-x-hidden overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
