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
    try {
      const saved = localStorage.getItem('imac-theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
    } catch {
      // Ignore storage access errors
    }
    return document.documentElement.getAttribute('data-theme') === 'dark';
  });

  const toggleTheme = () => {
    const nextDark = !darkOverride;
    setDarkOverride(nextDark);
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', nextDark ? 'dark' : 'light');
      document.documentElement.classList.toggle('dark', nextDark);
    }
    try {
      localStorage.setItem('imac-theme', nextDark ? 'dark' : 'light');
    } catch {
      // Ignore storage access errors
    }
  };

  useLayoutEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.add('portal-theme');
    document.documentElement.setAttribute('data-theme', darkOverride ? 'dark' : 'light');
    document.documentElement.classList.toggle('dark', darkOverride);
    return () => {
      document.documentElement.classList.remove('portal-theme');
    };
  }, [darkOverride]);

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
    <div className="min-h-screen md:h-screen md:overflow-hidden flex flex-col md:flex-row bg-imac-bg text-foreground font-sans">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-[230px] md:h-full shrink-0 flex-col bg-imac-sidebar text-white overflow-hidden">
        <div className="flex items-center gap-2.5 px-[18px] h-[72px] shrink-0 bg-imac-primary">
          <img
            src="/imac-logo.png"
            alt="IMAC Nepal"
            className="h-[38px] w-[38px] shrink-0 rounded-[8px] bg-white p-0.5 object-contain"
          />
          <span className="text-[19px] font-extrabold tracking-tight text-white">
            {t('brand.name')}
          </span>
        </div>

        {user && (
          <div className="shrink-0 flex flex-col items-center text-center gap-1 px-4 pt-5 pb-[18px] mb-2 border-b border-[#565a7e] text-white">
            <Avatar
              name={userName}
              src={resolvedPhotoSrc}
              size="lg"
              className="h-[92px] w-[92px] border-0 bg-[#dcecfa] text-[#143a4a] text-2xl font-extrabold"
            />
            <div className="w-full min-w-0 space-y-0.5 mt-2">
              <div className="text-[15px] font-extrabold text-white leading-snug break-words">
                {userName}
              </div>
              {jobTitle && (
                <div className="text-xs text-[#d9dbea] leading-snug break-words">
                  {jobTitle}
                </div>
              )}
              {department && (
                <div className="text-xs text-[#d9dbea] leading-snug break-words">
                  {department}
                </div>
              )}
            </div>
            <span className="mt-1.5 inline-flex items-center rounded-full bg-[#a6efe4] px-3 py-[3px] text-[11px] font-extrabold text-[#143a4a]">
              {roleLabel}
            </span>
          </div>
        )}

        <nav
          className="sidebar-scroll flex-1 min-h-0 overflow-y-auto"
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
                    'flex items-center gap-3 h-12 px-5 text-[14px] font-semibold transition-colors',
                    isActive
                      ? 'bg-[#2a2e4b] text-white'
                      : 'text-[#d9dbea] bg-transparent hover:bg-white/5 hover:text-white'
                  )
                }
                title={item.label}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        {user && (
          <div className="shrink-0 p-3 border-t border-[#565a7e]">
            <button
              type="button"
              onClick={() => logout()}
              title={t('auth.logout')}
              aria-label={t('auth.logout')}
              className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 rounded-[6px] bg-white/10 px-3 py-2 text-xs font-bold text-white hover:bg-white/20 transition-colors"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              <span>{t('auth.logout')}</span>
            </button>
          </div>
        )}
      </aside>

      {/* Mobile Header & Collapsible Nav */}
      <div className="md:hidden bg-imac-sidebar text-white">
        <div className="flex items-center justify-between gap-2 bg-imac-primary px-3 py-2.5">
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
              className="h-8 w-8 shrink-0 rounded-lg bg-white p-0.5 object-contain"
            />
            <span className="truncate text-base font-extrabold text-white">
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
            {user && (
              <Avatar
                name={userName}
                src={resolvedPhotoSrc}
                size="sm"
                className="border-0 bg-white/20 text-white"
              />
            )}
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="sidebar-scroll space-y-2 border-t border-[#565a7e] pt-3 pb-3 max-h-[75vh] overflow-y-auto">
            {user && (
              <div className="px-4 py-3 border-b border-[#565a7e] flex flex-col items-center text-center gap-1">
                <Avatar
                  name={userName}
                  src={resolvedPhotoSrc}
                  size="lg"
                  className="h-20 w-20 border-0 bg-[#dcecfa] text-[#143a4a] text-xl font-extrabold"
                />
                <div className="w-full min-w-0 space-y-0.5 mt-1.5">
                  <div className="text-sm font-extrabold text-white leading-snug break-words">{userName}</div>
                  {jobTitle && (
                    <div className="text-xs text-[#d9dbea] leading-snug break-words">{jobTitle}</div>
                  )}
                  {department && (
                    <div className="text-xs text-[#d9dbea] leading-snug break-words">{department}</div>
                  )}
                </div>
                <span className="mt-1 inline-flex items-center rounded-full bg-[#a6efe4] px-3 py-0.5 text-[11px] font-extrabold text-[#143a4a]">
                  {roleLabel}
                </span>
                <button
                  type="button"
                  onClick={() => logout()}
                  className="mt-2 inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] bg-white/15 px-4 py-1.5 text-xs font-bold text-white hover:bg-white/25"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>{t('auth.logout')}</span>
                </button>
              </div>
            )}

            <nav className="grid grid-cols-1" aria-label={t('nav.mainAria', { defaultValue: 'Main navigation' })}>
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
                        'flex items-center gap-3 h-12 px-5 text-sm font-semibold transition-colors',
                        isActive
                          ? 'bg-[#2a2e4b] text-white'
                          : 'text-[#d9dbea] bg-transparent hover:bg-white/5 hover:text-white'
                      )
                    }
                  >
                    <Icon className="h-[18px] w-[18px] shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </div>
        )}
      </div>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col bg-imac-bg md:h-full md:overflow-y-auto overflow-x-hidden">
        <header className="shrink-0 min-h-[72px] px-4 md:px-6 py-3 flex items-center justify-between gap-3 bg-card">
          <div className="text-xl font-extrabold text-foreground truncate">
            {pageTitle}
          </div>

          <div className="flex items-center gap-3.5">
            <NotificationBell variant="text" />
            {user && (
              <div className="hidden sm:flex items-center gap-3">
                <span className="text-sm font-bold text-foreground">
                  {userName}
                </span>
                <Avatar
                  name={userName}
                  src={resolvedPhotoSrc}
                  size="sm"
                  className="h-10 w-10 border-0 bg-imac-primary text-white font-extrabold"
                />
              </div>
            )}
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

        <main className="flex-1 min-w-0 px-4 py-5 md:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
