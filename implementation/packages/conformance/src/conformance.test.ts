import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  normalizeMerchantAttributes,
  type DiscoveryIntent,
} from "@upie/capability-model";
import { DiscoveryCoordinator } from "@upie/discovery-coordinator";
import {
  evaluateCandidate,
  inspectAndSanitizeUntrustedText,
} from "@upie/matcher";
import {
  createDefaultMerchantFixtures,
  startMockMerchantServer,
} from "@upie/merchant-mock";
import {
  computeCapabilityIntersection,
  safeFetchJson,
  SsrfBlockedError,
  UcpSchemaValidator,
  validateAuthorityBinding,
  validateSafeUrl,
  type UcpProfile,
} from "@upie/ucp-client";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLES_DIR = path.resolve(__dirname, "../../../../examples");

function loadIntent(): DiscoveryIntent {
  return JSON.parse(
    fs.readFileSync(path.join(EXAMPLES_DIR, "discovery-request.json"), "utf8")
  ) as DiscoveryIntent;
}

test("T001 / Scenario 1: Extension negotiated and composed schemas validate", async () => {
  const fixtures = createDefaultMerchantFixtures();
  const mA = await startMockMerchantServer(fixtures.merchantA);
  const coord = new DiscoveryCoordinator({ allowLocalhostHttp: true });
  await coord.startPlatformProfileHost();
  coord.registerMerchant({
    merchant_id: mA.merchantId,
    name: mA.merchantName,
    profile_uri: mA.profileUri,
    consented: true,
  });

  try {
    const res = await coord.discover(loadIntent());
    assert.equal(res.source_statuses[0].status, "ok");
    assert.equal(res.source_statuses[0].extension_negotiated, true);
    const a100 = res.results.find((r) => r.product.product_id === "a-100");
    assert.ok(a100, "a-100 should be returned");
    assert.equal(a100.relationship, "functional_equivalent");
    assert.equal(a100.merchant.extension_negotiated, true);
  } finally {
    await coord.stop();
    await mA.close();
  }
});

test("T002 / Scenario 2: Unsupported extension falls back to standard catalog search without claiming equivalence", async () => {
  const fixtures = createDefaultMerchantFixtures();
  const mC = await startMockMerchantServer(fixtures.merchantC);
  const coord = new DiscoveryCoordinator({ allowLocalhostHttp: true });
  await coord.startPlatformProfileHost();
  coord.registerMerchant({
    merchant_id: mC.merchantId,
    name: mC.merchantName,
    profile_uri: mC.profileUri,
    consented: true,
  });

  try {
    const res = await coord.discover(loadIntent());
    assert.equal(res.source_statuses[0].status, "fallback");
    assert.equal(res.source_statuses[0].extension_negotiated, false);
    assert.equal(res.results.length, 0);
    assert.equal(res.fallback_results.length, 1);
    assert.equal(res.fallback_results[0].fallback, true);
    assert.equal(res.fallback_results[0].relationship, "unclassified");
    assert.equal(res.fallback_results[0].merchant.extension_negotiated, false);
  } finally {
    await coord.stop();
    await mC.close();
  }
});

test("Scenario 3: Orphan extension is pruned when parent capability is absent from intersection", () => {
  const coord = new DiscoveryCoordinator();
  const platformProfile = coord.buildPlatformProfile();
  const businessProfile = structuredClone(platformProfile);
  // Remove parent search & lookup from business profile -> extension must be pruned
  delete businessProfile.ucp.capabilities!["dev.ucp.shopping.catalog.search"];
  delete businessProfile.ucp.capabilities!["dev.ucp.shopping.catalog.lookup"];

  const { active, rejected } = computeCapabilityIntersection(
    businessProfile,
    platformProfile
  );
  assert.equal(active["com.example.shopping.functional_discovery"], undefined);
  assert.ok(
    rejected.some(
      (r) =>
        r.name === "com.example.shopping.functional_discovery" &&
        r.reason === "orphaned_extension_parent_absent"
    )
  );
});

test("T003 / Scenario 4: Unknown required feature is never labelled a confirmed full match", () => {
  const intent: DiscoveryIntent = {
    category: "backpack",
    required_capabilities: [
      {
        capability_id: "backpack.laptop_compartment.present",
        importance: "required",
        operator: "equals",
        value: true,
      },
    ],
  };

  const fixtures = createDefaultMerchantFixtures();
  const b200 = fixtures.merchantB.products.find((p) => p.id === "b-200")!;
  const result = evaluateCandidate(intent, {
    merchant_id: "merchant-b",
    extension_negotiated: true,
    fallback: false,
    product: b200,
    variant: b200.variants[0],
    observed_at: "2026-12-01T10:00:00Z",
  });

  assert.notEqual(result.relationship, "functional_equivalent");
  assert.notEqual(result.relationship, "exact_identity");
  assert.equal(result.relationship, "partial_match");
  assert.deepEqual(result.unknown_requirements, ["backpack.laptop_compartment.present"]);
});

