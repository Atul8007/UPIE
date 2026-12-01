import type {
  CapabilityAssertion,
  EvidenceRecord,
  UcpMeasure,
} from "./types.ts";

export const BACKPACK_VOCAB_VERSION = "2026-12-01";
export const BACKPACK_VOCAB_ID = `io.github.atul8007.vocab.backpack@${BACKPACK_VOCAB_VERSION}`;

export interface CapabilityDefinition {
  capability_id: string;
  value_type: "enum" | "boolean" | "number" | "string" | "string_array";
  allowed_values?: readonly string[];
  canonical_unit?: string;
  description: string;
}

/**
 * Controlled backpack capability vocabulary (non-normative research draft).
 * Deliberately separates distinct protection levels and helmet carry mechanisms.
 */
export const BACKPACK_CAPABILITY_VOCABULARY: Record<
  string,
  CapabilityDefinition
> = {
  "backpack.helmet_carry.method": {
    capability_id: "backpack.helmet_carry.method",
    value_type: "enum",
    allowed_values: [
      "integrated_compartment",
      "external_holder",
      "external_net",
      "compatible_accessory",
      "none",
    ],
    description:
      "How a helmet is carried. Distinguishes built-in storage vs external holder/net vs accessory-only.",
  },
  "backpack.water_protection.level": {
    capability_id: "backpack.water_protection.level",
    value_type: "enum",
    allowed_values: [
      "waterproof",
      "water_resistant",
      "rain_resistant",
      "water_repellent",
      "none",
    ],
    description:
      "Water protection grade. Waterproof (sealed/IPX-rated) MUST NOT be collapsed with water_resistant, rain_resistant, or water_repellent.",
  },
  "backpack.laptop_compartment.present": {
    capability_id: "backpack.laptop_compartment.present",
    value_type: "boolean",
    description: "Whether a dedicated laptop sleeve/compartment exists.",
  },
  "backpack.laptop_compartment.max_device_size": {
    capability_id: "backpack.laptop_compartment.max_device_size",
    value_type: "number",
    canonical_unit: "INH",
    description: "Maximum supported laptop diagonal size (canonical UN/CEFACT Rec20 INH).",
  },
  "backpack.capacity.litres": {
    capability_id: "backpack.capacity.litres",
    value_type: "number",
    canonical_unit: "LTR",
    description: "Internal storage volume in litres (UN/CEFACT Rec20 LTR).",
  },
  "backpack.expandable.present": {
    capability_id: "backpack.expandable.present",
    value_type: "boolean",
    description: "Whether the pack supports expandable volume gussets/zippers.",
  },
  "backpack.material.primary": {
    capability_id: "backpack.material.primary",
    value_type: "string",
    description: "Primary shell material (e.g., ballistic_nylon, tarpaulin_pvc, polyester).",
  },
  "backpack.weight.grams": {
    capability_id: "backpack.weight.grams",
    value_type: "number",
    canonical_unit: "GRM",
    description: "Empty pack mass in grams (UN/CEFACT Rec20 GRM).",
  },
  "backpack.hydration_compatible.present": {
    capability_id: "backpack.hydration_compatible.present",
    value_type: "boolean",
    description: "Supports a hydration bladder sleeve and hose port.",
  },
  "backpack.aerodynamic_shell.present": {
    capability_id: "backpack.aerodynamic_shell.present",
    value_type: "boolean",
    description: "Molded hardshell/semi-rigid aerodynamic profile for high-speed riding.",
  },
  "backpack.reflective_elements.present": {
    capability_id: "backpack.reflective_elements.present",
    value_type: "boolean",
    description: "High-visibility reflective trim or panels present.",
  },
  "backpack.condition": {
    capability_id: "backpack.condition",
    value_type: "enum",
    allowed_values: ["new", "used", "refurbished"],
    description: "Physical item condition.",
  },
};

/** Conversion factors to canonical base units within a physical dimension. */
const UNIT_TO_BASE: Record<string, { dimension: string; factor: number }> = {
  LTR: { dimension: "volume", factor: 1 },
  MLT: { dimension: "volume", factor: 0.001 },
  INH: { dimension: "length_in", factor: 1 },
  CMT: { dimension: "length_in", factor: 1 / 2.54 },
  MMT: { dimension: "length_in", factor: 1 / 25.4 },
  GRM: { dimension: "mass", factor: 1 },
  KGM: { dimension: "mass", factor: 1000 },
  C62: { dimension: "count", factor: 1 },
};

