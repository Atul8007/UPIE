# Research Log

## 2026-12-01 — Phase 0: Live UCP Specification & Schema Inspection

**Target pinned:** `Universal-Commerce-Protocol/ucp` @ `d4f28a0` (latest published release `v2026-08-25`) and `Universal-Commerce-Protocol/ucp-schema` @ `673ed6f`.

### Verified FACTS from official source inspection

1. **Catalog capabilities (`source/schemas/shopping/`):**
   - `dev.ucp.shopping.catalog.search` (`catalog_search.json`) is a **container capability** with `$defs.search_request` and `$defs.search_response`.
   - `dev.ucp.shopping.catalog.lookup` (`catalog_lookup.json`) is a **container capability** with `$defs.lookup_request`, `$defs.lookup_response`, `$defs.get_product_request`, and `$defs.get_product_response`.
   - `dev.ucp.shopping.catalog.feed` (`catalog_feed.json`, added in `d4f28a0` #866) extends `dev.ucp.common.feed` for materialized JSONL/Parquet product feeds so platforms can index, embed, and rank offline while still calling live Search/Lookup for serving-time price and availability.
   - All three are **single-merchant scoped**. None provides cross-merchant directory discovery or cross-merchant functional equivalence semantics.
   - No existing extension in `source/schemas/shopping/` or `source/schemas/common/` covers product capability assertions, requirement-relative matching, or evidence provenance.

2. **Container extension composition rules (`ucp-schema/tests/container_test.rs` & `fulfillment.json`):**
   - Because `catalog.search` and `catalog.lookup` are container capabilities (no root object body; operations live under `$defs/{op}_{direction}`), an extension targeting them **MUST** mirror the container structure under `$defs["dev.ucp.shopping.catalog.search"].$defs.{search_request, search_response}` and/or `$defs["dev.ucp.shopping.catalog.lookup"].$defs.{lookup_request, lookup_response, get_product_request, get_product_response}`.
   - Direct `allOf` onto `search_response` without the nested `$defs` operation map is **rejected** by `ucp-schema`.
   - Each operation schema composes with the base via `allOf`, and enriches `products.items` (or `product`) via `allOf` onto `types/product.json`, `catalog_lookup.json#/$defs/detail_product`, and `types/variant.json` / `catalog_lookup.json#/$defs/lookup_variant`.

3. **Native UCP primitives to reuse (do not duplicate):**
   - **Prices:** `common/types/price.json` uses `{ amount: integer (minor units), currency: string (ISO 4217) }`, not `amount_minor`.
   - **Quantities & Units:** `common/types/measure.json` and `unit.json` use `{ value: integer, unit: string (UN/CEFACT Rec20), scale: integer 0..15, display_text: string }`.
   - **Barcodes & Categories:** `variant.barcodes[]` (`UPC`, `EAN`, `ISBN`, `GTIN`, `JAN`) and `product.categories[]` (`google_product_category`, `shopify`, `merchant`).
   - **Reserved `ucp` member:** `ucp` is reserved at every structured UCP object scope (never define a domain field named `ucp`; closed nested structured objects with `additionalProperties: false` must declare optional `ucp` referencing `ucp.json#/$defs/members`).
   - **Messages & Actions:** `search_response` and `lookup_response` already provide `messages[]` (with RFC 9535 `path` targeting `$.products[N]`) and `actions` and `policies[]`.

4. **Namespace, Authority Binding, and Security (`docs/specification/overview/index.md`):**
   - Third-party extensions MUST use an owned reverse-domain namespace (`com.example.*`, never `dev.ucp.*`) and declare their own `YYYY-MM-DD` `version` plus optional `requires.protocol` / `requires.capabilities` constraints.
   - `schema` URLs must use `https` without `userinfo`, must not redirect (`3xx`), and the reversed hostname labels must equal or be a label-aligned prefix of the entity `name`.
   - Fetching profiles/schemas/remote URLs MUST enforce RFC 6890 IP filtering (blocking loopback, link-local `169.254.169.254`, private networks — except loopback in explicitly scoped local dev) and validate resolved IPs against DNS rebinding.

5. **Governance (`docs/documentation/contributing.md`):**
   - UCP explicitly recommends hosting emerging capabilities under a vendor namespace (`com.{vendor}.*`) first and submitting an Enhancement Proposal (EP) to `dev.ucp.*` only after multi-party ecosystem validation.

### Decisions & Implications for Phase 1–4

- Our draft extension MUST follow the exact container extension pattern demonstrated in `source/schemas/shopping/fulfillment.json`.
- Our draft capability/intent/result schemas MUST align field names with UCP's `price` (`amount`, `currency`), `Measure`/`Unit` (UN/CEFACT Rec20), and `barcodes[]`, while preserving `additionalProperties` / `ucp` safety.
- Even with the new `dev.ucp.shopping.catalog.feed`, offline feeds only help platforms that pre-ingest bulk catalogues from partnered merchants; they do not standardize capability assertions, `unknown` vs `explicitly_absent` vs `conflicted` semantics, or live requirement-relative matching across merchants that only expose search/lookup. A hybrid design (vendor catalog extension + explicit permissioned coordinator + feed-optional ingestion) is therefore well-justified.
