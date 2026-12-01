# 11 — Open Questions and Research Backlog

## Resolved in Phases 0–4

- **Pinned UCP target:** `Universal-Commerce-Protocol/ucp` @ `d4f28a0` (`v2026-08-25` + draft `catalog.feed`) and `ucp-schema` @ `673ed6f`.
- **Container schema composition:** Confirmed via `ucp-schema/tests/container_test.rs` and `fulfillment.json` that extensions targeting `catalog.search` and `catalog.lookup` MUST mirror `$defs["{capability}"].$defs.{op}_{direction}` and compose with `allOf`.
- **Supported catalog transports:** REST (`POST /catalog/search`, `/catalog/lookup`, `/catalog/product`), MCP (`search_catalog`, `lookup_catalog`, `get_product`), and document-based `catalog.feed` (JSONL/Parquet).
- **Units & prices:** UCP standardizes `common/types/measure.json` & `unit.json` (UN/CEFACT Rec20 Common Codes + integer `scale`) and `common/types/price.json` (`amount` minor units + ISO 4217 `currency`).
- **Unknown/conflict handling in prototype:** Missing/generic-scope required attributes remain `unknown` and block `functional_equivalent` / full-match classification; disagreeing sources resolve to `conflicted`.

## Remaining Open Questions for Standardization (Phase 5)

### UCP architecture & transports
- Should `com.example.shopping.functional_discovery` also define bindings for `dev.ucp.shopping.catalog.feed` records so bulk feed ingestion carries standardized `capability_assertions[]` and `evidence[]`?
- What MCP tool parameter/response conventions best surface `functional_intent` and `feature_assessments` without exceeding LLM context budgets?
- Should a discovery provider ever be standardized as its own UCP service/capability, or remain a platform-side / partner coordinator calling merchant `catalog.search` + `catalog.feed`?

### Product semantics & vocabulary governance
- Which organization or Domain Working Group (DWG) should steward category vocabularies beyond backpacks (e.g., apparel, electronics, auto parts)?
- How should test-standard qualifiers (e.g., `IEC 60529 IPX6`, `EN 13594`) be normalized across regional standards?

### Federation, consent & evidence trust
- How should a merchant revoke coordinator access or specify per-field caching TTLs beyond HTTP `Cache-Control`?
- When third-party certifications or independent lab tests are attached as `evidence[]`, should UCP adopt cryptographic signed attestations (matching UCP `signals` JWK verification or W3C Verifiable Credentials) to prevent seller spoofing?
- What calibration criteria should govern `match_score` across heterogeneous implementations so shoppers can compare scores safely?

