export function normalizeUppercaseText(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

export function normalizeOptionalUppercaseText(value: unknown): string | null {
  const normalized = normalizeUppercaseText(value);
  return normalized.length > 0 ? normalized : null;
}

export function normalizeOptionalEmail(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}
