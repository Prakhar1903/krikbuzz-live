/**
 * Validates that a post-auth redirect target is a safe relative internal path.
 * Blocks protocol-relative URLs (//evil.com), external URLs, and auth-loop paths.
 */
export function getSafeRedirectPath(raw: string | null | undefined, fallback = '/'): string {
  if (!raw || typeof raw !== 'string') {
    return fallback;
  }

  const trimmed = raw.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/\\') ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
  ) {
    return fallback;
  }

  if (trimmed === '/login' || trimmed === '/signup') {
    return fallback;
  }

  return trimmed;
}
