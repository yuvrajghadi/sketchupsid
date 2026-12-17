/**
 * Canonical client-side editorial Storage path policy helpers.
 * Mirrors supabase/functions/_shared/storagePolicy.ts (`assertCanonicalEditorialPath`) cleanly.
 */

export const CANONICAL_EDITORIAL_PATH_REGEX =
  /^(journal\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/display\.webp|studio\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/display\.webp)$/;

export function isCanonicalEditorialPath(value: string): boolean {
  if (!value || value !== value.trim()) return false;
  if (
    value.startsWith('/') ||
    value.includes('\\') ||
    value.includes('\0') ||
    value.includes('..') ||
    value.includes('%') ||
    value.includes('?') ||
    value.includes('#')
  ) {
    return false;
  }
  return CANONICAL_EDITORIAL_PATH_REGEX.test(value);
}

const ENCODED_SEPARATOR_OR_UNSAFE_SEGMENT_REGEX = /%(?:2f|5c|25|3f|23|00)/i;

/**
 * Extracts a canonical lowercase `journal/.../display.webp` or `studio/.../display.webp`
 * storage path from either a relative path or an `artwork-public` Storage URL so
 * post-commit superseded cleanup can safely target obsolete editorial files cleanly.
 * Mirrors `supabase/functions/_shared/storagePolicy.ts` (`extractCanonicalEditorialPath`).
 */
export function extractCanonicalEditorialPathFromUrlOrPath(
  rawValue: string | null | undefined
): string | null {
  const trimmed = (rawValue ?? '').trim();
  if (!trimmed) return null;

  const withoutQuery = (trimmed.split(/[?#]/)[0] ?? '').trim();
  if (!withoutQuery) return null;

  const bucketBoundaryMatch = /(?:^|\/|%2f)artwork-public(\/|%2f)/i.exec(withoutQuery);
  let candidate: string;

  if (bucketBoundaryMatch) {
    const delimiter = bucketBoundaryMatch[1].toLowerCase();
    const afterBucket = withoutQuery.slice(
      bucketBoundaryMatch.index + bucketBoundaryMatch[0].length
    );
    if (!afterBucket) return null;

    if (delimiter === '/' && ENCODED_SEPARATOR_OR_UNSAFE_SEGMENT_REGEX.test(afterBucket)) {
      return null;
    }

    try {
      candidate = afterBucket.includes('%') ? decodeURIComponent(afterBucket) : afterBucket;
    } catch {
      return null;
    }
  } else {
    if (withoutQuery.includes('%') || /^https?:\/\//i.test(withoutQuery)) {
      return null;
    }
    candidate = withoutQuery;
  }

  if (
    !candidate ||
    candidate !== candidate.trim() ||
    candidate.startsWith('/') ||
    candidate.includes('//') ||
    candidate.includes('\\') ||
    candidate.includes('\0') ||
    candidate.includes('..') ||
    candidate.includes('%') ||
    candidate.includes('?') ||
    candidate.includes('#')
  ) {
    return null;
  }

  const normalized = candidate.toLowerCase();
  return isCanonicalEditorialPath(normalized) ? normalized : null;
}
