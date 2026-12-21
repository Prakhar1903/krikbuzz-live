/**
 * Validates that a post-auth redirect target is a safe relative internal path.
 * Blocks protocol-relative URLs (//evil.com), external URLs, and auth-loop paths.
 */
export function getSafeRedirectPath(raw: string | null | undefined, fallback = '/'): string {
  if (!raw || typeof raw !== 'string') {
    return fallback;
  }

  const trimmed = raw.trim();
  // Only return to real non-auth pages. Preserve their query and fragment.
  const [path] = trimmed.split(/[?#]/);
  return path === '/' || path === '/admin' || path === '/account' ? trimmed : fallback;
}
