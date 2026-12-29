import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  LayoutGrid,
  LogOut,
  Menu,
  UserCircle,
} from 'lucide-react';
import { Avatar, Badge, Drawer } from '../../components/ui/index.js';
import { ThemeSwitch } from '../ThemeSwitch.jsx';
import { NotificationBell } from '../../features/comms/components/NotificationBell.jsx';
import { GlobalSearchBar } from '../../features/search/components/GlobalSearchBar.jsx';
import { usePublicSiteQuery } from '../../features/public/api/usePublicSite.js';
import { useAuth } from '../../features/auth/api/AuthContext.jsx';
import { cn } from '../../lib/cn.js';

function Brand({ roleLabel, compact = false }) {
  const { data } = usePublicSiteQuery();
  const instName = data?.institute?.name || 'LearnNest';
  const logoUrl = data?.institute?.logoUrl || '';
  return (
    <div className={cn('flex items-center min-w-0', compact ? 'gap-2' : 'gap-2.5')}>
      {logoUrl ? (
        <img
          src={logoUrl}
          alt={instName}
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
          className={cn('shrink-0 rounded-input object-contain border border-border bg-bg', compact ? 'h-8 w-8' : 'h-9 w-9')}
        />
      ) : (
        <span className={cn('inline-flex shrink-0 items-center justify-center rounded-input bg-primary text-on-primary', compact ? 'h-8 w-8' : 'h-9 w-9')}>
          <BookOpen className={compact ? 'h-4 w-4' : 'h-5 w-5'} aria-hidden="true" />
        </span>
      )}
      <div className="min-w-0 leading-tight">
        <p className={cn('font-heading font-bold text-text truncate', compact ? 'text-sm' : 'text-base')}>
          {instName}
        </p>
        {!compact && <p className="text-xs text-muted truncate">{roleLabel}</p>}
      </div>
    </div>
  );
}

function SidebarNav({ items = [], onNavigate }) {
  return (
    <nav aria-label="Role navigation" className="space-y-1">
      {items.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-3 rounded-input px-3 py-2.5 text-sm font-medium transition-colors',
              isActive
                ? 'bg-primary/12 text-primary'
                : 'text-muted hover:bg-bg hover:text-text'
            )
          }
        >
          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="truncate">{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

export function RoleShell({ roleLabel, badgeVariant = 'primary', navItems = [] }) {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const quickNavItems = navItems
    .filter((item) => !item.disabled && item.to !== '/profile')
    .slice(0, 3);

  return (
    <div className="min-h-screen bg-bg text-text flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded-input focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-on-primary focus:shadow-lg"
      >
        Skip to main content
      </a>
      {/* Desktop sidebar */}
      <aside className="hidden md:flex md:w-64 md:shrink-0 md:flex-col border-r border-border bg-surface sticky top-0 h-screen">
        <div className="flex h-16 items-center border-b border-border px-4">
          <Brand roleLabel={roleLabel} />
        </div>
        <div className="flex-1 overflow-y-auto p-3">
          <SidebarNav items={navItems} />
        </div>
        <div className="border-t border-border p-3 space-y-3">
          {user && (
            <Link
              to="/profile"
              className="flex items-center gap-2.5 rounded-input p-2 hover:bg-bg transition-colors"
            >
              <Avatar name={user.name} src={user.avatar?.url} size="sm" />
              <div className="min-w-0 flex-1 leading-tight">
                <p className="text-sm font-semibold text-text truncate">
                  {user.name}
                </p>
                <p className="text-xs text-muted truncate">@{user.username}</p>
              </div>
            </Link>
          )}
          <ThemeSwitch className="w-full justify-between" />
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-2 rounded-input border border-border bg-bg px-3 py-2 text-sm font-medium text-muted hover:border-danger/40 hover:text-danger transition-colors cursor-pointer"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 border-b border-border bg-surface/95 px-3 backdrop-blur-xs md:gap-3 md:px-6">
          <div className="flex items-center gap-2 min-w-0 md:gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-input border border-border bg-bg text-text hover:border-primary/60 md:hidden cursor-pointer"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="md:hidden min-w-0">
              <Brand roleLabel={roleLabel} compact />
            </div>
            <div className="hidden md:flex items-center gap-2 shrink-0">
              <Badge variant={badgeVariant}>{roleLabel}</Badge>
            </div>
            {(user?.role === 'admin' || user?.role === 'teacher') && (
              <div className="hidden md:block flex-1 min-w-0 max-w-sm">
                <GlobalSearchBar />
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 sm:gap-2">
            <NotificationBell />
            <div className="hidden sm:block">
              <ThemeSwitch />
            </div>
            <div className="sm:hidden">
              <ThemeSwitch compact />
            </div>
            <Link
              to="/profile"
              aria-label="Open profile"
              className="rounded-full"
            >
              <Avatar name={user?.name || 'User'} src={user?.avatar?.url} size="sm" />
            </Link>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="mx-auto w-full min-w-0 max-w-6xl flex-1 px-4 py-6 pb-24 focus:outline-none md:px-6 md:pb-8">
          <Outlet />
        </main>

        {/* Mobile bottom nav */}
        <nav
          aria-label="Mobile navigation"
          className="fixed bottom-0 inset-x-0 z-30 flex h-16 items-center justify-around border-t border-border bg-surface md:hidden"
        >
          {quickNavItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  'flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-medium',
                  isActive ? 'text-primary' : 'text-muted'
                )
              }
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span className="truncate max-w-[76px]">{label}</span>
            </NavLink>
          ))}
          <NavLink
            to="/profile"
            className={({ isActive }) =>
              cn(
                'flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-medium',
                isActive ? 'text-primary' : 'text-muted'
              )
            }
          >
            <UserCircle className="h-5 w-5" aria-hidden="true" />
            <span>Profile</span>
          </NavLink>
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-medium text-muted cursor-pointer"
          >
            <LayoutGrid className="h-5 w-5" aria-hidden="true" />
            <span>Menu</span>
          </button>
        </nav>
      </div>

      {/* Mobile drawer */}
      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={roleLabel}
        side="left"
        footer={
          <div className="space-y-2.5">
            <ThemeSwitch className="w-full justify-between" />
            <button
              type="button"
              onClick={handleLogout}
              className="flex w-full items-center justify-center gap-2 rounded-input border border-border bg-bg px-3 py-2 text-sm font-medium text-muted hover:text-danger cursor-pointer"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        }
      >
        <SidebarNav items={navItems} onNavigate={() => setDrawerOpen(false)} />
      </Drawer>
    </div>
  );
}