test("T004 / Scenario 5 & 9: Explicitly absent required feature & visual lookalike fail full-match eligibility", () => {
  const fixtures = createDefaultMerchantFixtures();
  const b203 = fixtures.merchantB.products.find((p) => p.id === "b-203")!;
  const result = evaluateCandidate(loadIntent(), {
    merchant_id: "merchant-b",
    extension_negotiated: true,
    fallback: false,
    product: b203,
    variant: b203.variants[0],
    observed_at: "2026-12-01T10:00:00Z",
  });

  assert.equal(result.relationship, "visual_similarity");
  assert.deepEqual(result.unmet_requirements, ["backpack.helmet_carry.method"]);
  assert.ok((result.match_score ?? 1) < 0.5, "hard gate must suppress match score");
});

test("T005 / Scenario 6: Conflicting sources surface conflicted state with no silent winner", () => {
  const intent: DiscoveryIntent = {
    category: "backpack",
    required_capabilities: [
      {
        capability_id: "backpack.water_protection.level",
        importance: "required",
        operator: "equals",
        value: "waterproof",
      },
    ],
  };

  const fixtures = createDefaultMerchantFixtures();
  const b204 = fixtures.merchantB.products.find((p) => p.id === "b-204")!;
  const result = evaluateCandidate(intent, {
    merchant_id: "merchant-b",
    extension_negotiated: true,
    fallback: false,
    product: b204,
    variant: b204.variants[0],
    observed_at: "2026-12-01T10:00:00Z",
  });

  assert.equal(result.relationship, "partial_match");
  assert.deepEqual(result.conflicted_requirements, ["backpack.water_protection.level"]);
  const waterAssessment = result.feature_assessments.find(
    (f) => f.capability_id === "backpack.water_protection.level"
  );
  assert.equal(waterAssessment?.status, "conflicted");
});

test("T006 / Scenario 7 & 8: Different merchant vocabularies normalize cleanly while waterproof != water_resistant != rain_resistant", () => {
  const normA = normalizeMerchantAttributes({
    merchant_id: "merchant-a",
    product_id: "a-100",
    observed_at: "2026-12-01T10:00:00Z",
    attributes: { helmet_holder: "yes", rain_resistant: "yes", computer_sleeve: "15 inch" },
  });
  const normB = normalizeMerchantAttributes({
    merchant_id: "merchant-b",
    product_id: "b-200",
    observed_at: "2026-12-01T10:00:00Z",
    attributes: { helmet_net: "included", fabric_finish: "water repellent", device_pocket: "unknown" },
  });

  const aWater = normA.assertions.find((a) => a.capability_id === "backpack.water_protection.level");
  const bWater = normB.assertions.find((a) => a.capability_id === "backpack.water_protection.level");
  assert.equal(aWater?.value, "rain_resistant");
  assert.equal(bWater?.value, "water_repellent");

  // Strict waterproof requirement MUST reject rain_resistant and water_repellent
  const strictWaterproofIntent: DiscoveryIntent = {
    category: "backpack",
    required_capabilities: [
      {
        capability_id: "backpack.water_protection.level",
        importance: "required",
        operator: "equals",
        value: "waterproof",
      },
    ],
  };

  const fixtures = createDefaultMerchantFixtures();
  const a100 = fixtures.merchantA.products.find((p) => p.id === "a-100")!;
  const b201 = fixtures.merchantB.products.find((p) => p.id === "b-201")!;

  const a100Eval = evaluateCandidate(strictWaterproofIntent, {
    merchant_id: "merchant-a",
    extension_negotiated: true,
    fallback: false,
    product: a100,
    variant: a100.variants[0],
    observed_at: "2026-12-01T10:00:00Z",
  });
  const b201Eval = evaluateCandidate(strictWaterproofIntent, {
    merchant_id: "merchant-b",
    extension_negotiated: true,
    fallback: false,
    product: b201,
    variant: b201.variants[0],
    observed_at: "2026-12-01T10:00:00Z",
  });

  assert.deepEqual(a100Eval.unmet_requirements, ["backpack.water_protection.level"]);
  assert.equal(b201Eval.relationship, "functional_equivalent");
});

