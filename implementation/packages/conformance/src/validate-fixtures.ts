import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { UcpSchemaValidator } from "@upie/ucp-client";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLES_DIR = path.resolve(__dirname, "../../../../examples");
const REPORT_PATH = path.resolve(
  __dirname,
  "../../../../tests/evaluation/benchmark-report/latest-validation.json"
);

function readJson(filename: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(EXAMPLES_DIR, filename), "utf8"));
}

const validator = new UcpSchemaValidator();

// 1. Static UCP linter checks on schemas/
const lintIssues = validator.lintRepositorySchemas();
for (const issue of lintIssues) {
  console.error(
    `${issue.severity.toUpperCase()} [${issue.code}] ${issue.file}#${issue.path}: ${issue.message}`
  );
}

// 2. Schema & fixture validation checks
const checks: Array<{ name: string; run: () => { valid: boolean; errors: string[] } }> = [
  {
    name: "examples/discovery-request.json vs draft-discovery-intent.schema.json",
    run: () =>
      validator.validateByRef(
        "https://atul8007.github.io/UPIE/schemas/draft-discovery-intent.schema.json",
        readJson("discovery-request.json")
      ),
  },
  {
    name: "examples/discovery-response.json vs draft-discovery-result.schema.json",
    run: () =>
      validator.validateByRef(
        "https://atul8007.github.io/UPIE/schemas/draft-discovery-result.schema.json",
        readJson("discovery-response.json")
      ),
  },
  {
    name: "examples/fallback-response.json vs draft-discovery-result.schema.json",
    run: () =>
      validator.validateByRef(
        "https://atul8007.github.io/UPIE/schemas/draft-discovery-result.schema.json",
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
          "https://atul8007.github.io/UPIE/schemas/draft-product-capability.schema.json",
          cap
        ),
    });
  });
  doc.evidence.forEach((ev, idx) => {
    checks.push({
      name: `examples/${file} evidence[${idx}] vs draft-evidence.schema.json`,
      run: () =>
        validator.validateByRef(
          "https://atul8007.github.io/UPIE/schemas/draft-evidence.schema.json",
          ev
        ),
    });
  });
}

const refDoc = readJson("backpack-reference.json") as { capabilities: unknown[] };
refDoc.capabilities.forEach((cap, idx) => {
  checks.push({
    name: `examples/backpack-reference.json capabilities[${idx}] vs draft-product-capability.schema.json`,
    run: () =>
      validator.validateByRef(
        "https://atul8007.github.io/UPIE/schemas/draft-product-capability.schema.json",
        cap
      ),
  });
});

let passed = 0;
let failed = 0;
const results: Array<{ name: string; valid: boolean; errors: string[] }> = [];

for (const check of checks) {
  const res = check.run();
  results.push({ name: check.name, valid: res.valid, errors: res.errors });
  if (res.valid) {
    passed++;
    console.log(`PASS: ${check.name}`);
  } else {
    failed++;
    console.error(`FAIL: ${check.name}\n  ${res.errors.join("\n  ")}`);
  }
}

fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
fs.writeFileSync(
  REPORT_PATH,
  JSON.stringify(
    {
      generated_at: new Date().toISOString(),
      schema_lint_issues: lintIssues,
      total_fixture_checks: checks.length,
      passed,
      failed,
      checks: results,
    },
    null,
    2
  ) + "\n"
);

if (lintIssues.length > 0 || failed > 0) {
  process.exit(1);
}
console.log(
  `\nAll ${checks.length} schema/fixture checks and static UCP lint passed. Report written to ${path.relative(process.cwd(), REPORT_PATH)}`
);
