/**
 * Validates that a post-login return path is strictly an internal app path (ID card #7).
 * Rejects protocol-relative URLs (//evil.com), backslashes, whitespace, and any URI scheme.
 */
export function getSafeInternalPath(candidate) {
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (!trimmed.startsWith('/')) return null;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return null;
  if (/[\r\n\t\\]/.test(trimmed)) return null;
  const pathPart = trimmed.split('?')[0].split('#')[0];
  if (pathPart.includes(':')) return null;
  try {
    const parsed = new URL(trimmed, 'http://localhost');
    if (parsed.origin !== 'http://localhost') return null;
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}