/** Convert a UCP Measure (value * 10^-scale in UN/CEFACT Rec20 unit) to target unit. */
export function convertMeasure(
  measure: UcpMeasure,
  targetUnit: string
): number | null {
  const scaledValue = measure.value * Math.pow(10, -(measure.scale ?? 0));
  if (measure.unit === targetUnit) return scaledValue;

  const from = UNIT_TO_BASE[measure.unit];
  const to = UNIT_TO_BASE[targetUnit];
  if (!from || !to || from.dimension !== to.dimension) {
    return null;
  }
  return (scaledValue * from.factor) / to.factor;
}

/** Convert a numeric value + unit string (including legacy aliases like 'inch') to target Rec20 unit. */
export function convertNumericWithUnit(
  value: number,
  fromUnit: string | undefined,
  targetUnit: string | undefined
): number | null {
  if (!targetUnit || !fromUnit || fromUnit === targetUnit) return value;
  const normalizedFrom = normalizeUnitCode(fromUnit);
  const normalizedTo = normalizeUnitCode(targetUnit);
  return convertMeasure(
    { value, unit: normalizedFrom, scale: 0, display_text: fromUnit },
    normalizedTo
  );
}

export function normalizeUnitCode(unit: string): string {
  const key = unit.trim().toLowerCase();
  const aliases: Record<string, string> = {
    l: "LTR",
    litre: "LTR",
    litres: "LTR",
    liter: "LTR",
    liters: "LTR",
    ltr: "LTR",
    ml: "MLT",
    in: "INH",
    inch: "INH",
    inches: "INH",
    inh: "INH",
    cm: "CMT",
    cmt: "CMT",
    mm: "MMT",
    mmt: "MMT",
    g: "GRM",
    gram: "GRM",
    grams: "GRM",
    grm: "GRM",
    kg: "KGM",
    kgm: "KGM",
    each: "C62",
    c62: "C62",
  };
  return aliases[key] ?? unit.toUpperCase();
}

export interface RawMerchantAttributes {
  merchant_id: string;
  product_id: string;
  observed_at: string;
  source_uri?: string;
  publisher?: string;
  attributes: Record<string, unknown>;
}

/**
 * Conservatively normalize raw merchant attribute key/value pairs into typed
 * capability assertions without erasing original wording or guessing unknowns.
 */
