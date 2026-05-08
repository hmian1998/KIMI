const ALPHABETICAL_SORTER = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base'
});

function normalizeSortText(value: unknown) {
  return String(value ?? '').trim();
}

export function compareAlphabetically(left: unknown, right: unknown) {
  return ALPHABETICAL_SORTER.compare(normalizeSortText(left), normalizeSortText(right));
}

export function sortByText<T>(items: readonly T[], getText: (item: T) => unknown) {
  return [...items].sort((left, right) => compareAlphabetically(getText(left), getText(right)));
}

export function sortOptionsByLabel<T extends { label: unknown }>(options: readonly T[]) {
  return [...options].sort((left, right) => compareAlphabetically(left.label, right.label));
}
