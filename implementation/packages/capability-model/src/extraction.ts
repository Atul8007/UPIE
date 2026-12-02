import type {
  CapabilityAssertion,
  EvidenceRecord,
  SemanticState,
  UcpMeasure,
} from "./types.ts";
import { BACKPACK_VOCAB_VERSION } from "./vocabulary.ts";

/**
 * Raw listing content exactly as a merchant publishes it. Every field is untrusted free text.
 */
export interface RawListingContent {
  title?: string;
  bullets?: string[];
  description?: string;
  /** Spec table rows with keys as published (any language / casing / naming scheme). */
  spec_table?: Record<string, unknown>;
}

export interface RawListingInput {
  merchant_id: string;
  product_id: string;
  observed_at: string;
  source_uri?: string;
  publisher?: string;
  listing: RawListingContent;
}

export const EXTRACTOR_VERSION = "deterministic_text_extraction@2.0.0";

// ---------------------------------------------------------------------------
// Segmentation
// ---------------------------------------------------------------------------

type SegmentSource = "spec" | "title" | "bullet" | "description";

interface Segment {
  source: SegmentSource;
  /** Location label for provenance, e.g. `spec:Capacity`, `bullet[2]`. */
  locator: string;
  original: string;
  /** Normalized spec key (spec rows only). */
  key?: string;
  /** Normalized spec value (spec rows only). */
  value?: string;
}

interface Clause {
  seg: Segment;
  text: string;
  /** For spec rows: whether the value itself affirms / negates / defers the key's feature. */
  truth?: Truth;
}

type Truth = "yes" | "no" | "separately";

const SOURCE_PRIORITY: Record<SegmentSource, number> = {
  spec: 0,
  title: 1,
  bullet: 2,
  description: 3,
};

/** Canonicalises merchant text: Unicode folding, quote/dash unification, decimal commas. */
export function normalizeListingText(raw: string): string {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[​-‏‪-‮⁠﻿]/g, "")
    .replace(/[“”„″ʺ]/g, '"')
    .replace(/[‘’′]/g, "'")
    .replace(/[‐-―−]/g, "-")
    // decimal comma: "1,2 kg" / "15,6 zoll" -> "1.2 kg" / "15.6 zoll" (keeps "1,200 g")
    .replace(/(\d),(\d{1,2})(?!\d)/g, "$1.$2")
    .replace(/\s+/g, " ")
    .trim();
}

function segmentsOf(listing: RawListingContent): Segment[] {
  const segs: Segment[] = [];
  for (const [k, v] of Object.entries(listing.spec_table ?? {})) {
    if (v === undefined || v === null) continue;
    const key = normalizeListingText(k.replace(/_/g, " "));
    const value = normalizeListingText(typeof v === "string" ? v : String(v));
    segs.push({ source: "spec", locator: `spec:${k}`, original: `${k}: ${String(v)}`, key, value });
  }
  if (listing.title) segs.push({ source: "title", locator: "title", original: listing.title });
  (listing.bullets ?? []).forEach((b, i) =>
    segs.push({ source: "bullet", locator: `bullet[${i}]`, original: b })
  );
  if (listing.description) {
    segs.push({ source: "description", locator: "description", original: listing.description });
  }
  return segs;
}

function specTruth(value: string): Truth | undefined {
  const v = value.trim();
  if (/^(no|none|n|false|0|-|—|x|✗|✘|not included|not available|without|nein|non|n\/a)\b/.test(v)) return "no";
  if (/\b(sold separately|available separately|optional|not included|accessory)\b/.test(v)) return "separately";
  if (/^(yes|y|true|1|✓|✔|included|available|with|present|ja|oui|si|standard|integrated|built[- ]?in)\b/.test(v)) return "yes";
  return undefined;
}

