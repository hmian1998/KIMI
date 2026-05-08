export const CUSTOMER_PHONE_REGEX = /^\d{4}-\d{7}$/;
export const CUSTOMER_PHONE_MESSAGE = 'Contact Number must be exactly in 0000-0000000 format';

function digitsToFormattedPhone(digits: string): string {
  return `${digits.slice(0, 4)}-${digits.slice(4)}`;
}

export function normalizeCustomerPhone(value?: string | null): string {
  const trimmed = String(value ?? '').trim();
  if (CUSTOMER_PHONE_REGEX.test(trimmed)) {
    return trimmed;
  }

  let digits = trimmed.replace(/\D/g, '');
  if (digits.startsWith('92') && digits.length === 12) {
    digits = `0${digits.slice(2)}`;
  }
  if (digits.length === 10 && !digits.startsWith('0')) {
    digits = `0${digits}`;
  }
  if (digits.length !== 11) {
    return trimmed;
  }

  return digitsToFormattedPhone(digits);
}

export function isCustomerPhoneValid(value?: string | null): boolean {
  return CUSTOMER_PHONE_REGEX.test(String(value ?? '').trim());
}

export function generateCustomerCode(): string {
  return `CUS-${Date.now().toString().slice(-8)}${Math.floor(Math.random() * 100)
    .toString()
    .padStart(2, '0')}`;
}
