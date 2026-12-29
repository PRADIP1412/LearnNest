import { cn } from '../../lib/cn.js';

const SIZE_CLASSES = {
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-12 w-12 text-base',
};

function getInitials(name = '') {
  const cleaned = String(name || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function Avatar({
  name = '',
  src,
  alt,
  size = 'md',
  className,
}) {
  const sizeClass = SIZE_CLASSES[size] || SIZE_CLASSES.md;

  if (src) {
    return (
      <img
        src={src}
        alt={alt || name || 'User avatar'}
        className={cn(
          'rounded-full border border-border object-cover shrink-0 bg-bg',
          sizeClass,
          className
        )}
      />
    );
  }

  return (
    <span
      role="img"
      aria-label={alt || name || 'User avatar'}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full border border-primary/25 bg-primary/12 font-heading font-bold text-primary select-none',
        sizeClass,
        className
      )}
    >
      {getInitials(name)}
    </span>
  );
}
