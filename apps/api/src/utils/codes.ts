export function buildCode(prefix: string, count: number): string {
  return `${prefix}-${String(count + 1).padStart(6, '0')}`;
}

export function nextCodeFromLatest(prefix: string, latestCode: string | null | undefined, offset = 0): string {
  const marker = `${prefix}-`;
  const suffix = latestCode?.startsWith(marker) ? latestCode.slice(marker.length) : '';
  const current = Number.parseInt(suffix, 10);
  const sequence = Number.isNaN(current) ? 0 : current;
  return `${prefix}-${String(sequence + 1 + offset).padStart(6, '0')}`;
}

export function randomCode(prefix: string): string {
  const ts = Date.now().toString().slice(-8);
  return `${prefix}-${ts}`;
}
