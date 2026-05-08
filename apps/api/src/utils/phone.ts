function toDigits(value: unknown) {
  return String(value ?? '').replace(/\D+/g, '');
}

export function normalizeWhatsAppPhoneNumber(value: unknown): string | null {
  let digits = toDigits(value);
  if (!digits) {
    return null;
  }

  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  if (digits.length === 11 && digits.startsWith('03')) {
    digits = `92${digits.slice(1)}`;
  } else if (digits.length === 10 && digits.startsWith('3')) {
    digits = `92${digits}`;
  }

  if (!/^[1-9]\d{9,14}$/.test(digits)) {
    return null;
  }

  return digits;
}

export function getWhatsAppPhoneIssue(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  if (!raw) {
    return 'No phone number saved.';
  }

  const digits = toDigits(raw);
  if (!digits) {
    return 'Phone number does not contain usable digits.';
  }

  if (normalizeWhatsAppPhoneNumber(raw)) {
    return null;
  }

  if (digits.length < 10 || digits.length > 15) {
    return 'Phone number must be a valid mobile number with country code or a supported local mobile format.';
  }

  return 'Phone number is not in a WhatsApp-ready format yet.';
}
