export function toMoney(value: number): number {
  // Math.round avoids banker's-rounding and re-introduction of float errors
  // that occur when converting toFixed() string back to a number.
  return Math.round(value * 100) / 100;
}

/** Returns true when two money amounts are equal within 1-cent tolerance. */
export function moneyEqual(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.01;
}

/** Returns true when a > b by more than 1-cent tolerance. */
export function moneyGreaterThan(a: number, b: number): boolean {
  return a - b > 0.01;
}
