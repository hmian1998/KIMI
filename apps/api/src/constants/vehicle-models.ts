export const VEHICLE_MODELS = [
  'CD70',
  'CD70 DREAM',
  'PRIDOR',
  'CD100',
  'CG125',
  'CG DREAM',
  'CG125S',
  'CB125F',
  'CG150',
  'CB150F',
  'ICON E'
] as const;

function normalizeKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toUpperCase();
}

const MODEL_CANONICAL_BY_KEY = new Map<string, string>(
  VEHICLE_MODELS.map((model) => [normalizeKey(model), model])
);

const MODEL_ALIASES_BY_KEY = new Map<string, string>([
  ['CDDREAM', 'CD70 DREAM'],
  ['CD DREAM', 'CD70 DREAM'],
  ['CD70DREAM', 'CD70 DREAM'],
  ['CGDREAM', 'CG DREAM'],
  ['CG-DREAM', 'CG DREAM'],
  ['CG  DREAM', 'CG DREAM'],
  ['CG-125S', 'CG125S'],
  ['CG125 S', 'CG125S'],
  ['CG125S (CHROME)/ CG125S (GOLD)', 'CG125S'],
  ['CG125S(CHROME)/CG125S(GOLD)', 'CG125S'],
  ['CG125S CHROME', 'CG125S'],
  ['CG125S GOLD', 'CG125S'],
  ['ICONE', 'ICON E']
]);

export function toCanonicalVehicleModel(value?: string | null): string | null {
  if (!value) {
    return null;
  }
  const normalizedKey = normalizeKey(value);
  const canonical = MODEL_CANONICAL_BY_KEY.get(normalizedKey) ?? MODEL_ALIASES_BY_KEY.get(normalizedKey);
  return canonical ?? null;
}

export function matchesVehicleModel(applicableModels: string[], vehicleModel?: string | null): boolean {
  if (applicableModels.length === 0) {
    return true;
  }

  const canonicalVehicleModel = toCanonicalVehicleModel(vehicleModel);
  if (!canonicalVehicleModel) {
    return false;
  }

  return applicableModels.some((model) => {
    const canonicalApplicableModel = toCanonicalVehicleModel(model) ?? model.trim();
    return canonicalApplicableModel === canonicalVehicleModel;
  });
}

export function normalizeApplicableModels(
  models: string[] | undefined | null
): { values: string[]; invalid: string[] } {
  if (!models || models.length === 0) {
    return { values: [], invalid: [] };
  }

  const normalizedValues: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const rawModel of models) {
    const cleaned = String(rawModel ?? '').trim();
    if (!cleaned) {
      continue;
    }

    if (cleaned.toUpperCase() === 'ALL') {
      return { values: [], invalid: [] };
    }

    const canonical = toCanonicalVehicleModel(cleaned);
    if (!canonical) {
      invalid.push(cleaned);
      continue;
    }

    if (seen.has(canonical)) {
      continue;
    }
    seen.add(canonical);
    normalizedValues.push(canonical);
  }

  return { values: normalizedValues, invalid };
}