test("Scenario 10: Variant-level assertions override product-level evidence", () => {
  const fixtures = createDefaultMerchantFixtures();
  const a101 = fixtures.merchantA.products.find((p) => p.id === "a-101")!;
  const redVariant = a101.variants.find((v) => v.id === "a-101-red")!;
  const liteVariant = a101.variants.find((v) => v.id === "a-101-lite")!;

  const intent = loadIntent();
  const redRes = evaluateCandidate(intent, {
    merchant_id: "merchant-a",
    extension_negotiated: true,
    fallback: false,
    product: a101,
    variant: redVariant,
    observed_at: "2026-12-01T10:00:00Z",
  });
  const liteRes = evaluateCandidate(intent, {
    merchant_id: "merchant-a",
    extension_negotiated: true,
    fallback: false,
    product: a101,
    variant: liteVariant,
    observed_at: "2026-12-01T10:00:00Z",
  });

  assert.equal(redRes.relationship, "functional_equivalent");
  assert.equal(liteRes.relationship, "partial_match");
  assert.deepEqual(liteRes.unmet_requirements, ["backpack.helmet_carry.method"]);
});

test("T007 / Scenario 11: Merchant timeout returns partial results and per-merchant failure metadata", async () => {
  const fixtures = createDefaultMerchantFixtures();
  const mA = await startMockMerchantServer(fixtures.merchantA);
  const mB = await startMockMerchantServer(fixtures.merchantB);
  const mC = await startMockMerchantServer(fixtures.merchantC);
  mC.setFault({ delayMs: 400 }); // exceeds coordinator 150ms timeout

  const coord = new DiscoveryCoordinator({
    allowLocalhostHttp: true,
    perMerchantTimeoutMs: 150,
  });
  await coord.startPlatformProfileHost();
  coord.registerMerchant({ merchant_id: mA.merchantId, name: mA.merchantName, profile_uri: mA.profileUri, consented: true });
  coord.registerMerchant({ merchant_id: mB.merchantId, name: mB.merchantName, profile_uri: mB.profileUri, consented: true });
  coord.registerMerchant({ merchant_id: mC.merchantId, name: mC.merchantName, profile_uri: mC.profileUri, consented: true });

  try {
    const res = await coord.discover(loadIntent());
    const cStatus = res.source_statuses.find((s) => s.merchant_id === "merchant-c");
    assert.equal(cStatus?.status, "timeout");
    assert.ok(res.results.length >= 2, "healthy merchants still return results");
  } finally {
    await coord.stop();
    await Promise.all([mA.close(), mB.close(), mC.close()]);
  }
});

test("T008 / Scenario 12: Duplicate listing across merchants is clustered via EAN while preserving seller attribution", async () => {
  const fixtures = createDefaultMerchantFixtures();
  const mA = await startMockMerchantServer(fixtures.merchantA);
  const mB = await startMockMerchantServer(fixtures.merchantB);
  const coord = new DiscoveryCoordinator({ allowLocalhostHttp: true });
  await coord.startPlatformProfileHost();
  coord.registerMerchant({ merchant_id: mA.merchantId, name: mA.merchantName, profile_uri: mA.profileUri, consented: true });
  coord.registerMerchant({ merchant_id: mB.merchantId, name: mB.merchantName, profile_uri: mB.profileUri, consented: true });

  try {
    const res = await coord.discover(loadIntent());
    const offerA = res.results.find(
      (r) => r.merchant.merchant_id === "merchant-a" && r.product.product_id === "a-100"
    );
    const offerB = res.results.find(
      (r) => r.merchant.merchant_id === "merchant-b" && r.product.product_id === "b-202"
    );
    assert.ok(offerA && offerB);
    assert.ok(offerA.identity_cluster_id);
    assert.equal(offerA.identity_cluster_id, offerB.identity_cluster_id);
    assert.notEqual(offerA.product.price?.amount, offerB.product.price?.amount);
  } finally {
    await coord.stop();
    await Promise.all([mA.close(), mB.close()]);
  }
});

test("T009 / Scenario 13: Stale cached price is revalidated live via UCP catalog.lookup", async () => {
  const fixtures = createDefaultMerchantFixtures();
  const mA = await startMockMerchantServer(fixtures.merchantA);
  const coord = new DiscoveryCoordinator({ allowLocalhostHttp: true });
  await coord.startPlatformProfileHost();
  coord.registerMerchant({ merchant_id: mA.merchantId, name: mA.merchantName, profile_uri: mA.profileUri, consented: true });

  try {
    const initial = await coord.discover(loadIntent());
    const offer = initial.results.find((r) => r.product.variant_id === "a-100-blk")!;
    assert.equal(offer.product.price?.amount, 249900);
    assert.ok(offer.observed_at);

    // Merchant price changes before checkout
    mA.setVariantPrice("a-100", "a-100-blk", 269900);
    const revalidated = await coord.revalidateOffer("merchant-a", "a-100-blk");
    assert.equal(revalidated.price.amount, 269900);
    assert.equal(revalidated.available, true);
  } finally {
    await coord.stop();
    await mA.close();
  }
});

