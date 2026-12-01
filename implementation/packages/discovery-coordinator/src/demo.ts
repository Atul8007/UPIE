import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DiscoveryIntent } from "@upie/capability-model";
import {
  createDefaultMerchantFixtures,
  startMockMerchantServer,
} from "@upie/merchant-mock";
import { DiscoveryCoordinator } from "./coordinator.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INTENT_PATH = path.resolve(
  __dirname,
  "../../../../examples/discovery-request.json"
);

async function main() {
  const fixtures = createDefaultMerchantFixtures();
  const mA = await startMockMerchantServer(fixtures.merchantA);
  const mB = await startMockMerchantServer(fixtures.merchantB);
  const mC = await startMockMerchantServer(fixtures.merchantC);

  const coordinator = new DiscoveryCoordinator({ allowLocalhostHttp: true });
  await coordinator.startPlatformProfileHost();

  coordinator.registerMerchant({
    merchant_id: mA.merchantId,
    name: mA.merchantName,
    profile_uri: mA.profileUri,
    consented: true,
  });
  coordinator.registerMerchant({
    merchant_id: mB.merchantId,
    name: mB.merchantName,
    profile_uri: mB.profileUri,
    consented: true,
  });
  coordinator.registerMerchant({
    merchant_id: mC.merchantId,
    name: mC.merchantName,
    profile_uri: mC.profileUri,
    consented: true,
  });

  try {
    const intent = JSON.parse(fs.readFileSync(INTENT_PATH, "utf8")) as DiscoveryIntent;
    const response = await coordinator.discover(intent);

    console.log("=== UPIE — Universal Product Intelligence Engine (Demo) ===");
    console.log("Coverage:", response.coverage_disclosure);
    console.log("\nMerchant negotiation statuses:");
    for (const st of response.source_statuses) {
      console.log(
        ` - ${st.merchant_id}: status=${st.status}, ext=${st.extension_negotiated}, count=${st.result_count}, latency=${st.latency_ms}ms`
      );
    }

    console.log("\nFunctional discovery results (ranked):");
    for (const r of response.results) {
      console.log(
        ` - [${r.relationship}] ${r.product.title} (${r.merchant.merchant_id}/${r.product.variant_id}) | cluster=${r.identity_cluster_id ?? "none"} | price=${r.product.price?.amount} ${r.product.price?.currency} | score=${r.match_score} | unmet=[${(r.unmet_requirements ?? []).join(", ")}] | unknown=[${(r.unknown_requirements ?? []).join(", ")}] | conflicted=[${(r.conflicted_requirements ?? []).join(", ")}]`
      );
    }

    console.log("\nStandard-search fallback results (non-extension merchant):");
    for (const fb of response.fallback_results) {
      console.log(
        ` - [${fb.relationship}] ${fb.product.title} (${fb.merchant.merchant_id}/${fb.product.variant_id}) | fallback=${fb.fallback}`
      );
    }

    if (response.results[0]?.product.variant_id) {
      const reval = await coordinator.revalidateOffer(
        response.results[0].merchant.merchant_id,
        response.results[0].product.variant_id
      );
      console.log("\nLive UCP catalog.lookup revalidation of top offer:", reval);
    }
  } finally {
    await coordinator.stop();
    await Promise.all([mA.close(), mB.close(), mC.close()]);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

