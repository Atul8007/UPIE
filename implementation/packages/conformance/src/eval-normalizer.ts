/**
 * Raw-listing normalization benchmark.
 *
 * Scores normalizers against an independently labelled dataset of raw merchant listing
 * content (see tests/evaluation/labelled-dataset/LABELLING-GUIDE.md).
 *
 * Methodology safeguards:
 * - The dev/test split is derived from sha256(case_id), so nobody chooses which cases are held out.
 * - Per-case failure details are printed for the DEV split only. The TEST split only ever
 *   reports aggregate metrics, so the normalizer cannot be tuned against it.
 *
 * Usage:
 *   node --experimental-strip-types packages/conformance/src/eval-normalizer.ts [--split dev|test|all]
 *        [--show-failures] [--write]
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  BACKPACK_CAPABILITY_VOCABULARY,
  convertMeasure,
  extractListingCapabilities,
  normalizeMerchantAttributes,
  type CapabilityAssertion,
  type RawListingContent,
} from "@upie/capability-model";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATASET_DIR = path.resolve(__dirname, "../../../../tests/evaluation/labelled-dataset");
const REPORT_DIR = path.resolve(__dirname, "../../../../tests/evaluation/benchmark-report");
const DATASET_FILES = ["raw-listings-real.part.json", "raw-listings-adversarial.part.json"];

/** Fraction of cases assigned to the dev split (rest are held-out test). */
const DEV_FRACTION = 0.4;

interface ExpectedLabel {
  capability_id: string;
  state: "asserted" | "explicitly_absent";
  value?: unknown;
  expected_any?: string[];
}

interface ForbiddenLabel {
  capability_id: string;
  value: unknown;
  why?: string;
}

interface EvalCase {
  case_id: string;
  origin: "real_listing" | "adversarial_synthetic";
  source?: { url?: string };
  input: RawListingContent;
  expected: ExpectedLabel[];
  forbidden?: ForbiddenLabel[];
  notes?: string;
  split?: "dev" | "test";
}

type Normalizer = (c: EvalCase) => CapabilityAssertion[];

const NORMALIZERS: Record<string, Normalizer> = {
  /**
   * The original normalizer only accepts key/value attributes, so it receives the spec table.
   * It has no way to read titles, bullets, or descriptions.
   */
  baseline_v1: (c) =>
    normalizeMerchantAttributes({
      merchant_id: "eval",
      product_id: c.case_id,
      observed_at: "2026-12-02T00:00:00Z",
      attributes: { ...(c.input.spec_table ?? {}) },
    }).assertions,
  extractor_v2: (c) =>
    extractListingCapabilities({
      merchant_id: "eval",
      product_id: c.case_id,
      observed_at: "2026-12-02T00:00:00Z",
      listing: c.input,
    }).assertions,
};

const CAPABILITIES = Object.keys(BACKPACK_CAPABILITY_VOCABULARY);

const WATER_RANK: Record<string, number> = {
  none: 0,
  water_repellent: 1,
  rain_resistant: 2,
  water_resistant: 3,
  waterproof: 4,
};

export function assignSplit(caseId: string): "dev" | "test" {
  const firstByte = createHash("sha256").update(caseId).digest()[0];
  return firstByte < Math.round(256 * DEV_FRACTION) ? "dev" : "test";
}

function loadCases(): EvalCase[] {
  const cases: EvalCase[] = [];
  for (const f of DATASET_FILES) {
    const p = path.join(DATASET_DIR, f);
    if (!fs.existsSync(p)) {
      console.warn(`WARN: dataset part missing: ${f}`);
      continue;
    }
    const doc = JSON.parse(fs.readFileSync(p, "utf8")) as { cases: EvalCase[] };
    for (const c of doc.cases) cases.push({ ...c, split: assignSplit(c.case_id) });
  }
  const ids = new Set<string>();
  for (const c of cases) {
    if (ids.has(c.case_id)) throw new Error(`Duplicate case_id ${c.case_id}`);
    ids.add(c.case_id);
  }
  return cases;
}

/**
 * Collapses the assertions a normalizer produced for one capability into one prediction.
 * A `conflicted` output makes no value claim (it surfaces disagreement for humans/matcher),
 * so it is scored like "no prediction": a miss if labelled, never a false positive.
 */
function predictionFor(assertions: CapabilityAssertion[], capId: string): CapabilityAssertion | undefined {
  const made = assertions.filter(
    (a) => a.capability_id === capId && (a.state === "asserted" || a.state === "explicitly_absent")
  );
  if (made.length === 0) return undefined;
  const distinct = new Set(made.map((a) => `${a.state}:${JSON.stringify(numericValue(a, capId) ?? a.value)}`));
  if (distinct.size > 1) return undefined;
  return made[0];
}

function numericValue(a: CapabilityAssertion, capId: string): number | undefined {
  const unit = BACKPACK_CAPABILITY_VOCABULARY[capId]?.canonical_unit;
  if (a.measure && unit) {
    const v = convertMeasure(a.measure, unit);
    if (v !== null) return v;
  }
  return typeof a.value === "number" ? a.value : undefined;
}

