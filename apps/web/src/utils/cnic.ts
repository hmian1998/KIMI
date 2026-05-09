export const CNIC_REGEX = /^\d{5}-\d{7}-\d$/;
export const CNIC_MESSAGE = 'CNIC must be exactly in 00000-0000000-0 format';

export function formatCnicInput(value?: string | null): string {
  const digits = String(value ?? '')
    .replace(/\D/g, '')
    .slice(0, 13);

  if (digits.length <= 5) {
    return digits;
  }
  if (digits.length <= 12) {
    return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  }
  return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
}
