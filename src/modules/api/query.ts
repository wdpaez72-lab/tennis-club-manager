/** Copy selected non-empty query string parameters from a Request. */
export function pickSearchParams(
  request: Request,
  keys: readonly string[],
): Record<string, string> {
  const url = new URL(request.url);
  const picked: Record<string, string> = {};
  for (const key of keys) {
    const value = url.searchParams.get(key);
    if (value !== null && value !== '') picked[key] = value;
  }
  return picked;
}
