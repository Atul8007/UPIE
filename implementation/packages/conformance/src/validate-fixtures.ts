import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { UcpSchemaValidator } from "@upie/ucp-client";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLES_DIR = path.resolve(__dirname, "../../../../examples");

function readJson(filename: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(EXAMPLES_DIR, filename), "utf8"));
}

const validator = new UcpSchemaValidator();

const checks: Array<{ name: string; run: () => { valid: boolean; errors: string[] } }> = [
  {
    name: "examples/discovery-request.json vs draft-discovery-intent.schema.json",
    run: () =>
      validator.validateByRef(
        "https://example.com/schemas/draft-discovery-intent.schema.json",
        readJson("discovery-request.json")
      ),
  },
  {
    name: "examples/discovery-response.json vs draft-discovery-result.schema.json",
    run: () =>
      validator.validateByRef(
        "https://example.com/schemas/draft-discovery-result.schema.json",
        readJson("discovery-response.json")
      ),
  },
  {
    name: "examples/fallback-response.json vs draft-discovery-result.schema.json",
    run: () =>
      validator.validateByRef(
        "https://example.com/schemas/draft-discovery-result.schema.json",
        readJson("fallback-response.json")
      ),
  },
  {
    name: "examples/ucp-profile-merchant-a.json vs UCP profile.json#/$defs/business_schema",
    run: () => validator.validateBusinessProfile(readJson("ucp-profile-merchant-a.json")),
  },
  {
    name: "examples/ucp-profile-platform.json vs UCP profile.json#/$defs/platform_schema",
    run: () => validator.validatePlatformProfile(readJson("ucp-profile-platform.json")),
  },
  {
    name: "examples/ucp-catalog-search-request.json vs composed UCP search_request",
    run: () =>
      validator.validateCatalogSearchRequest(
        readJson("ucp-catalog-search-request.json"),
        true
      ),
  },
  {
    name: "examples/ucp-catalog-search-response.json vs composed UCP search_response",
    run: () =>
      validator.validateCatalogSearchResponse(
        readJson("ucp-catalog-search-response.json"),
        true
      ),
  },
];

// Also validate individual capability assertions and evidence objects in merchant-a-product.json and merchant-b-product.json
for (const file of ["merchant-a-product.json", "merchant-b-product.json"]) {
  const doc = readJson(file) as {
    normalized_capabilities: unknown[];
    evidence: unknown[];
  };
  doc.normalized_capabilities.forEach((cap, idx) => {
    checks.push({
      name: `examples/${file} normalized_capabilities[${idx}] vs draft-product-capability.schema.json`,
      run: () =>
        validator.validateByRef(
          "https://example.com/schemas/draft-product-capability.schema.json",
          cap
        ),
    });
  });
  doc.evidence.forEach((ev, idx) => {
    checks.push({
      name: `examples/${file} evidence[${idx}] vs draft-evidence.schema.json`,
      run: () =>
        validator.validateByRef(
          "https://example.com/schemas/draft-evidence.schema.json",
          ev
        ),
    });
  });
}

let failures = 0;
for (const check of checks) {
  const res = check.run();
  if (res.valid) {
    console.log(`PASS: ${check.name}`);
  } else {
    failures++;
    console.error(`FAIL: ${check.name}\n  ${res.errors.join("\n  ")}`);
  }
}

if (failures > 0) {
  process.exit(1);
}
console.log(`\nAll ${checks.length} schema & fixture validation checks passed.`);

