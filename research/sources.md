# Research Sources

**Verification date:** 2026-12-01  
**Pinned official UCP repository snapshot:** `https://github.com/Universal-Commerce-Protocol/ucp` @ commit `d4f28a0` (`main`, latest published release tag `v2026-08-25`, draft work toward next snapshot)  
**Pinned official schema validator snapshot:** `https://github.com/Universal-Commerce-Protocol/ucp-schema` @ commit `673ed6f` (`main`)

## Primary UCP sources inspected

1. **UCP Official Specification Overview**  
   - URL: https://ucp.dev/specification/overview/  
   - Source file: `docs/specification/overview/index.md` (`d4f28a0`)  
   - Verified topics: Namespace governance, authority binding derivation algorithm, container & single-object extension `$defs` / `allOf` rules, `requires` version constraints, reserved `ucp` member & `map_order`, `/.well-known/ucp` business/platform profiles, `UCP-Agent` (RFC 8941) & MCP `meta["ucp-agent"]`, capability intersection & transitive orphan-extension pruning, negotiation/signature/protocol error codes, `continue_url`, RFC 6890 SSRF fetch-safety, date versioning (`YYYY-MM-DD`).  
   - Status: **Normative**

2. **UCP Catalog Specification (Overview, Search, Lookup, Feed, REST, MCP)**  
   - URLs:  
     - https://ucp.dev/specification/shopping/catalog/ (`docs/specification/shopping/catalog/index.md`)  
     - https://ucp.dev/specification/shopping/catalog/search/ (`docs/specification/shopping/catalog/search.md`)  
     - https://ucp.dev/specification/shopping/catalog/lookup/ (`docs/specification/shopping/catalog/lookup.md`)  
     - https://ucp.dev/specification/shopping/catalog/feed/ (`docs/specification/shopping/catalog/feed.md`)  
     - https://ucp.dev/specification/shopping/catalog/rest/ (`docs/specification/shopping/catalog/rest.md`)  
     - https://ucp.dev/specification/shopping/catalog/mcp/ (`docs/specification/shopping/catalog/mcp.md`)  
   - Verified topics: `dev.ucp.shopping.catalog.search` (`POST /catalog/search`, `search_catalog`), `dev.ucp.shopping.catalog.lookup` (`POST /catalog/lookup` / `lookup_catalog`, `POST /catalog/product` / `get_product`), `dev.ucp.shopping.catalog.feed` (extends `dev.ucp.common.feed` for JSONL/Parquet bulk catalog feeds), `Product`, `Variant`, `barcodes[]`, `categories[]`, `quantity_unit`, `unit_price`, `actions`, `messages`, `policies`, scopes (`dev.ucp.shopping.catalog.search:read`, `dev.ucp.shopping.catalog.lookup:read`).  
   - Status: **Normative**

3. **UCP JSON Schemas** (`source/schemas/`, `d4f28a0`)  
   - `source/schemas/ucp.json` (`$defs`: `version`, `version_constraint`, `requires`, `members`, `entity`, `base`, `platform_schema`, `business_schema`, `response_catalog_schema`, `response_feed_schema`)  
   - `source/schemas/capability.json` (`extends`, `platform_schema`, `business_schema`, `response_schema`)  
   - `source/schemas/shopping/catalog_search.json` (`$defs.search_request`, `$defs.search_response`)  
   - `source/schemas/shopping/catalog_lookup.json` (`$defs.lookup_request`, `$defs.lookup_response`, `$defs.get_product_request`, `$defs.get_product_response`)  
   - `source/schemas/shopping/catalog_feed.json` (`$defs.record`, `$defs.manifest`, `$defs["dev.ucp.common.feed"]`)  
   - `source/schemas/shopping/fulfillment.json` (reference container-capability extension targeting `dev.ucp.shopping.catalog.search` and `dev.ucp.shopping.catalog.lookup`)  
   - `source/schemas/shopping/types/product.json`, `variant.json`, `category.json`, `search_filters.json`, `availability.json`  
   - `source/schemas/common/types/measure.json`, `unit.json`, `price.json`, `price_range.json`, `context.json`, `constraint_expression.json`  
   - Status: **Normative**

4. **UCP Schema Authoring & Contribution Governance**  
   - `docs/documentation/schema-authoring.md` (`d4f28a0`)  
   - `docs/documentation/contributing.md` (`d4f28a0`)  
   - `docs/versioning.md` (`d4f28a0`)  
   - `docs/documentation/announcements.md` (`d4f28a0`) — confirms releases `v2026-01-11`, `v2026-01-23`, `v2026-04-08`, `v2026-08-25`, plus draft additions through November/December 2026.  
   - Status: **Normative / Governance**

5. **UCP Schema Validator (`ucp-schema`)**  
   - Repository: https://github.com/Universal-Commerce-Protocol/ucp-schema (`673ed6f`)  
   - Inspected: `tests/container_test.rs`, `src/compose.rs`, `src/namespace.rs`, `src/validator.rs`.  
   - Verified behavior: Container capabilities (`catalog_search.json`, `catalog_lookup.json`) have no object body at root and MUST be extended by mirroring `$defs[{capability}].$defs.{op}_{direction}`. Non-mirrored extensions are rejected.  
   - Status: **Reference implementation**

## Adjacent standards evaluated

- **UN/CEFACT Recommendation No. 20 (via UCP `common/types/unit.json`):** UCP already standardizes units using UN/CEFACT Rec20 Common Codes (e.g., `LTR`, `CMT`, `MMT`, `INH`, `KGM`, `GRM`, `C62`) paired with integer `value`, `scale` (`0..15`), and `display_text`. Adopting UCP's native `Measure`/`Unit` contract avoids impedance mismatch with UCUM.
- **GS1 (`UPC`, `EAN`, `GTIN`, `JAN`):** Supported natively on UCP `variant.barcodes[]` (`type` + `value`). Useful for exact identity / duplicate listing correlation, insufficient alone for functional equivalence.
- **Google Product Taxonomy / Shopify Taxonomy:** Supported natively via UCP `product.categories[]` (`value`, `taxonomy`). Useful for coarse category scoping, insufficient for fine-grained capability semantics.
- **Schema.org `Product`:** Web structured data vocabulary; lacks standardized requirement-relative discovery intent, semantic `unknown` vs `explicitly_absent` vs `conflicted` states, and evidence verification provenance.
- **W3C Verifiable Credentials 2.0:** Useful reference model if cryptographic third-party test attestations are added later (cf. UCP `signals` signed attestations), not required for initial draft extension.
