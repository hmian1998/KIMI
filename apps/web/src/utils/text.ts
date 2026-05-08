export function toUppercaseValue(value?: string | null): string {
  return String(value ?? '').toUpperCase();
}

export function normalizeUppercaseValue(value?: string | null): string {
  return String(value ?? '').trim().toUpperCase();
}