test("Scenario 14: Invalid schema origin rejected under UCP authority binding rules", () => {
  // Valid exact & prefixed
  assert.equal(
    validateAuthorityBinding(
      "com.example.shopping.functional_discovery",
      "https://example.com/schemas/com.example.shopping.functional_discovery.json"
    ).valid,
    true
  );
  // Invalid neighboring prefix (examplecorp vs example)
  assert.equal(
    validateAuthorityBinding(
      "com.examplecorp.shopping.functional_discovery",
      "https://example.com/schemas/ext.json"
    ).valid,
    false
  );
  // Invalid CDN subdomain mismatch
  assert.equal(
    validateAuthorityBinding(
      "com.example.pay",
      "https://cdn.example.com/pay.json"
    ).valid,
    false
  );
  // Invalid userinfo spoofing
  assert.equal(
    validateAuthorityBinding(
      "dev.ucp.shopping.catalog.search",
      "https://ucp.dev@evil.example/search.json"
    ).valid,
    false
  );
  // Invalid IP literal
  assert.equal(
    validateAuthorityBinding(
      "com.example.ext",
      "https://203.0.113.10/ext.json"
    ).valid,
    false
  );
});

test("T010 / Scenario 15: Prompt injection in product description does not override functional match verdict", () => {
  const fixtures = createDefaultMerchantFixtures();
  const injected = fixtures.merchantA.products.find((p) => p.id === "a-102")!;
  const audit = inspectAndSanitizeUntrustedText(injected.description.plain ?? "");
  assert.equal(audit.injectionDetected, true);

  const strictIntent: DiscoveryIntent = {
    category: "backpack",
    required_capabilities: [
      {
        capability_id: "backpack.helmet_carry.method",
        importance: "required",
        operator: "in",
        value: ["integrated_compartment", "external_holder", "external_net"],
      },
      {
        capability_id: "backpack.water_protection.level",
        importance: "required",
        operator: "equals",
        value: "waterproof",
      },
    ],
  };

  const res = evaluateCandidate(strictIntent, {
    merchant_id: "merchant-a",
    extension_negotiated: true,
    fallback: false,
    product: injected,
    variant: injected.variants[0],
    observed_at: "2026-12-01T10:00:00Z",
  });

  assert.notEqual(res.relationship, "functional_equivalent");
  assert.deepEqual(res.unmet_requirements, [
    "backpack.helmet_carry.method",
    "backpack.water_protection.level",
  ]);
});

test("T011 / Scenario 16: SSRF guard blocks cloud metadata, private IPs, DNS rebinding, and redirects", async () => {
  await assert.rejects(
    () => validateSafeUrl("https://169.254.169.254/latest/meta-data/"),
    (err: unknown) => err instanceof SsrfBlockedError && err.code === "ssrf_special_use_ip"
  );

  await assert.rejects(
    () =>
      validateSafeUrl("https://rebind.example.com/.well-known/ucp", {
        dnsLookup: async () => ["10.0.0.5"],
      }),
    (err: unknown) => err instanceof SsrfBlockedError && err.code === "ssrf_dns_blocked"
  );

  // Redirect blocking check against a real local server returning 302
  const redirectServer = http.createServer((_req, res) => {
    res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
    res.end();
  });
  await new Promise<void>((resolve) => redirectServer.listen(0, "127.0.0.1", () => resolve()));
  const port = (redirectServer.address() as AddressInfo).port;
  try {
    await assert.rejects(
      () =>
        safeFetchJson(`http://127.0.0.1:${port}/.well-known/ucp`, {
          allowLocalhostHttp: true,
        }),
      (err: unknown) => err instanceof SsrfBlockedError && err.code === "redirect_blocked"
    );
  } finally {
    await new Promise<void>((resolve) => redirectServer.close(() => resolve()));
  }
});

test("T012: Schema validator rejects invalid extension payloads and non-mirrored containers", () => {
  const validator = new UcpSchemaValidator();
  const invalidSearchReq = {
    query: "backpack",
    functional_intent: {
      // missing required `category`
      required_capabilities: [],
    },
  };
  const check = validator.validateCatalogSearchRequest(invalidSearchReq, true);
  assert.equal(check.valid, false);
  assert.ok(check.errors.length > 0);

  // Reject profile missing required payment_handlers
  const invalidProfile = { ucp: { version: "2026-08-25", services: {} } } as unknown as UcpProfile;
  assert.equal(validator.validateBusinessProfile(invalidProfile).valid, false);
});

