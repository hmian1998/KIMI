export const VEHICLE_MODEL_VALUES = [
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

export const DISCONTINUED_VEHICLE_MODELS = new Set<string>(['CD100', 'CG DREAM']);

export function isDiscontinuedVehicleModel(value?: string | null): boolean {
  const canonical = toCanonicalVehicleModelValue(value);
  if (!canonical) {
    return false;
  }
  return DISCONTINUED_VEHICLE_MODELS.has(canonical);
}

export function getVehicleModelDisplayLabel(value?: string | null): string {
  const canonical = toCanonicalVehicleModelValue(value);
  const resolved = canonical ?? String(value ?? '').trim();
  if (!resolved) {
    return '';
  }
  return DISCONTINUED_VEHICLE_MODELS.has(resolved) ? `${resolved} (DISCONTINUED)` : resolved;
}

const ACTIVE_VEHICLE_MODEL_VALUES = VEHICLE_MODEL_VALUES.filter((model) => !DISCONTINUED_VEHICLE_MODELS.has(model));
const DISCONTINUED_VEHICLE_MODEL_VALUES = VEHICLE_MODEL_VALUES.filter((model) => DISCONTINUED_VEHICLE_MODELS.has(model));

export const VEHICLE_MODEL_OPTIONS = [
  {
    label: 'Active Models',
    options: ACTIVE_VEHICLE_MODEL_VALUES.map((model) => ({
      value: model,
      label: getVehicleModelDisplayLabel(model)
    }))
  },
  {
    label: 'Discontinued / Aftersales Models',
    options: DISCONTINUED_VEHICLE_MODEL_VALUES.map((model) => ({
      value: model,
      label: getVehicleModelDisplayLabel(model)
    }))
  }
];

export const VEHICLE_MODEL_SET = new Set<string>(VEHICLE_MODEL_VALUES);

export function normalizeVehicleModelKey(value?: string | null): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

const VEHICLE_MODEL_ALIAS_BY_KEY = new Map<string, string>([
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

export function toCanonicalVehicleModelValue(value?: string | null): string | null {
  const normalizedKey = normalizeVehicleModelKey(value);
  if (!normalizedKey) {
    return null;
  }

  if (VEHICLE_MODEL_VALUES.includes(normalizedKey as (typeof VEHICLE_MODEL_VALUES)[number])) {
    return normalizedKey;
  }

  return VEHICLE_MODEL_ALIAS_BY_KEY.get(normalizedKey) ?? null;
}

export function formatVehicleModelValue(value?: string | null): string {
  return getVehicleModelDisplayLabel(value);
}
