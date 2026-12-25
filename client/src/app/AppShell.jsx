import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  BookOpen,
  Home,
  LayoutGrid,
  Menu,
  Palette,
  Server,
} from 'lucide-react';
import { Drawer } from '../components/ui/Drawer.jsx';
import { ThemeSwitch } from './ThemeSwitch.jsx';
import { cn } from '../lib/cn.js';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: Home, end: true },
  { to: '/ui-preview', label: 'UI Preview', icon: Palette },
];

function Brand({ compact = false }) {
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-input bg-primary text-on-primary">
        <BookOpen className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 leading-tight">
        <p className="font-heading text-base font-bold text-text truncate">
          LearnNest
        </p>
        {!compact && <p className="text-xs text-muted truncate">Foundation v1.0</p>}
      </div>
    </div>
  );
}

function SidebarNav({ onNavigate }) {
  return (
    <nav aria-label="Primary navigation" className="space-y-1">
      {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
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
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

export function AppShell() {
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <div className="min-h-screen bg-bg text-text flex">
      {/* Desktop sidebar */}
      <aside className="hidden md:flex md:w-64 md:shrink-0 md:flex-col border-r border-border bg-surface sticky top-0 h-screen">
        <div className="flex h-16 items-center border-b border-border px-4">
          <Brand />
        </div>
        <div className="flex-1 overflow-y-auto p-3">
          <SidebarNav />
        </div>
        <div className="border-t border-border p-3 space-y-2">
          <p className="px-1 text-xs font-medium text-muted">Appearance</p>
          <ThemeSwitch className="w-full justify-between" />
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-border bg-surface/95 px-4 backdrop-blur-xs md:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex h-10 w-10 items-center justify-center rounded-input border border-border bg-bg text-text hover:border-primary/60 md:hidden cursor-pointer"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="md:hidden min-w-0">
              <Brand compact />
            </div>
            <div className="hidden md:flex items-center gap-2 text-sm text-muted">
              <Server className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Section 1.1 · Project Foundation</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:block">
              <ThemeSwitch />
            </div>
            <div className="sm:hidden">
              <ThemeSwitch compact />
            </div>
          </div>
        </header>

        {/* Page content */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-24 md:px-6 md:pb-8">
          <Outlet />
        </main>

        {/* Mobile bottom navigation */}
        <nav
          aria-label="Mobile quick navigation"
          className="fixed bottom-0 inset-x-0 z-30 flex h-16 items-center justify-around border-t border-border bg-surface md:hidden"
        >
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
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
              <span>{label}</span>
            </NavLink>
          ))}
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

      {/* Mobile navigation drawer */}
      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="LearnNest Menu"
        side="left"
        footer={
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted">Appearance</p>
            <ThemeSwitch className="w-full justify-between" />
          </div>
        }
      >
        <SidebarNav onNavigate={() => setDrawerOpen(false)} />
      </Drawer>
    </div>
  );
}
