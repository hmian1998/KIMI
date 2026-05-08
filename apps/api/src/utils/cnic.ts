export const CNIC_REGEX = /^\d{5}-\d{7}-\d$/;

export function normalizeCnic(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
}

export function isValidCnic(value: unknown): boolean {
  const normalized = normalizeCnic(value);
  return Boolean(normalized && CNIC_REGEX.test(normalized));
}