export function normalizeMerchantAttributes(raw: RawMerchantAttributes): {
  assertions: CapabilityAssertion[];
  evidence: EvidenceRecord[];
} {
  const assertions: CapabilityAssertion[] = [];
  const evidence: EvidenceRecord[] = [];
  let evCounter = 1;

  const pushEv = (attrKey: string, attrVal: unknown): string => {
    const id = `ev-${raw.merchant_id}-${raw.product_id}-${evCounter++}`;
    evidence.push({
      evidence_id: id,
      source_type: "merchant_listing",
      source_uri: raw.source_uri,
      publisher: raw.publisher ?? raw.merchant_id,
      claim_value: `${attrKey}: ${String(attrVal)}`,
      observed_at: raw.observed_at,
      verification_method: "deterministic_attribute_mapping",
      status: "source_attributed",
      scope: "exact_model",
    });
    return id;
  };

  for (const [k, v] of Object.entries(raw.attributes)) {
    const key = k.trim().toLowerCase();
    const rawStr = typeof v === "string" ? v.trim().toLowerCase() : String(v);
    const sourceValue = `${k}: ${String(v)}`;

    if (rawStr === "unknown" || rawStr === "n/a" || rawStr === "") {
      if (key.includes("device_pocket") || key.includes("laptop")) {
        assertions.push({
          capability_id: "backpack.laptop_compartment.present",
          state: "unknown",
          source_value: sourceValue,
          vocabulary_version: BACKPACK_VOCAB_VERSION,
        });
      }
      continue;
    }

    if (key === "helmet_holder" && (rawStr === "yes" || v === true)) {
      assertions.push({
        capability_id: "backpack.helmet_carry.method",
        state: "asserted",
        value: "external_holder",
        source_value: sourceValue,
        evidence_ids: [pushEv(k, v)],
        vocabulary_version: BACKPACK_VOCAB_VERSION,
      });
    } else if (key === "helmet_net" && (rawStr === "included" || rawStr === "yes" || v === true)) {
      assertions.push({
        capability_id: "backpack.helmet_carry.method",
        state: "asserted",
        value: "external_net",
        source_value: sourceValue,
        evidence_ids: [pushEv(k, v)],
        vocabulary_version: BACKPACK_VOCAB_VERSION,
      });
    } else if (key === "helmet_compartment" && (rawStr === "yes" || v === true)) {
      assertions.push({
        capability_id: "backpack.helmet_carry.method",
        state: "asserted",
        value: "integrated_compartment",
        source_value: sourceValue,
        evidence_ids: [pushEv(k, v)],
        vocabulary_version: BACKPACK_VOCAB_VERSION,
      });
    } else if (key === "helmet_carry" && rawStr === "none") {
      assertions.push({
        capability_id: "backpack.helmet_carry.method",
        state: "explicitly_absent",
        value: "none",
        source_value: sourceValue,
        evidence_ids: [pushEv(k, v)],
        vocabulary_version: BACKPACK_VOCAB_VERSION,
      });
    } else if (key === "rain_resistant" && (rawStr === "yes" || v === true)) {
      assertions.push({
        capability_id: "backpack.water_protection.level",
        state: "asserted",
        value: "rain_resistant",
        source_value: sourceValue,
        evidence_ids: [pushEv(k, v)],
        vocabulary_version: BACKPACK_VOCAB_VERSION,
      });
    } else if (key === "fabric_finish" || key === "water_protection") {
      const mapping: Record<string, string> = {
        waterproof: "waterproof",
        "water-resistant": "water_resistant",
        "water resistant": "water_resistant",
        water_resistant: "water_resistant",
        "rain-resistant": "rain_resistant",
        "rain resistant": "rain_resistant",
        rain_resistant: "rain_resistant",
        "water repellent": "water_repellent",
        "water-repellent": "water_repellent",
        water_repellent: "water_repellent",
      };
      if (mapping[rawStr]) {
        assertions.push({
          capability_id: "backpack.water_protection.level",
          state: "asserted",
          value: mapping[rawStr],
          source_value: sourceValue,
          evidence_ids: [pushEv(k, v)],
          vocabulary_version: BACKPACK_VOCAB_VERSION,
        });
      }
    } else if (key === "computer_sleeve" || key === "laptop_size") {
      const match = /^(\d+(?:\.\d+)?)\s*(inch|in|cm)?$/i.exec(rawStr);
      const evId = pushEv(k, v);
      assertions.push({
        capability_id: "backpack.laptop_compartment.present",
        state: "asserted",
        value: true,
        source_value: sourceValue,
        evidence_ids: [evId],
        vocabulary_version: BACKPACK_VOCAB_VERSION,
      });
      if (match) {
        const num = Number(match[1]);
        const unit = normalizeUnitCode(match[2] ?? "inch");
        assertions.push({
          capability_id: "backpack.laptop_compartment.max_device_size",
          state: "asserted",
          value: num,
          measure: {
            value: Math.round(num * 10),
            unit,
            scale: 1,
            display_text: match[2] ?? "in",
          },
          source_value: sourceValue,
          evidence_ids: [evId],
          vocabulary_version: BACKPACK_VOCAB_VERSION,
        });
      }
    } else if (key === "capacity_liters" || key === "volume_l") {
      const num = Number(v);
      if (!Number.isNaN(num)) {
        assertions.push({
          capability_id: "backpack.capacity.litres",
          state: "asserted",
          value: num,
          measure: {
            value: Math.round(num * 10),
            unit: "LTR",
            scale: 1,
            display_text: "L",
          },
          source_value: sourceValue,
          evidence_ids: [pushEv(k, v)],
          vocabulary_version: BACKPACK_VOCAB_VERSION,
        });
      }
    }
  }

  return { assertions, evidence };
}