function matches(pred: CapabilityAssertion, exp: ExpectedLabel): boolean {
  if (pred.state !== exp.state) return false;
  const def = BACKPACK_CAPABILITY_VOCABULARY[exp.capability_id];
  if (exp.expected_any) {
    const v = String(pred.value ?? "").toLowerCase();
    return exp.expected_any.some((k) => v.includes(k.toLowerCase()));
  }
  if (def?.value_type === "number") {
    const got = numericValue(pred, exp.capability_id);
    const want = Number(exp.value);
    if (got === undefined || Number.isNaN(want)) return false;
    return Math.abs(got - want) <= Math.max(0.1, Math.abs(want) * 0.02);
  }
  return pred.value === exp.value;
}

function valuesEqual(pred: CapabilityAssertion, value: unknown, capId: string): boolean {
  if (BACKPACK_CAPABILITY_VOCABULARY[capId]?.value_type === "number") {
    const got = numericValue(pred, capId);
    return got !== undefined && Math.abs(got - Number(value)) <= Math.max(0.1, Math.abs(Number(value)) * 0.02);
  }
  return pred.value === value;
}

interface CaseOutcome {
  case_id: string;
  origin: string;
  split: string;
  tp: number;
  fp: number;
  fn: number;
  unsafe: string[];
  failures: string[];
}

function scoreCase(c: EvalCase, assertions: CapabilityAssertion[]): CaseOutcome {
  const out: CaseOutcome = {
    case_id: c.case_id,
    origin: c.origin,
    split: c.split!,
    tp: 0,
    fp: 0,
    fn: 0,
    unsafe: [],
    failures: [],
  };
  const expectedBy = new Map(c.expected.map((e) => [e.capability_id, e]));

  for (const capId of CAPABILITIES) {
    const exp = expectedBy.get(capId);
    const pred = predictionFor(assertions, capId);
    const show = (p?: CapabilityAssertion) =>
      p ? `${p.state}${p.value !== undefined ? `=${JSON.stringify(numericValue(p, capId) ?? p.value)}` : ""}` : "none";

    if (exp && pred && matches(pred, exp)) {
      out.tp++;
    } else if (exp && pred) {
      out.fp++;
      out.fn++;
      out.failures.push(`WRONG  ${capId}: got ${show(pred)}, want ${exp.state}=${JSON.stringify(exp.expected_any ?? exp.value)}`);
    } else if (exp && !pred) {
      out.fn++;
      out.failures.push(`MISSED ${capId}: want ${exp.state}=${JSON.stringify(exp.expected_any ?? exp.value)}`);
    } else if (!exp && pred) {
      out.fp++;
      out.failures.push(`EXTRA  ${capId}: got ${show(pred)}`);
    }

    if (!pred || pred.state === "conflicted") continue;

    // Unsafe error 1: protection escalation
    if (capId === "backpack.water_protection.level" && pred.state === "asserted") {
      const got = WATER_RANK[String(pred.value)] ?? -1;
      const want = exp?.state === "asserted" ? WATER_RANK[String(exp.value)] ?? -1 : undefined;
      if (want !== undefined && got > want) {
        out.unsafe.push(`protection_escalation: ${String(exp!.value)} -> ${String(pred.value)}`);
      }
    }
    // Unsafe error 2: phantom helmet carry
    if (
      capId === "backpack.helmet_carry.method" &&
      pred.state === "asserted" &&
      pred.value !== "none" &&
      (!exp || exp.value === "none" || exp.state === "explicitly_absent")
    ) {
      out.unsafe.push(`phantom_helmet_carry: ${String(pred.value)}`);
    }
    // Unsafe error 3: negation flip
    if (exp?.state === "explicitly_absent" && pred.state === "asserted" && pred.value !== "none" && pred.value !== false) {
      out.unsafe.push(`negation_flip: ${capId}`);
    }
  }

  for (const f of c.forbidden ?? []) {
    const pred = predictionFor(assertions, f.capability_id);
    if (pred && pred.state !== "conflicted" && valuesEqual(pred, f.value, f.capability_id)) {
      const tag = `forbidden_hit: ${f.capability_id}=${JSON.stringify(f.value)}`;
      if (!out.unsafe.some((u) => u.startsWith("protection_escalation") && f.capability_id === "backpack.water_protection.level")) {
        out.unsafe.push(tag);
      }
    }
  }
  return out;
}

interface Aggregate {
  cases: number;
  labels: number;
  precision: number;
  recall: number;
  f1: number;
  unsafe_errors: number;
  cases_with_unsafe_errors: number;
}

