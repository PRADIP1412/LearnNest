import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/cn.js';

const VARIANT_CLASSES = {
  primary: 'bg-primary text-on-primary border-transparent hover:opacity-90',
  secondary: 'bg-surface text-text border-border hover:bg-bg',
  ghost: 'bg-transparent text-text border-transparent hover:bg-border/40',
  accent: 'bg-accent text-on-primary border-transparent hover:opacity-90',
  danger: 'bg-danger text-on-primary border-transparent hover:opacity-90',
  outline: 'bg-transparent text-primary border-primary hover:bg-primary/10',
};

const SIZE_CLASSES = {
  sm: 'h-8 px-3 text-sm gap-1.5',
  md: 'h-10 px-4 text-sm font-medium gap-2',
  lg: 'h-11 px-5 text-base font-medium gap-2',
  icon: 'h-10 w-10 p-0 justify-center',
};

export function Button({
  type = 'button',
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  leftIcon: LeftIcon,
  rightIcon: RightIcon,
  className,
  children,
  ...props
}) {
  const isDisabled = disabled || loading;

  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex items-center justify-center rounded-input border transition-opacity whitespace-nowrap select-none cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed',
        VARIANT_CLASSES[variant] || VARIANT_CLASSES.primary,
        SIZE_CLASSES[size] || SIZE_CLASSES.md,
        className
      )}
      {...props}
    >
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
      ) : (
        LeftIcon && <LeftIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
      )}
      {children}
      {!loading && RightIcon && (
        <RightIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
      )}
    </button>
  );
}