function clausesOf(segs: Segment[]): Clause[] {
  const out: Clause[] = [];
  for (const seg of segs) {
    if (seg.source === "spec") {
      out.push({ seg, text: `${seg.key}: ${seg.value}`, truth: specTruth(seg.value ?? "") });
      continue;
    }
    const text = normalizeListingText(seg.original);
    for (const part of text.split(/(?<=[.!?;])\s+|\s*[|•·▪●✔✓►]\s*|\s*\n\s*/)) {
      const t = part.trim();
      if (t) out.push({ seg, text: t });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Negation / deferral scope
// ---------------------------------------------------------------------------

const NEGATOR_BEFORE = /\b(no|not|without|non|never|lacks?|lacking|excluding|excludes|doesn't|does not|isn't|is not|aren't|are not|cannot|can't|nor)\b[^.;:!?()]{0,30}$/;
const NEGATOR_AFTER = /^(\s*[:=-]\s*(no|none|n\/a|nein|non)\b|[^.;!?]{0,35}?\b(not included|not supplied|not provided|excluded|is not included|are not included|not part of)\b)/;
const DEFERRAL = /\b(sold separately|available separately|purchased separately|optional(ly)?|add-on|accessory|accessories|at extra cost|extra charge|not included)\b/;

function isNegated(clause: Clause, index: number, length: number): boolean {
  if (clause.truth === "no") return true;
  const before = clause.text.slice(Math.max(0, index - 45), index);
  if (NEGATOR_BEFORE.test(before)) return true;
  const after = clause.text.slice(index + length, index + length + 45);
  return NEGATOR_AFTER.test(after);
}

function isDeferred(clause: Clause): boolean {
  return clause.truth === "separately" || DEFERRAL.test(clause.text);
}

// ---------------------------------------------------------------------------
// Candidates and assertion building
// ---------------------------------------------------------------------------

interface Candidate {
  capability_id: string;
  state: SemanticState;
  value: unknown;
  measure?: UcpMeasure;
  rule: string;
  clause: Clause;
  /** Volume of a sub-compartment rather than the whole bag. */
  partial?: boolean;
  /** A figure the listing labels as the expanded volume. */
  expandedFigure?: boolean;
}

function mk(
  capability_id: string,
  value: unknown,
  rule: string,
  clause: Clause,
  extra: Partial<Candidate> = {}
): Candidate {
  return { capability_id, state: "asserted", value, rule, clause, ...extra };
}

function byPriority(a: Candidate, b: Candidate): number {
  return SOURCE_PRIORITY[a.clause.seg.source] - SOURCE_PRIORITY[b.clause.seg.source];
}

function measureOf(value: number, unit: string, display: string): UcpMeasure {
  return { value: Math.round(value * 10), unit, scale: 1, display_text: display };
}

// ---------------------------------------------------------------------------
// Capability extractors
// ---------------------------------------------------------------------------

const WATER_RANK: Record<string, number> = {
  water_repellent: 1,
  rain_resistant: 2,
  water_resistant: 3,
  waterproof: 4,
};

const COMPONENT_NOUN = /^(zips?|zippers?|zipped|zippered|pockets?|pouch(es)?|phone|compartments?|sleeves?|base|bottom|cases?|bag for|inserts?|stuff ?sacks?|cover|liners?|closures?|flaps?|seams?|lid)$/;
const BODY_NOUN = /^(backpacks?|bags?|packs?|rucksacks?|daypacks?|material|fabrics?|body|construction|design|shell|outer|exterior|main|tarpaulin|nylon|polyester|protection)$/;

/** Decides whether a protection claim applies to a component (zip, pocket) rather than the bag body. */
function isComponentClaim(text: string, index: number, length: number): boolean {
  const after = text.slice(index + length).replace(/^[\s,-]+/, "").split(/[\s,.;:()]+/).slice(0, 4);
  for (const w of after) {
    if (BODY_NOUN.test(w)) return false;
    if (COMPONENT_NOUN.test(w)) return true;
  }
  const before = text.slice(Math.max(0, index - 40), index);
  if (/\b(zips?|zippers?|pockets?|pouch|phone|compartment|sleeve|base|bottom)\s+(is|are)\s+(fully\s+|100%\s+)?$/.test(before)) {
    return true;
  }
  return false;
}

function extractWater(clauses: Clause[]): Candidate[] {
  const cands: Candidate[] = [];
  const cap = "backpack.water_protection.level";
  const patterns: Array<[RegExp, string, string]> = [
    [/\b(?:100\s*%\s*)?water[\s-]?proof(?:ed|ing)?\b/g, "waterproof", "waterproof_term"],
    [/\bsubmersible\b/g, "waterproof", "submersible"],
    [/\b(?:rf|hf|high[\s-]?frequency)?[\s-]?welded\b/g, "waterproof", "welded_construction"],
    [/\bwater[\s-]?resist(?:ant|ance)\b/g, "water_resistant", "water_resistant_term"],
    [/\bweather[\s-]?(?:proof(?:ing|ed)?|resistant|resistance|sealed)\b/g, "water_resistant", "weather_term"],
    [/\bsplash[\s-]?(?:proof|resistant)\b/g, "water_resistant", "splash_term"],
    [/\bshower[\s-]?proof\b/g, "water_resistant", "showerproof"],
    [/\brain[\s-]?(?:resistant|proof)\b/g, "rain_resistant", "rain_resistant_term"],
    [/\bdwr\b/g, "water_repellent", "dwr"],
    [/\bwater[\s-]?repell?(?:ent|ant|ing|s)\b/g, "water_repellent", "repellent_term"],
    [/\brepels?\s+water\b/g, "water_repellent", "repels_water"],
    [/\bhydrophobic\b/g, "water_repellent", "hydrophobic"],
  ];

  for (const clause of clauses) {
    const isSpec = clause.seg.source === "spec";
    if (isSpec && clause.truth === "no") continue;
    // For spec rows the value carries the claim ("WATERPROOF: Water repellent"). The key only
    // contributes when the value is a bare affirmation ("Waterproof: Yes") — a weak flag.
    const bareFlag = isSpec && clause.truth === "yes" && (clause.seg.value ?? "").trim().split(/\s+/).length <= 2;
    const t = isSpec && !bareFlag ? (clause.seg.value ?? "") : clause.text;
    const scoped: Clause = { ...clause, text: t };

    for (const [re, level, rule] of patterns) {
      for (const m of t.matchAll(re)) {
        const idx = m.index ?? 0;
        if (isNegated(scoped, idx, m[0].length)) continue;
        if ((level === "waterproof" || level === "water_resistant") && isComponentClaim(t, idx, m[0].length)) continue;
        // "waterproof rain cover" is a rain-cover claim, handled below
        if (/^\s*(rain\s*)?cover\b/.test(t.slice(idx + m[0].length))) continue;
        // Hedged claims ("nearly water-resistant") fall short of the level they name.
        if (/\b(nearly|almost|partially|partly|somewhat|semi|fairly|quasi)[\s-]*$/.test(t.slice(Math.max(0, idx - 12), idx))) continue;
        // "Rain cover ... for water-resistance": the protection described is the cover's.
        if (level !== "water_repellent" && /\brain[\s-]?(cover|hood|fly|shield|guard|protector)s?\b/.test(t)) continue;
        cands.push(mk(cap, level, bareFlag ? `${rule}_bare_flag` : rule, clause));
      }
    }

    // IP code: second digit is the water ingress rating (IPX4 / IP54 / IP67 ...)
    for (const m of t.matchAll(/\bip\s?-?([0-6x])([0-9])\b/g)) {
      const d = Number(m[2]);
      if (isNegated(scoped, m.index ?? 0, m[0].length)) continue;
      if (isComponentClaim(t, m.index ?? 0, m[0].length)) continue;
      if (d >= 6) cands.push(mk(cap, "waterproof", `ip_code_${m[1]}${m[2]}`, clause));
      else if (d >= 4) cands.push(mk(cap, "water_resistant", `ip_code_${m[1]}${m[2]}`, clause));
    }

    // Included rain cover -> rain_resistant (a cover sold separately does not count)
    for (const m of t.matchAll(/\brain[\s-]?(?:cover|hood|fly|shield|guard|jacket|protector)s?\b/g)) {
      if (isNegated(scoped, m.index ?? 0, m[0].length)) continue;
      if (isDeferred(scoped)) continue;
      cands.push(mk(cap, "rain_resistant", "included_rain_cover", clause));
    }
  }
  return cands;
}

function extractHelmet(clauses: Clause[]): Candidate[] {
  const cands: Candidate[] = [];
  const cap = "backpack.helmet_carry.method";
  for (const clause of clauses) {
    // "helmet visor compartment", "in-helmet tube" etc. are not helmet carry.
    const t = clause.text.replace(/\bhelmet\s+(visor|shield|lock\s+cable|communicat\w*|intercom|tube)\b|\bin[\s-]helmet\b/g, " ");
    const hm = /\bhelmets?\b/.exec(t);
    if (!hm) continue;

    const negated =
      isNegated(clause, hm.index, hm[0].length) ||
      /\bhelmets?\b[^.;]{0,30}\b(not included|not supported|not possible)\b/.test(t);

    // "(not suitable for helmets)" restricts what something else is for; it is neither a
    // helmet-carry claim nor a statement that the pack has no helmet carry.
    if (/\bnot\s+(suitable|designed|intended|meant|made)\s+(for|to)\b[^.;]{0,20}\bhelmets?\b/.test(t)) continue;

    let method: string | undefined;
    let rule = "";
    if (
      /\bhelmet\s+(compartment|pocket|storage|bay|section|chamber|garage)\b/.test(t) ||
      /\b(fits?|holds?|stores?|store|stow|carry|keep|accommodates?)\b[^.;]{0,40}\bhelmets?\b[^.;]{0,25}\binside\b/.test(t) ||
      /\binside\b[^.;]{0,25}\b(fits?|holds?)\b[^.;]{0,25}\bhelmets?\b/.test(t) ||
      /\b(compartment|pocket)\s+(for|fits?|holds?|accommodates?)\s+(a\s+|your\s+|the\s+|full[\s-]?face\s+|open[\s-]?face\s+|any\s+)*helmets?\b/.test(t)
    ) {
      method = "integrated_compartment";
      rule = "helmet_compartment";
    } else if (/\bhelmet\s+(holder|hook|strap|straps|clip|attachment|loop|loops|buckle|fixing|sling|mount)\b/.test(t)) {
      method = "external_holder";
      rule = "helmet_holder";
    } else if (
      /\bhelmet\s+(carrier|carry|carrying|holding|lock)\b/.test(t) ||
      /\b(carry|carrying|attach|attaching|secure|securing|hold|holding|strap|hang|hanging|clip|lash|fix)\b[^.;,]{0,25}\b(a\s+|your\s+|the\s+)?helmets?\b/.test(t)
    ) {
      // Generic "helmet carrier" wording: a holder unless a more specific mechanism is named.
      method = "external_holder";
      rule = "helmet_carry_generic";
    }
    if (/\bhelmet\s+(net|mesh)\b/.test(t) || /\b(net|mesh)\b[^.;]{0,30}\bhelmets?\b/.test(t) || /\bhelmets?\b[^.;]{0,30}\b(net|mesh)\b/.test(t)) {
      // An explicit net trumps the generic "carry your helmet" holder phrasing.
      if (method !== "integrated_compartment" && rule !== "helmet_holder") {
        method = "external_net";
        rule = "helmet_net";
      }
    }
    if (clause.seg.source === "spec" && !method && (clause.truth === "yes" || clause.truth === "separately")) {
      method = /\b(net|mesh)\b/.test(t)
        ? "external_net"
        : /\b(compartment|pocket|storage)\b/.test(t)
        ? "integrated_compartment"
        : "external_holder";
      rule = "spec_helmet_key";
    }

    if (negated) {
      cands.push(mk(cap, "none", "helmet_negated", clause, { state: "explicitly_absent" }));
      continue;
    }
    if (!method) continue;
    if (isDeferred(clause)) {
      cands.push(mk(cap, "compatible_accessory", `${rule}_sold_separately`, clause));
      continue;
    }
    cands.push(mk(cap, method, rule, clause));
  }
  return cands;
}

const LAPTOP_CUE = /\b(laptop\w*|macbooks?|ultrabooks?|computers?|notebook computers?|notebookfach|ordinateurs?|portátil|pc)\b/;
const NOTEBOOK_CUE = /\bnotebooks?\b/;

function inchesIn(t: string): number[] {
  const out: number[] = [];
  for (const m of t.matchAll(/(\d{1,2}(?:\.\d{1,2})?)\s*(?:"|''|-?\s*inch(?:es)?\b|-?\s*in\b\.?|-?\s*zoll\b|-?\s*pouces?\b)/g)) {
    const n = Number(m[1]);
    if (n >= 10 && n <= 21) out.push(n);
  }
  for (const m of t.matchAll(/(?<![x×]\s?)(\d{2}(?:\.\d)?)\s*cm\b(?!\s*[x×])/g)) {
    const n = Number(m[1]);
    if (n >= 25 && n <= 55) out.push(Number((n / 2.54).toFixed(1)));
  }
  return out;
}

function extractLaptop(clauses: Clause[]): Candidate[] {
  const cands: Candidate[] = [];
  const present = "backpack.laptop_compartment.present";
  const size = "backpack.laptop_compartment.max_device_size";
  for (const clause of clauses) {
    const t = clause.text;
    const isSpec = clause.seg.source === "spec";
    const keyHit = isSpec && LAPTOP_CUE.test(clause.seg.key ?? "") || (isSpec && NOTEBOOK_CUE.test(clause.seg.key ?? ""));
    const lm = LAPTOP_CUE.exec(t) ?? (NOTEBOOK_CUE.test(t) && inchesIn(t).length ? NOTEBOOK_CUE.exec(t) : null);
    if (!lm && !keyHit) continue;
    if (!keyHit && /\b(tablet|ipad)\b/.test(t) && !LAPTOP_CUE.test(t)) continue;

    const idx = lm?.index ?? 0;
    const negated = isSpec ? clause.truth === "no" : isNegated(clause, idx, lm?.[0].length ?? 0);
    if (negated) {
      cands.push(mk(present, false, "laptop_negated", clause, { state: "explicitly_absent" }));
      continue;
    }

    const sizes = inchesIn(t);
    if (isSpec && sizes.length === 0) {
      const bare = /^(\d{2}(?:\.\d{1,2})?)$/.exec((clause.seg.value ?? "").trim());
      if (bare && Number(bare[1]) >= 10 && Number(bare[1]) <= 21) sizes.push(Number(bare[1]));
    }
    const hasCompartmentWord = /\b(sleeve|compartment|pocket|section|slot|fits?|holds?|up to|padded|dedicated|storage|space|carry|protect)/.test(t);
    if (sizes.length || hasCompartmentWord || clause.truth === "yes") {
      cands.push(mk(present, true, sizes.length ? "laptop_with_size" : "laptop_compartment", clause));
    }
    if (sizes.length) {
      const max = Math.max(...sizes);
      cands.push(mk(size, max, "laptop_size", clause, { measure: measureOf(max, "INH", "in") }));
    }
  }
  return cands;
}

const LITRE = String.raw`(?:l|ltr|ltrs|litres?|liters?)\b`;

function extractCapacity(clauses: Clause[]): Candidate[] {
  const cands: Candidate[] = [];
  const cap = "backpack.capacity.litres";
  const exp = "backpack.expandable.present";
  for (const clause of clauses) {
    const t = clause.text;
    const isSpec = clause.seg.source === "spec";
    const key = clause.seg.key ?? "";
    if (isSpec && /\b(bladder|hydration|reservoir|load|weight|laptop)\b/.test(key)) continue;
    const specCapKey = isSpec && /\b(capacity|volume|litres?|liters?|fassungsverm|contenance|capacit|storage)\b/.test(key);
    const scope = isSpec ? (clause.seg.value ?? "") : t;

    const nearHydration = (i: number) =>
      /\b(bladder|reservoir|hydration|hydra|bottle|drink|water bag|inserts?|accessory|accessories|add-on|sold separately|molle)\b/.test(scope.slice(Math.max(0, i - 30), i + 35));
    // "25L or 40L": the listing covers several sizes -> no single capacity claim.
    const expRange = new RegExp(String.raw`(\d+(?:\.\d+)?)\s*${LITRE}\s*(?:,|/|\()?\s*(\d+(?:\.\d+)?)\s*${LITRE}\s*\)?\s*expanded`).exec(scope);
    if (expRange && Number(expRange[2]) > Number(expRange[1])) {
      const lo = Number(expRange[1]);
      cands.push(mk(cap, lo, "capacity_unexpanded_of_pair", clause, { measure: measureOf(lo, "LTR", "L") }));
      cands.push(mk(exp, true, "capacity_expanded_pair", clause));
      continue;
    }
    if (new RegExp(String.raw`\d\s*${LITRE}\s*(?:,|or|/)\s*\d+(?:\.\d+)?\s*${LITRE}`).test(scope)) continue;
    // Sub-compartment volumes are not the bag's capacity.
    const specPartial = isSpec && /\b(compartment|pocket|organi[sz]er|pouch|section|side|front|lid)\b/.test(key) && !/\btotal\b/.test(key);
    const partialAt = (i: number, len: number) =>
      specPartial ||
      (!isSpec &&
        !/\b(total|overall)\b/.test(scope) &&
        (/^[^.;,]{0,40}?\b(compartments?|pockets?|organi[sz]ers?|pouch(es)?|sections?|lid|beavertail)\b/.test(scope.slice(i + len)) ||
          /\b(main compartment|pocket|organi[sz]er|pouch|lid)\b[^.;,]{0,15}$/.test(scope.slice(Math.max(0, i - 30), i))));
    const partial = specPartial;

    const range = new RegExp(String.raw`(\d+(?:\.\d+)?)\s*(?:${LITRE})?\s*(?:-|to|/|–)\s*(\d+(?:\.\d+)?)\s*${LITRE}`, "g");
    let found = false;
    for (const m of scope.matchAll(range)) {
      if (nearHydration(m.index ?? 0)) continue;
      const lo = Number(m[1]);
      const hi = Number(m[2]);
      if (lo < 3 || hi > 150 || hi <= lo) continue;
      cands.push(mk(cap, lo, "capacity_range_unexpanded", clause, { measure: measureOf(lo, "LTR", "L"), partial: partialAt(m.index ?? 0, m[0].length) }));
      cands.push(mk(exp, true, "capacity_range", clause));
      found = true;
      break;
    }
    if (found) continue;

    const single = new RegExp(String.raw`(\d+(?:\.\d+)?)\s*-?\s*${LITRE}`, "g");
    for (const m of scope.matchAll(single)) {
      if (nearHydration(m.index ?? 0)) continue;
      const lead = scope.slice(Math.max(0, (m.index ?? 0) - 25), m.index);
      const trail = scope.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 25);
      if (
        /(\badds?|\badditional|\bextra|\bmore|\banother|\+)\s*(up to\s*|approx\.?\s*|about\s*|around\s*)?$/.test(lead) ||
        /^\s*(of\s+)?(added|additional|extra|more)\b/.test(trail)
      ) {
        cands.push(mk(exp, true, "capacity_increment", clause));
        continue;
      }
      const n = Number(m[1]);
      if (n < 3 || n > 150) continue;
      const expandedFigure = /^\s*(?:\([^)]*\)\s*)?expanded\b/.test(scope.slice((m.index ?? 0) + m[0].length));
      cands.push(mk(cap, n, expandedFigure ? "capacity_expanded_figure" : "capacity_litres", clause, { measure: measureOf(n, "LTR", "L"), partial: partialAt(m.index ?? 0, m[0].length), expandedFigure }));
      found = true;
      break;
    }
    if (!found && specCapKey) {
      const bare = /^(\d+(?:\.\d+)?)$/.exec(scope.trim());
      if (bare && Number(bare[1]) >= 3 && Number(bare[1]) <= 150) {
        const n = Number(bare[1]);
        cands.push(mk(cap, n, "spec_capacity_bare", clause, { measure: measureOf(n, "LTR", "L"), partial }));
      }
    }
  }
  return cands;
}

function extractExpandable(clauses: Clause[]): Candidate[] {
  const cands: Candidate[] = [];
  for (const clause of clauses) {
    const m = /\b(expand(?:able|s|ing|ed)?|expansion|extendable|extendible)\b/.exec(clause.text);
    if (!m) continue;
    if (/\bexpanded\s+(polystyrene|foam|eps)\b/.test(clause.text)) continue;
    if (/^\s*((outer|front|side|bottle|mesh|top)\s+)?(pockets?|pouch)\b/.test(clause.text.slice(m.index + m[0].length))) continue;
    if (isNegated(clause, m.index, m[0].length)) {
      cands.push(mk("backpack.expandable.present", false, "expandable_negated", clause, { state: "explicitly_absent" }));
      continue;
    }
    cands.push(mk("backpack.expandable.present", true, "expandable_term", clause));
  }
  return cands;
}

function gramsFrom(n: number, unit: string): number | undefined {
  if (/^(kg|kgs|kilo|kilos|kilograms?)$/.test(unit)) return n * 1000;
  if (/^(g|gr|grams?|gm|gms)$/.test(unit)) return n;
  if (/^(lb|lbs|pounds?)$/.test(unit)) return Math.round(n * 453.592);
  if (/^(oz|ounces?)$/.test(unit)) return Math.round(n * 28.3495);
  return undefined;
}

const MASS = String.raw`(\d+(?:\.\d+)?)\s*(kg|kgs|kilos?|kilograms?|g|gr|grams?|gm|gms|lbs?|pounds?|oz|ounces?)\b`;
const LOAD_CONTEXT = /\b(load|capacity|carry up to|carries up to|holds? up to|max(?:imum)?|supports?|payload|bear|rated for)\b/;

function extractWeight(clauses: Clause[]): Candidate[] {
  const cands: Candidate[] = [];
  const cap = "backpack.weight.grams";
  for (const clause of clauses) {
    const isSpec = clause.seg.source === "spec";
    const key = clause.seg.key ?? "";
    let scope: string;
    if (isSpec) {
      if (!/\b(weight|gewicht|mass|poids|peso)\b/.test(key) || LOAD_CONTEXT.test(key)) continue;
      if (/\b(optional|accessory|rig|bladder|reservoir|cover|with|incl|including|insert)\b/.test(key)) continue;
      scope = clause.seg.value ?? "";
    } else {
      const bareMass = new RegExp(String.raw`^(?:approx\.?\s*)?${MASS}(?:\s*[/(=]\s*${MASS}\)?)?\.?$`).test(clause.text);
      if (!bareMass && !/\bweigh(s|ing|t|ts)?\b/.test(clause.text)) continue;
      if (/\b(optional|accessory|rig|bladder|reservoir|insert)\b[^.;]{0,25}\bweigh/.test(clause.text)) continue;
      scope = clause.text;
    }

    // "1 lb 4 oz"
    const lbOz = /(\d+(?:\.\d+)?)\s*(?:lbs?|pounds?)\s*(\d+(?:\.\d+)?)\s*(?:oz|ounces?)\b/.exec(scope);
    let grams: number | undefined;
    let at = 0;
    if (lbOz) {
      grams = Math.round(Number(lbOz[1]) * 453.592 + Number(lbOz[2]) * 28.3495);
      at = lbOz.index;
    } else {
      for (const m of scope.matchAll(new RegExp(MASS, "g"))) {
        const before = scope.slice(Math.max(0, (m.index ?? 0) - 30), m.index);
        if (!isSpec && LOAD_CONTEXT.test(before)) continue;
        const g = gramsFrom(Number(m[1]), m[2]);
        if (g === undefined) continue;
        grams = g;
        at = m.index ?? 0;
        break;
      }
    }
    if (grams === undefined && isSpec) {
      const unitInKey = /\((kg|g|lbs?|oz)\)|\b(kg|grams?|lbs?)\b/.exec(key);
      const bare = /^(\d+(?:\.\d+)?)$/.exec(scope.trim());
      if (unitInKey && bare) grams = gramsFrom(Number(bare[1]), unitInKey[1] ?? unitInKey[2]);
    }
    if (grams === undefined || grams < 100 || grams > 6000) continue;
    if (!isSpec && isNegated(clause, at, 1)) continue;
    const g = Math.round(grams);
    cands.push(mk(cap, g, isSpec ? "spec_weight" : "text_weight", clause, { measure: measureOf(g, "GRM", "g") }));
  }
  return cands;
}

const MATERIAL_TERMS =
  /\b((?:\d{2,4}\s?d(?:enier)?\s+)?(?:ballistic\s+nylon|cordura(?:\s+(?:nylon|ballistic))?|ripstop\s+(?:nylon|polyester)|ripstop|x-?pac|dyneema|hypalon|tarpaulin|tarp|tpu|pvc|nylon|polyester|polyamide|poly-?fabric|canvas|leather|polycarbonate|carbon fib(?:re|er)))\b/;

function extractMaterial(clauses: Clause[]): Candidate[] {
  const cands: Candidate[] = [];
  const cap = "backpack.material.primary";
  for (const clause of clauses) {
    const isSpec = clause.seg.source === "spec";
    const key = clause.seg.key ?? "";
    if (isSpec) {
      if (!/\b(material|fabric|shell|outer|exterior|construction|composition|stoff|obermaterial|mati[eè]re?|mat[eé]riau|tissu)/.test(key)) continue;
      if (/\b(lining|inner|interior|strap|zip|buckle|padding|foam|hardware|back panel)\b/.test(key)) continue;
      const v = (clause.seg.value ?? "").trim();
      if (!/[a-z]/.test(v)) continue;
      const known = MATERIAL_TERMS.exec(v);
      cands.push(mk(cap, (known ? known[1] : v).slice(0, 80), "spec_material", clause));
      continue;
    }
    const m = MATERIAL_TERMS.exec(clause.text);
    if (!m) continue;
    const t = clause.text;
    const bareMaterialBullet = clause.seg.source === "bullet" && t.replace(/[^a-z0-9 ]/g, "").trim().split(/\s+/).length <= 4;
    if (!bareMaterialBullet && !/\b(made|material|fabric|shell|construct|outer|exterior|body|built|crafted|manufactured)\b/.test(t) && !/\d\s?d\b/.test(m[1])) continue;
    if (/\b(lining|liner|lined|inner|interior|strap|webbing|zip|zipper|logo|patch|trim)\b/.test(t.slice(Math.max(0, (m.index ?? 0) - 25), m.index))) continue;
    cands.push(mk(cap, m[1], "text_material", clause));
  }
  return cands;
}

function extractBoolean(
  clauses: Clause[],
  cap: string,
  re: RegExp,
  rule: string,
  opts: { skipTitle?: RegExp; reportNegation?: boolean } = {}
): Candidate[] {
  const cands: Candidate[] = [];
  for (const clause of clauses) {
    const m = re.exec(clause.text);
    if (!m) continue;
    if (opts.skipTitle && clause.seg.source === "title" && opts.skipTitle.test(m[0])) continue;
    if (isNegated(clause, m.index, m[0].length) || /\bnon[\s-]$/.test(clause.text.slice(0, m.index))) {
      if (opts.reportNegation) {
        cands.push(mk(cap, false, `${rule}_negated`, clause, { state: "explicitly_absent" }));
      }
      continue;
    }
    cands.push(mk(cap, true, rule, clause));
  }
  return cands;
}

function extractCondition(clauses: Clause[]): Candidate[] {
  const cands: Candidate[] = [];
  const cap = "backpack.condition";
  for (const clause of clauses) {
    const t = clause.text;
    const isSpec = clause.seg.source === "spec";
    const conditionContext = (isSpec && /\b(condition|zustand|état)\b/.test(clause.seg.key ?? "")) || /\bcondition\b/.test(t);
    if (/\b(refurbished|renewed|reconditioned)\b/.test(t)) {
      cands.push(mk(cap, "refurbished", "refurbished_term", clause));
    } else if (/\b(pre[\s-]?owned|second[\s-]?hand|pre[\s-]?loved)\b/.test(t) || ((conditionContext || clause.seg.source === "title") && /\bused\b/.test(t) && !/\bused\s+(for|by|to|in|with|as)\b/.test(t))) {
      cands.push(mk(cap, "used", "used_term", clause));
    } else if (/\bbrand[\s-]new\b|\bnew with tags\b|\bnwt\b/.test(t) || (conditionContext && /\bnew\b/.test(t))) {
      cands.push(mk(cap, "new", "new_term", clause));
    }
  }
  return cands;
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

const HELMET_RANK: Record<string, number> = {
  integrated_compartment: 4,
  external_holder: 3,
  external_net: 2,
  compatible_accessory: 1,
};

function helmetRank(c: Candidate): number {
  // Generic "helmet carrier" wording ranks below an explicitly named net.
  return c.rule === "helmet_carry_generic" ? 1.5 : HELMET_RANK[String(c.value)];
}

/** Numeric claims from different places that disagree by more than 3% are a conflict. */
function numericConflict(list: Candidate[]): boolean {
  const vals = list.map((c) => Number(c.value));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  return hi - lo > Math.max(0.1, hi * 0.03);
}

function conflicted(cap: string, list: Candidate[]): Candidate {
  return { ...list[0], capability_id: cap, state: "conflicted", value: undefined, measure: undefined, rule: "sources_disagree" };
}

function resolve(cap: string, cands: Candidate[]): Candidate | undefined {
  const list = cands.filter((c) => c.capability_id === cap);
  if (list.length === 0) return undefined;
  const positives = list.filter((c) => c.state === "asserted");
  const negatives = list.filter((c) => c.state === "explicitly_absent");

  switch (cap) {
    case "backpack.water_protection.level":
      // Strongest body-level claim the listing makes (guide: "strongest level claimed").
    {
      // A bare "Waterproof: Yes" flag is weak evidence. When the listing attributes its water
      // protection to an included rain cover and makes no body-level waterproof claim (IP rating,
      // welded/sealed construction, "waterproof" in prose), the flag is capped at rain_resistant.
      const hasRainCover = positives.some((c) => c.rule === "included_rain_cover");
      const strongWaterproof = positives.some(
        (c) => c.value === "waterproof" && !c.rule.endsWith("_bare_flag")
      );
      const effective = positives
        .filter((c) => !(hasRainCover && !strongWaterproof && c.rule.endsWith("_bare_flag")))
        .sort((a, b) => WATER_RANK[String(b.value)] - WATER_RANK[String(a.value)] || byPriority(a, b));
      return effective[0];
    }
    case "backpack.helmet_carry.method": {
      const real = positives.filter((c) => c.value !== "compatible_accessory");
      if (real.length) return real.sort((a, b) => helmetRank(b) - helmetRank(a) || byPriority(a, b))[0];
      if (negatives.length) return negatives.sort(byPriority)[0];
      return positives.sort(byPriority)[0];
    }
    case "backpack.laptop_compartment.max_device_size":
      return positives.sort((a, b) => Number(b.value) - Number(a.value) || byPriority(a, b))[0];
    case "backpack.capacity.litres": {
      const expanded = positives.filter((c) => c.expandedFigure).map((c) => Number(c.value));
      const isExpanded = (c: Candidate) => expanded.some((e) => Math.abs(e - Number(c.value)) <= Math.max(0.1, e * 0.03));
      const whole = positives.filter((c) => !c.partial && !isExpanded(c));
      if (whole.length === 0) return undefined;
      return numericConflict(whole) ? conflicted(cap, whole) : whole.sort(byPriority)[0];
    }
    case "backpack.weight.grams":
      if (positives.length === 0) return undefined;
      return numericConflict(positives) ? conflicted(cap, positives) : positives.sort(byPriority)[0];
    default: {
      // Specific (spec table) beats general (prose); a positive claim beats a stray negation.
      if (positives.length) return positives.sort(byPriority)[0];
      return negatives.sort(byPriority)[0];
    }
  }
}

const ALL_CAPS = [
  "backpack.helmet_carry.method",
  "backpack.water_protection.level",
  "backpack.laptop_compartment.present",
  "backpack.laptop_compartment.max_device_size",
  "backpack.capacity.litres",
  "backpack.expandable.present",
  "backpack.material.primary",
  "backpack.weight.grams",
  "backpack.hydration_compatible.present",
  "backpack.aerodynamic_shell.present",
  "backpack.reflective_elements.present",
  "backpack.condition",
];

/**
 * Extracts typed capability assertions from raw, untrusted merchant listing content
 * (title, bullets, description, spec table) using deterministic, auditable rules.
 *
 * Guarantees:
 * - Every assertion links to an evidence record quoting the exact source text it came from.
 * - Evidence is `merchant_listing` / `source_attributed`: the merchant *claimed* it; nothing
 *   here is ever marked independently verified.
 * - Negated and "sold separately" claims never become positive assertions.
 * - Component-only claims (waterproof zips/pockets) never upgrade the bag's protection level.
 * - Capabilities the text does not mention produce no assertion (unknown stays unknown).
 */
export function extractListingCapabilities(input: RawListingInput): {
  assertions: CapabilityAssertion[];
  evidence: EvidenceRecord[];
} {
  const clauses = clausesOf(segmentsOf(input.listing));
  const cands: Candidate[] = [
    ...extractWater(clauses),
    ...extractHelmet(clauses),
    ...extractLaptop(clauses),
    ...extractCapacity(clauses),
    ...extractExpandable(clauses),
    ...extractMaterial(clauses),
    ...extractWeight(clauses),
    ...extractBoolean(
      clauses,
      "backpack.hydration_compatible.present",
      /\b(hydration|hydra[\s-]?(?:bag|pak|pack)|(?:water\s+)?bladder|reservoir|hose\s+(?:port|outlet|exit|routing|opening|hole|guide)|drink(?:ing)?\s+(?:tube|hose)|camelbak)\b/,
      "hydration_term",
      { reportNegation: true }
    ),
    ...extractBoolean(
      clauses,
      "backpack.aerodynamic_shell.present",
      /\b(hard[\s-]?shell|semi[\s-]?rigid\s+shell|thermo[\s-]?form(?:ed|ing)?|aerodynamic(?:s|ally)?|rigid\s+shell|mou?ld(?:ed)?\s+(?:shell|eva|panel|exterior)|hard\s+case)/,
      "aero_shell_term",
      { skipTitle: /^aero$/, reportNegation: true }
    ),
    ...extractBoolean(
      clauses,
      "backpack.reflective_elements.present",
      /\b(reflective|retro[\s-]?reflective|reflectors?|hi[\s-]?vis(?:ibility)?|high[\s-]?vis(?:ibility)?|scotchlite)\b/,
      "reflective_term",
      { reportNegation: true }
    ),
    ...extractCondition(clauses),
  ];

  const assertions: CapabilityAssertion[] = [];
  const evidence: EvidenceRecord[] = [];
  let n = 1;
  for (const cap of ALL_CAPS) {
    const winner = resolve(cap, cands);
    if (!winner) continue;
    const evidenceId = `ev-${input.merchant_id}-${input.product_id}-x${n++}`;
    evidence.push({
      evidence_id: evidenceId,
      source_type: "merchant_listing",
      document_type: "merchant_catalog_entry",
      source_uri: input.source_uri,
      publisher: input.publisher ?? input.merchant_id,
      claim_value: winner.clause.seg.original.slice(0, 300),
      observed_at: input.observed_at,
      verification_method: EXTRACTOR_VERSION,
      status: "source_attributed",
      scope: "exact_model",
    });
    assertions.push({
      capability_id: cap,
      state: winner.state,
      ...(winner.value !== undefined ? { value: winner.value } : {}),
      ...(winner.measure ? { measure: winner.measure } : {}),
      qualifiers: { extraction_rule: winner.rule, extracted_from: winner.clause.seg.locator },
      source_value: winner.clause.seg.original.slice(0, 300),
      evidence_ids: [evidenceId],
      vocabulary_version: BACKPACK_VOCAB_VERSION,
    });
  }
  return { assertions, evidence };
}
