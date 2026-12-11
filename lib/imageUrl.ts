/**
 * Appends a consistent `?cors=1` query parameter to remote image URLs so that
 * browsers with previously cached `no-cors` (`immutable`) responses fetch a fresh
 * CORS-enabled copy, and all <img> tags + WebGL textures share one CORS cache entry.
 */
export function corsImageUrl(url: string): string {
  if (!/^https?:\/\//i.test(url)) return url;
  if (/[?&]cors=/.test(url)) return url;
  return url.includes("?") ? `${url}&cors=1` : `${url}?cors=1`;
}
