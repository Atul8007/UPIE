import { performance } from "node:perf_hooks";
import type { DiscoveryIntent } from "@upie/capability-model";
import { DiscoveryCoordinator } from "@upie/discovery-coordinator";
import {
  createDefaultMerchantFixtures,
  startMockMerchantServer,
} from "@upie/merchant-mock";

interface GroundTruthItem {
  merchant_id: string;
  product_id: string;
  variant_id: string;
  expected_full_match: boolean;
  expected_unknown_or_conflict: boolean;
}

/**
 * Labelled evaluation ground truth for the Ducati-style backpack discovery query
 * (requires helmet carry; prefers water protection & laptop compartment; budget <= 300000 INR).
 */
const GROUND_TRUTH: GroundTruthItem[] = [
  { merchant_id: "merchant-a", product_id: "a-100", variant_id: "a-100-blk", expected_full_match: true, expected_unknown_or_conflict: false },
  { merchant_id: "merchant-a", product_id: "a-101", variant_id: "a-101-red", expected_full_match: true, expected_unknown_or_conflict: false },
  { merchant_id: "merchant-a", product_id: "a-101", variant_id: "a-101-lite", expected_full_match: false, expected_unknown_or_conflict: false },
  { merchant_id: "merchant-a", product_id: "a-102", variant_id: "a-102-blk", expected_full_match: false, expected_unknown_or_conflict: false },
  { merchant_id: "merchant-b", product_id: "b-200", variant_id: "b-200-gry", expected_full_match: true, expected_unknown_or_conflict: false },
  { merchant_id: "merchant-b", product_id: "b-201", variant_id: "b-201-blk", expected_full_match: true, expected_unknown_or_conflict: false },
  { merchant_id: "merchant-b", product_id: "b-202", variant_id: "b-202-blk", expected_full_match: true, expected_unknown_or_conflict: false },
  { merchant_id: "merchant-b", product_id: "b-203", variant_id: "b-203-red", expected_full_match: false, expected_unknown_or_conflict: false },
  { merchant_id: "merchant-b", product_id: "b-204", variant_id: "b-204-blk", expected_full_match: true, expected_unknown_or_conflict: false },
];

const EVAL_INTENT: DiscoveryIntent = {
  category: "backpack",
  reference_product: { brand: "Ducati", category: "backpack" },
  required_capabilities: [
    {
      capability_id: "backpack.helmet_carry.method",
      importance: "required",
      operator: "in",
      value: ["integrated_compartment", "external_holder", "external_net"],
    },
  ],
  preferred_capabilities: [
    {
      capability_id: "backpack.water_protection.level",
      importance: "preferred",
      operator: "in",
      value: ["waterproof", "water_resistant", "rain_resistant"],
    },
    {
      capability_id: "backpack.laptop_compartment.present",
      importance: "preferred",
      operator: "equals",
      value: true,
    },
  ],
  brand_policy: "any",
  budget: { currency: "INR", maximum_amount: 300000 },
  condition: "new",
  market: "IN",
  limit: 20,
};

async function main() {
  const fixtures = createDefaultMerchantFixtures();
  const mA = await startMockMerchantServer(fixtures.merchantA);
  const mB = await startMockMerchantServer(fixtures.merchantB);
  const mC = await startMockMerchantServer(fixtures.merchantC);

  const coord = new DiscoveryCoordinator({ allowLocalhostHttp: true });
  await coord.startPlatformProfileHost();
  coord.registerMerchant({ merchant_id: mA.merchantId, name: mA.merchantName, profile_uri: mA.profileUri, consented: true });
  coord.registerMerchant({ merchant_id: mB.merchantId, name: mB.merchantName, profile_uri: mB.profileUri, consented: true });
  coord.registerMerchant({ merchant_id: mC.merchantId, name: mC.merchantName, profile_uri: mC.profileUri, consented: true });

  try {
    const latencies: number[] = [];
    let latestResponse = await coord.discover(EVAL_INTENT);
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      latestResponse = await coord.discover(EVAL_INTENT);
      latencies.push(performance.now() - t0);
    }

    latencies.sort((a, b) => a - b);
    const p50 = latencies[Math.floor(latencies.length * 0.5)];
    const p95 = latencies[Math.floor(latencies.length * 0.95)];

    const fullMatchRels = new Set([
      "exact_identity",
      "same_model_variant",
      "functional_equivalent",
      "functional_substitute",
    ]);

    let tp = 0;
    let fp = 0;
    let fn = 0;
    let tn = 0;

    for (const gt of GROUND_TRUTH) {
      const pred = latestResponse.results.find(
        (r) =>
          r.merchant.merchant_id === gt.merchant_id &&
          r.product.product_id === gt.product_id &&
          r.product.variant_id === gt.variant_id
      );
      const predictedFull = Boolean(pred && fullMatchRels.has(pred.relationship));
      if (predictedFull && gt.expected_full_match) tp++;
      else if (predictedFull && !gt.expected_full_match) fp++;
      else if (!predictedFull && gt.expected_full_match) fn++;
      else tn++;
    }

    const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
    const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
    const fpRate = fp + tn === 0 ? 0 : fp / (fp + tn);

    const b200 = latestResponse.results.find((r) => r.product.product_id === "b-200");
    const laptopUnknown = b200?.feature_assessments.find(
      (f) => f.capability_id === "backpack.laptop_compartment.present"
    )?.status === "unknown";

    const fallbackOk =
      latestResponse.fallback_results.length === 1 &&
      latestResponse.fallback_results[0].fallback === true &&
      latestResponse.fallback_results[0].relationship === "unclassified";

    console.log(
      JSON.stringify(
        {
          dataset_variants_evaluated: GROUND_TRUTH.length,
          mandatory_precision: Number(precision.toFixed(4)),
          mandatory_recall: Number(recall.toFixed(4)),
          false_positive_equivalence_rate: Number(fpRate.toFixed(4)),
          unknown_preserved_on_b200: laptopUnknown,
          fallback_disclosed_on_merchant_c: fallbackOk,
          merchant_coverage: latestResponse.source_statuses.map((s) => ({
            merchant_id: s.merchant_id,
            status: s.status,
            extension_negotiated: s.extension_negotiated,
            result_count: s.result_count,
          })),
          latency_ms: {
            p50: Number(p50.toFixed(2)),
            p95: Number(p95.toFixed(2)),
          },
        },
        null,
        2
      )
    );
  } finally {
    await coord.stop();
    await Promise.all([mA.close(), mB.close(), mC.close()]);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

