import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import type {
  CapabilityAssertion,
  DiscoveryIntent,
  EvidenceRecord,
  UcpBarcode,
  UcpPrice,
} from "@upie/capability-model";
import { DiscoveryCoordinator } from "@upie/discovery-coordinator";
import { evaluateCandidate } from "@upie/matcher";
import {
  createDefaultMerchantFixtures,
  startMockMerchantServer,
} from "@upie/merchant-mock";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATASET_PATH = path.resolve(
  __dirname,
  "../../../../tests/evaluation/labelled-dataset/backpacks-eval-v1.json"
);
const REPORT_PATH = path.resolve(
  __dirname,
  "../../../../tests/evaluation/benchmark-report/latest-benchmark.json"
);

interface EvalCase {
  case_id: string;
  description: string;
  intent: DiscoveryIntent;
  assertions: CapabilityAssertion[];
  variant_assertions?: CapabilityAssertion[];
  evidence: EvidenceRecord[];
  price: UcpPrice;
  brand?: string;
  barcodes?: UcpBarcode[];
  metadata?: Record<string, unknown>;
  description_text?: string;
  expected_relationship: string;
  expected_full_match: boolean;
}

const FULL_MATCH_RELS = new Set([
  "exact_identity",
  "same_model_variant",
  "functional_equivalent",
  "functional_substitute",
]);

function evaluateIndependentDataset(): {
  dataset_id: string;
  total_cases: number;
  relationship_exact_accuracy: number;
  mandatory_precision: number;
  mandatory_recall: number;
  false_positive_equivalence_rate: number;
  mismatches: Array<{ case_id: string; expected: string; actual: string }>;
} {
  const raw = JSON.parse(fs.readFileSync(DATASET_PATH, "utf8")) as {
    dataset_id: string;
    cases: EvalCase[];
  };

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  let relMatches = 0;
  const mismatches: Array<{ case_id: string; expected: string; actual: string }> = [];

  for (const c of raw.cases) {
    const res = evaluateCandidate(c.intent, {
      merchant_id: "eval-merchant",
      extension_negotiated: true,
      fallback: false,
      brand: c.brand,
      observed_at: "2026-12-01T10:00:00Z",
      product: {
        id: `prod-${c.case_id}`,
        title: `Eval ${c.case_id}`,
        description: { plain: c.description_text ?? c.description },
        price_range: { min: c.price, max: c.price },
        metadata: { ...(c.metadata ?? {}), ...(c.brand ? { brand: c.brand } : {}) },
        capability_assertions: c.assertions,
        evidence: c.evidence,
        variants: [
          {
            id: `var-${c.case_id}`,
            title: "Standard",
            description: { plain: "Standard" },
            price: c.price,
            barcodes: c.barcodes,
            capability_assertions: c.variant_assertions,
          },
        ],
      },
      variant: {
        id: `var-${c.case_id}`,
        title: "Standard",
        description: { plain: "Standard" },
        price: c.price,
        barcodes: c.barcodes,
        capability_assertions: c.variant_assertions,
      },
    });

    const predictedFull = FULL_MATCH_RELS.has(res.relationship);
    if (predictedFull && c.expected_full_match) tp++;
    else if (predictedFull && !c.expected_full_match) fp++;
    else if (!predictedFull && c.expected_full_match) fn++;
    else tn++;

    if (res.relationship === c.expected_relationship) {
      relMatches++;
    } else {
      mismatches.push({
        case_id: c.case_id,
        expected: c.expected_relationship,
        actual: res.relationship,
      });
    }
  }

  return {
    dataset_id: raw.dataset_id,
    total_cases: raw.cases.length,
    relationship_exact_accuracy: Number((relMatches / raw.cases.length).toFixed(4)),
    mandatory_precision: Number((tp + fp === 0 ? 1 : tp / (tp + fp)).toFixed(4)),
    mandatory_recall: Number((tp + fn === 0 ? 1 : tp / (tp + fn)).toFixed(4)),
    false_positive_equivalence_rate: Number((fp + tn === 0 ? 0 : fp / (fp + tn)).toFixed(4)),
    mismatches,
  };
}

async function main() {
  const datasetMetrics = evaluateIndependentDataset();

  const fixtures = createDefaultMerchantFixtures();
  const mA = await startMockMerchantServer(fixtures.merchantA);
  const mB = await startMockMerchantServer(fixtures.merchantB);
  const mC = await startMockMerchantServer(fixtures.merchantC);

  const coord = new DiscoveryCoordinator({ allowLocalhostHttp: true });
  await coord.startPlatformProfileHost();
  const grantedAt = "2026-12-01T00:00:00Z";

  coord.registerMerchant({
    merchant_id: mA.merchantId,
    name: mA.merchantName,
    domain: "merchant-a.example.com",
    profile_uri: mA.profileUri,
    consent: { status: "active", granted_at: grantedAt, granted_by: "admin", scope: ["catalog.search", "catalog.lookup"] },
    auth: { scheme: "none" },
  });
  coord.registerMerchant({
    merchant_id: mB.merchantId,
    name: mB.merchantName,
    domain: "merchant-b.example.com",
    profile_uri: mB.profileUri,
    consent: { status: "active", granted_at: grantedAt, granted_by: "admin", scope: ["catalog.search", "catalog.lookup"] },
    auth: { scheme: "none" },
  });
  coord.registerMerchant({
    merchant_id: mC.merchantId,
    name: mC.merchantName,
    domain: "merchant-c.example.com",
    profile_uri: mC.profileUri,
    consent: { status: "active", granted_at: grantedAt, granted_by: "admin", scope: ["catalog.search", "catalog.lookup"] },
    auth: { scheme: "none" },
  });

  const evalIntent: DiscoveryIntent = {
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

  try {
    const latencies: number[] = [];
    let latest = await coord.discover(evalIntent);
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      latest = await coord.discover(evalIntent);
      latencies.push(performance.now() - t0);
    }

    latencies.sort((a, b) => a - b);
    const p50 = latencies[Math.floor(latencies.length * 0.5)];
    const p95 = latencies[Math.floor(latencies.length * 0.95)];

    const report = {
      generated_at: new Date().toISOString(),
      environment: "local_loopback_127.0.0.1_node_v26",
      note: "Loopback latency measures local in-process coordinator + 3 HTTP mock servers only; remote WAN merchant latency is not represented here.",
      independent_dataset_evaluation: datasetMetrics,
      mock_federation_check: {
        federation_summary: latest.federation_summary,
        local_loopback_latency_ms: {
          p50: Number(p50.toFixed(2)),
          p95: Number(p95.toFixed(2)),
        },
      },
    };

    fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + "\n");
    console.log(JSON.stringify(report, null, 2));

    if (datasetMetrics.mismatches.length > 0) {
      process.exit(1);
    }
  } finally {
    await coord.stop();
    await Promise.all([mA.close(), mB.close(), mC.close()]);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
