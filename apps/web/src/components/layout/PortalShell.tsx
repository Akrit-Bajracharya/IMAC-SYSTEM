import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { LucideIcon } from 'lucide-react';
import { LogOut, Menu, Moon, Sun, X } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';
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

  const roleLabel = user
    ? t(`roles.${user.systemRole}`, { defaultValue: user.systemRole })
    : '';
  const userName = user?.displayName || user?.username || '';

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-imac-frame text-foreground">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-[232px] shrink-0 flex-col bg-imac-sidebar text-white px-3.5 py-4 gap-2">
        <div className="px-2.5 pb-3 pt-1">
          <span className="text-lg font-extrabold tracking-tight text-white">
            {t('brand.name')}
          </span>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto pr-0.5" aria-label={t('nav.mainAria', { defaultValue: 'Main navigation' })}>
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-2.5 rounded-full px-3.5 py-2 text-[13.5px] font-bold transition-colors',
                    isActive
                      ? 'bg-white text-imac-primary shadow-sm'
                      : 'text-[#e6e2ff] hover:bg-white/15 hover:text-white'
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
          <div className="mt-auto pt-2">
            <div className="flex items-center gap-2.5 rounded-[14px] bg-white/15 p-2.5">
              <Avatar name={userName} src={photoSrc} size="sm" className="border-white/40" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-extrabold text-white leading-tight">
                  {userName}
                </div>
                <div className="truncate text-xs font-semibold text-white/80 leading-tight mt-0.5">
                  {roleLabel}
                </div>
              </div>
              <button
                type="button"
                onClick={() => logout()}
                title={t('auth.logout')}
                aria-label={t('auth.logout')}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/90 hover:bg-white/20 hover:text-white transition-colors"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </aside>

      {/* Mobile Header & Collapsible Nav */}
      <div className="md:hidden bg-imac-sidebar text-white px-3 py-2.5">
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
            {user && <Avatar name={userName} src={photoSrc} size="sm" className="border-white/40" />}
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="mt-3 space-y-2 border-t border-white/20 pt-3">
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
                        'flex items-center gap-2.5 rounded-full px-3.5 py-2 text-sm font-bold transition-colors',
                        isActive
                          ? 'bg-white text-imac-primary shadow-sm'
                          : 'text-[#e6e2ff] hover:bg-white/15 hover:text-white'
                      )
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>

            {user && (
              <div className="flex items-center justify-between gap-2 rounded-[14px] bg-white/15 p-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar name={userName} src={photoSrc} size="sm" className="border-white/40" />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-extrabold text-white">{userName}</div>
                    <div className="truncate text-xs text-white/80">{roleLabel}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => logout()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/30"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>{t('auth.logout')}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col bg-imac-bg m-2 mt-0 md:m-2.5 md:ml-0 rounded-[22px] overflow-hidden">
        <header className="px-4 md:px-6 py-3.5 flex items-center justify-between gap-3 border-b border-imac-border bg-card/70">
          <h2 className="text-lg md:text-[22px] font-extrabold text-imac-primary truncate">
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
