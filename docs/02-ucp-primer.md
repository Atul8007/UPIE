# 02 — UCP Technical Primer (Verified Snapshot)

**Verification date:** 2026-12-01  
**Pinned repository snapshot:** `Universal-Commerce-Protocol/ucp` @ commit `d4f28a0` (`main`; latest published release tag `v2026-08-25`) and `Universal-Commerce-Protocol/ucp-schema` @ commit `673ed6f`.  
**Note:** Claims below labeled **FACT** were verified directly against the pinned source schemas and specification markdown.

## 1. What UCP is (**FACT**)

The Universal Commerce Protocol (UCP) is an open standard enabling platforms (AI shopping agents/apps), businesses (merchants), payment service providers, and credential providers to interoperate across commerce flows. Its architecture separates:

- **Services** (vertical API surfaces paired with transport bindings: REST OpenAPI 3.x, MCP OpenRPC, A2A Agent Card, Embedded OpenRPC)
- **Capabilities** (versioned functions declared in `ucp.capabilities{}`)
- **Extensions** (optional modules declaring `extends` over one or more parent capabilities)

Official specification: https://ucp.dev/specification/overview/  
Official repository: https://github.com/Universal-Commerce-Protocol/ucp

## 2. Core protocol mechanics (**FACT**)

### Profiles & Discovery
- Businesses publish a machine-readable profile at `/.well-known/ucp` (`ucp.json#/$defs/business_schema`). Required `ucp` fields: `version` (`YYYY-MM-DD`), `services`, `payment_handlers` (even if `{}`), plus optional `capabilities` and `supported_versions` (mapping older `YYYY-MM-DD` versions to leaf profile URIs), and optional top-level JWK Set `keys[]`.
- Platforms advertise their profile URI on every request:
  - **REST:** `UCP-Agent: profile="https://..."` using RFC 8941 Dictionary Structured Field syntax.
  - **MCP:** `params.arguments.meta["ucp-agent"].profile`.

### Namespace Governance & Authority Binding
- Capability/service names follow `{reverse-domain}.{service}.{capability}` (e.g., `dev.ucp.shopping.catalog.search`, `com.example.shopping.functional_discovery`).
- `dev.ucp.*` is reserved for UCP-sanctioned capabilities. Third-party experiments MUST use their own reverse-domain namespace (e.g., `com.example.*`).
- **Authority binding:** Every entity with a remote `schema` URL MUST serve it over `https` without `userinfo` and without `3xx` redirects, from a host whose reversed labels equal or form a label-aligned prefix of `name` (e.g., `example.com` -> `com.example`, valid for `com.example.shopping.functional_discovery`, invalid for `com.examplecorp.*` or `cdn.example.com`).