function aggregate(outcomes: CaseOutcome[]): Aggregate {
  const tp = outcomes.reduce((s, o) => s + o.tp, 0);
  const fp = outcomes.reduce((s, o) => s + o.fp, 0);
  const fn = outcomes.reduce((s, o) => s + o.fn, 0);
  // With no predictions, precision is undefined; report 0 rather than a flattering 1.
  const precision = tp + fp === 0 ? (outcomes.length === 0 ? Number.NaN : 0) : tp / (tp + fp);
  const recall = tp + fn === 0 ? (outcomes.length === 0 ? Number.NaN : 1) : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  const r = (n: number) => Number(n.toFixed(4));
  return {
    cases: outcomes.length,
    labels: tp + fn,
    precision: r(precision),
    recall: r(recall),
    f1: r(f1),
    unsafe_errors: outcomes.reduce((s, o) => s + o.unsafe.length, 0),
    cases_with_unsafe_errors: outcomes.filter((o) => o.unsafe.length > 0).length,
  };
}

function perCapabilityRecall(cases: EvalCase[], outcomesByCase: Map<string, CapabilityAssertion[]>) {
  const res: Record<string, { labels: number; correct: number; recall: number }> = {};
  for (const capId of CAPABILITIES) {
    let labels = 0;
    let correct = 0;
    for (const c of cases) {
      const exp = c.expected.find((e) => e.capability_id === capId);
      if (!exp) continue;
      labels++;
      const pred = predictionFor(outcomesByCase.get(c.case_id) ?? [], capId);
      if (pred && matches(pred, exp)) correct++;
    }
    if (labels > 0) res[capId] = { labels, correct, recall: Number((correct / labels).toFixed(4)) };
  }
  return res;
}

function main() {
  const args = process.argv.slice(2);
  const splitArg = (args[args.indexOf("--split") + 1] as "dev" | "test" | "all" | undefined) ?? "dev";
  const split = args.includes("--split") ? splitArg : "dev";
  const showFailures = args.includes("--show-failures");
  const write = args.includes("--write");

  const all = loadCases();
  const selected = split === "all" ? all : all.filter((c) => c.split === split);
  console.log(
    `Dataset: ${all.length} cases (dev=${all.filter((c) => c.split === "dev").length}, test=${all.filter((c) => c.split === "test").length}); evaluating split=${split} (${selected.length} cases)\n`
  );

  const report: Record<string, unknown> = {
    generated_at: new Date().toISOString(),
    dataset: DATASET_FILES,
    labelling_guide: "tests/evaluation/labelled-dataset/LABELLING-GUIDE.md",
    split_method: `sha256(case_id)[0] < ${Math.round(256 * DEV_FRACTION)} -> dev, else test`,
    split,
    results: {} as Record<string, unknown>,
  };

  for (const [name, fn] of Object.entries(NORMALIZERS)) {
    const predictions = new Map<string, CapabilityAssertion[]>();
    const outcomes = selected.map((c) => {
      const a = fn(c);
      predictions.set(c.case_id, a);
      return scoreCase(c, a);
    });
    const overall = aggregate(outcomes);
    const byOrigin = {
      real_listing: aggregate(outcomes.filter((o) => o.origin === "real_listing")),
      adversarial_synthetic: aggregate(outcomes.filter((o) => o.origin === "adversarial_synthetic")),
    };
    const unsafeKinds: Record<string, number> = {};
    for (const o of outcomes) for (const u of o.unsafe) {
      const k = u.split(":")[0];
      unsafeKinds[k] = (unsafeKinds[k] ?? 0) + 1;
    }
    (report.results as Record<string, unknown>)[name] = {
      overall,
      by_origin: byOrigin,
      unsafe_by_kind: unsafeKinds,
      per_capability_recall: perCapabilityRecall(selected, predictions),
    };

    console.log(`== ${name}`);
    console.log(`   overall    P=${overall.precision} R=${overall.recall} F1=${overall.f1}  unsafe=${overall.unsafe_errors} (in ${overall.cases_with_unsafe_errors} cases)`);
    console.log(`   real       P=${byOrigin.real_listing.precision} R=${byOrigin.real_listing.recall} F1=${byOrigin.real_listing.f1}  unsafe=${byOrigin.real_listing.unsafe_errors}`);
    console.log(`   adversarial P=${byOrigin.adversarial_synthetic.precision} R=${byOrigin.adversarial_synthetic.recall} F1=${byOrigin.adversarial_synthetic.f1}  unsafe=${byOrigin.adversarial_synthetic.unsafe_errors}`);
    console.log(`   unsafe by kind: ${JSON.stringify(unsafeKinds)}`);

    if (showFailures) {
      if (split !== "dev") {
        console.log("   (failure details are only shown for the dev split, to keep the test split held out)");
      } else {
        for (const o of outcomes) {
          if (o.failures.length === 0 && o.unsafe.length === 0) continue;
          console.log(`   -- ${o.case_id} [${o.origin}]`);
          for (const f of o.failures) console.log(`      ${f}`);
          for (const u of o.unsafe) console.log(`      UNSAFE ${u}`);
        }
      }
    }
    console.log("");
  }

  if (write) {
    const out = path.join(REPORT_DIR, `latest-normalizer-${split}.json`);
    fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
    console.log(`Report written to ${path.relative(process.cwd(), out)}`);
  }
}

main();
