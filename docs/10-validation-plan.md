# 10 — Validation and Conformance Results

## Executed Verification Suite (`implementation/packages/conformance`)

All validation, conformance, and evaluation checks were executed against the TypeScript prototype and three independent mock UCP HTTP servers (`merchant-a`, `merchant-b`, `merchant-c`) on `2026-12-01` (Node.js `v26.4.0`).

### 1. Schema & Fixture Validation (`npm run validate:schemas`)
- **18/18 checks passed** (Ajv Draft 2020-12):
  - `examples/discovery-request.json` vs `draft-discovery-intent.schema.json`
  - `examples/discovery-response.json` vs `draft-discovery-result.schema.json`
  - `examples/ucp-profile-merchant-a.json` vs official `ucp-schemas/profile.json#/$defs/business_schema`
  - `examples/ucp-profile-platform.json` vs official `ucp-schemas/profile.json#/$defs/platform_schema`
  - `examples/ucp-catalog-search-request.json` vs composed `com.example.shopping.functional_discovery.json#/$defs/dev.ucp.shopping.catalog.search/$defs/search_request`
  - `examples/ucp-catalog-search-response.json` vs composed `com.example.shopping.functional_discovery.json#/$defs/dev.ucp.shopping.catalog.search/$defs/search_response`
  - All `normalized_capabilities[]` and `evidence[]` fixtures in `merchant-a-product.json` and `merchant-b-product.json`

### 2. Automated Conformance & Security Tests (`npm test`)
- **15/15 tests passed** covering `tests/test-matrix.csv` (`T001`–`T012`) and `tests/conformance-scenarios.md` (Scenarios 1–16):
  - `T001` / Scenario 1: Extension negotiated + composed schema validation
  - `T002` / Scenario 2: Unsupported extension fallback (`merchant-c` -> `fallback: true`, `relationship: "unclassified"`)
  - Scenario 3: Orphan extension pruned when parent capability absent
  - `T003` / Scenario 4: Unknown required feature never labelled confirmed full match (`b-200`)
  - `T004` / Scenario 5 & 9: Explicitly absent required feature & visual lookalike (`b-203`) rejected from full match
  - `T005` / Scenario 6: Conflicting seller vs manufacturer evidence (`b-204`) surfaced as `conflicted`
  - `T006` / Scenario 7 & 8: Cross-merchant vocabulary normalization while preserving `waterproof` vs `water_resistant` vs `rain_resistant` vs `water_repellent`
  - Scenario 10: Variant-level override (`a-101-lite` vs `a-101-red`)
  - `T007` / Scenario 11: Per-merchant timeout isolation returns partial results + `timeout` status
  - `T008` / Scenario 12: Duplicate listing EAN `8901234560100` clustered across Merchant A and B with attribution preserved
  - `T009` / Scenario 13: Live `POST /catalog/lookup` revalidates changed price before checkout
  - Scenario 14: UCP Authority Binding rejects neighboring prefix, CDN mismatch, userinfo spoofing, and IP literals
  - `T010` / Scenario 15: Prompt injection in product description ignored (`a-102`)
  - `T011` / Scenario 16: SSRF guard blocks `169.254.169.254`, DNS rebinding to `10.0.0.5`, and `302` redirects
  - `T012`: Invalid extension payloads & profiles rejected by schema validator

### 3. Labelled Evaluation Metrics (`npm run eval`)
Evaluated across 9 labelled variant fixtures (plus Merchant C fallback verification) over 20 repeated coordinator runs:
- **Mandatory-feature precision:** `1.0`
- **Mandatory-feature recall:** `1.0`
- **False-positive functional equivalence rate:** `0.0`
- **Unknown preservation (`b-200` laptop compartment):** `true`
- **Fallback disclosure (`merchant-c`):** `true`
- **End-to-end local HTTP coordinator latency:** `p50 = 6.83 ms`, `p95 = 9.08 ms`