### Negotiation, Intersection & `requires`
1. **Protocol version selection:** Platform selects a mutually supported `YYYY-MM-DD` version from the Business's `version` and `supported_versions`. Every `dev.ucp.*` entry in that profile MUST match `ucp.version`; third-party extensions version independently.
2. **Capability intersection:** Keep capabilities present in both Business and Platform profiles that share at least one exact `version` string; select the highest shared date version.
3. **Orphan pruning (transitive):** Remove any extension whose `extends` parent(s) are absent from the intersection (for multi-parent arrays `extends: ["A", "B"]`, at least one parent must remain). Repeat until fixed point.
4. **Dependency checking (`requires`):** Extension schemas may declare `requires.protocol` (`min`/`max`) and `requires.capabilities` (keys must be a subset of the extension's `$defs` keys). Incompatible extensions are excluded and orphans re-pruned.
5. **Fallback:** On negotiation failure (`capabilities_incompatible` at HTTP 200 with `ucp.status: "error"`, or `version_unsupported` at HTTP 422), responses may include `continue_url` for graceful web fallback.

### Container Extension Schema Composition
- Capabilities like `dev.ucp.shopping.catalog.search` and `dev.ucp.shopping.catalog.lookup` are **container capabilities**: they have no object body at root and instead define `$defs/{op}_{direction}` (`search_request`, `search_response`, `lookup_request`, `lookup_response`, `get_product_request`, `get_product_response`).
- Per `ucp-schema/tests/container_test.rs` and `source/schemas/shopping/fulfillment.json`, an extension targeting a container capability **MUST** mirror the container under `$defs["{parent_capability}"].$defs.{op}_{direction}` and compose each operation using `allOf` against the base operation `$defs`. Direct `allOf` onto `search_response` without the nested operation `$defs` is rejected.
- Closed nested structured objects (`additionalProperties: false`) MUST explicitly declare an optional `ucp` property referencing `ucp.json#/$defs/members` (reserved protocol namespace).

## 3. Catalog Capabilities (**FACT**)

| Capability | Operations / Bindings | Purpose & Scope |
|---|---|---|
| `dev.ucp.shopping.catalog.search` | REST `POST /catalog/search`, MCP `search_catalog` | Search a **single business's** catalogue. Accepts `query`, `context`, `signals`, `attribution`, `filters` (`categories[]`, `price`, open `additionalProperties`), `pagination`, or extension-defined inputs. At least one recognized input is required. Returns `ucp` (`response_catalog_schema`), `products[]`, `pagination`, `actions`, `messages[]`, `policies[]`. |
| `dev.ucp.shopping.catalog.lookup` | REST `POST /catalog/lookup` (`lookup_catalog`) & `POST /catalog/product` (`get_product`), MCP equivalents | Batch ID/SKU/handle lookup with `inputs[]` correlation (`exact` vs `featured`) and single-product detail with interactive `selected`/`preferences` option narrowing. |
| `dev.ucp.shopping.catalog.feed` | Document-based (extends `dev.ucp.common.feed`), JSONL (`.jsonl.gz`) & Parquet | Materialized single-merchant catalog snapshots for offline indexing/embedding/ranking. Live Search/Lookup remain authoritative for serving-time price, availability, and buyer context. |

### Key Shared Primitives in Catalog (**FACT**)
- **Product (`types/product.json`):** `id`, `handle`, `title`, `description`, `url`, `categories[]` (`value`, `taxonomy`), `price_range`, `list_price_range`, `media[]`, `options[]`, `variants[]` (minItems 1), `rating`, `tags[]`, `metadata` (open object).
- **Variant (`types/variant.json`):** `id` (used as checkout `item.id`), `sku`, `barcodes[]` (`type`: `UPC`/`EAN`/`ISBN`/`GTIN`/`JAN`, `value`), `price` (`amount` in ISO 4217 minor units, `currency`), `quantity_unit` (UN/CEFACT Rec20 `unit` + `scale` + `display_text` + `increment`), `unit_price`, `availability` (`available` boolean + `status`: `in_stock`, `backorder`, `preorder`, `out_of_stock`, `discontinued`), `options[]`, `seller`, `metadata`.
- **Measure / Unit (`common/types/measure.json`, `unit.json`):** Standardized integer `value` × `10^-scale` with UN/CEFACT Rec20 `unit` code (`LTR`, `CMT`, `MMT`, `INH`, `GRM`, `KGM`, `C62`) and `display_text`.
- **Transactional caveat:** Catalog responses reflect current Business terms for the request, **not** binding purchase commitments; checkout remains authoritative.

## 4. Security and Fetch-Safety (**FACT**)
- All UCP endpoints and profiles MUST use HTTPS (with local-dev loopback exceptions explicitly noted in `overview/index.md` line 1532).
- Profile/schema fetching MUST NOT follow `3xx` redirects, MUST bound response size (>= 128 KiB floor recommended for profiles), MUST enforce connect/response timeouts, and MUST reject resolved RFC 6890 special-use IPs (loopback, link-local `169.254.169.254`, private ranges) to prevent SSRF and DNS rebinding.
- `product` descriptions, `metadata`, and remote URLs are untrusted business-supplied content.

## 5. What UCP does not provide out of the box (**FACT**)
1. A universal cross-merchant product directory or automatic fan-out from one `catalog.search` call.
2. A standardized, category-scoped product capability assertion model or semantic state distinction (`asserted`, `explicitly_absent`, `unknown`, `not_applicable`, `conflicted`).
3. Standardized requirement-relative functional discovery intent (`required` vs `preferred` vs `excluded` capabilities, reference product, brand policy).
4. Evidence/provenance objects distinguishing manufacturer manuals, certifications, independent tests, seller claims, and AI extractions.
5. Requirement-relative match classification (`exact_identity`, `same_model_variant`, `functional_equivalent`, `functional_substitute`, `partial_match`, `visual_similarity`) with explainable per-feature outcomes.
