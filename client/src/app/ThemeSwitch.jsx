import { Sun, Moon, Monitor } from 'lucide-react';
import { useTheme } from './providers.jsx';
import { cn } from '../lib/cn.js';

const OPTIONS = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

export function ThemeSwitch({ compact = false, className }) {
  const { theme, setTheme } = useTheme();

  return (
    <div
      role="group"
      aria-label="Theme mode"
      className={cn(
        'inline-flex items-center rounded-input border border-border bg-bg p-0.5',
        className
      )}
    >
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const active = theme === value;
        return (
          <button
            key={value}
            type="button"
            onClick={() => setTheme(value)}
            aria-pressed={active}
            aria-label={`${label} theme`}
            title={`${label} theme`}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 rounded-[6px] py-1.5 text-xs font-medium transition-colors cursor-pointer',
              compact ? 'px-1.5' : 'px-2.5',
              active
                ? 'bg-surface text-primary ln-card-shadow'
                : 'text-muted hover:text-text'
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {!compact && <span>{label}</span>}
          </button>
        );
      })}
    </div>
  );
}
