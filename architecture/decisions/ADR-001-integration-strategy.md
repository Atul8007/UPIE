# ADR-001 — Integration Strategy for UPIE (Universal Product Intelligence Engine)

- **Status:** Accepted for Research & Prototype (Non-Normative Vendor Extension)
- **Date:** 2026-12-01
- **Pinned UCP Baseline:** `Universal-Commerce-Protocol/ucp` @ `d4f28a0` (`v2026-08-25` + draft `catalog.feed`) and `ucp-schema` @ `673ed6f`
- **Decision owner:** UPIE Research & Engineering Team

## Context

Shoppers seeking functionally equivalent alternatives across brands and sellers (e.g., a Ducati-style motorcycle backpack with helmet carry and water protection) face two distinct problems in current UCP (`d4f28a0`):

1. **Semantic gap:** `dev.ucp.shopping.catalog.search` and `catalog.lookup` standardize free-text `query`, coarse `filters` (`categories[]`, `price`), `Product`/`Variant` pricing and availability, `barcodes[]`, and open `metadata`, but provide no standardized schema for typed product capabilities, semantic states (`asserted`, `explicitly_absent`, `unknown`, `not_applicable`, `conflicted`), evidence/provenance, or requirement-relative match results.
2. **Scope gap:** `catalog.search`, `catalog.lookup`, and the newly merged `catalog.feed` (`d4f28a0`) are strictly **single-business** operations. A single catalog search does not federate across independent merchants.

Under UCP's governance (`docs/documentation/contributing.md`), new capabilities should first be prototyped under a vendor reverse-domain namespace extending existing capabilities where possible, rather than prematurely proposing a new top-level `dev.ucp.*` service.

## Options Considered

1. **Option A:** Vendor extension to `catalog.search` / `catalog.lookup` only (no cross-merchant coordination).
2. **Option B:** New top-level cross-merchant discovery service/capability only.
3. **Option C:** Agent-side distributed fan-out using standard UCP only.
4. **Option D (Selected):** **Staged Hybrid** — a vendor container extension (`io.github.atul8007.shopping.functional_discovery`) extending `dev.ucp.shopping.catalog.search` and `dev.ucp.shopping.catalog.lookup`, paired with a permissioned cross-merchant Discovery Coordinator supporting standard-search fallback and optional `catalog.feed` ingestion.
5. **Option E:** External vocabulary mapping over unmodified UCP `metadata` only.

## Decision

Adopt **Option D (Staged Hybrid)**:

1. **Protocol Surface — Multi-Parent Container Extension (`io.github.atul8007.shopping.functional_discovery`):**
   - Extends `["dev.ucp.shopping.catalog.search", "dev.ucp.shopping.catalog.lookup"]` using UCP's mandatory container-mirroring pattern (`$defs["dev.ucp.shopping.catalog.search"].$defs.{search_request, search_response}` and `$defs["dev.ucp.shopping.catalog.lookup"].$defs.{lookup_request, lookup_response, get_product_request, get_product_response}`).
   - **Request (`search_request`):** Adds optional `functional_intent` (category, optional reference product, `required_capabilities[]`, `preferred_capabilities[]`, `excluded_constraints[]`, `brand_policy`). Standard `query`/`filters`/`pagination` remain valid.
   - **Response (`search_response`, `lookup_response`, `get_product_response`):** Enriches `products[]` (`types/product.json`) and `variants[]` (`types/variant.json`) via `allOf` with optional `capability_assertions[]`, `evidence[]`, and `functional_assessment` (relationship classification, per-feature status, unmet/unknown lists).
   - Reuses UCP `common/types/price.json`, `common/types/measure.json` (UN/CEFACT Rec20 units), `variant.barcodes[]`, `messages[]`, and `ucp` metadata envelope without creating shadow copies.

2. **Federation Surface — Explicit Permissioned Discovery Coordinator:**
   - Keeps cross-merchant coordination separate from merchant-local catalog search.
   - Queries only explicitly registered, consented merchants via `/.well-known/ucp`, validates namespace authority binding and `requires` constraints, computes UCP capability intersection and orphan pruning, and dispatches:
     - **Negotiated extension path:** sends `functional_intent` to merchants advertising `io.github.atul8007.shopping.functional_discovery`.
     - **Graceful fallback path:** sends standard `query` + `filters` to base UCP merchants without the extension, normalizes any available `metadata`/attributes conservatively (missing remains `unknown`), and marks results `fallback: true` with `relationship: "unclassified"` so they are never mislabeled as verified functional matches.
   - Handles per-merchant timeouts and errors via partial success reporting (`source_statuses[]`) and explicitly discloses coverage scope.
   - Preserves merchant attribution (`merchant_id`, `product_id`, `variant_id`, `product_uri`) and requires live `POST /catalog/lookup` or `POST /catalog/product` / Checkout revalidation before purchase.

## Rationale

- **Verified schema compatibility:** Inspection of `ucp-schema/tests/container_test.rs` and `source/schemas/shopping/fulfillment.json` proves UCP container composition cleanly supports request + product/variant response extensions without changing UCP transports (REST/MCP).
- **Minimal protocol footprint:** Avoids inventing a new `dev.ucp.*` root capability before ecosystem validation while keeping merchant-local behavior cleanly decoupled from federation.
- **Incremental adoption:** Merchants can adopt at three tiers: (1) unmodified UCP `catalog.search` (fallback), (2) UCP + `io.github.atul8007.shopping.functional_discovery` assertions, or (3) `catalog.feed` + live `catalog.lookup` revalidation.

## Consequences

- Extension schemas MUST strictly follow UCP container `$defs` mirroring and declare `requires.protocol` / `requires.capabilities` against a pinned UCP date version (`2026-08-25` compatibility baseline).
- Coordinator must maintain an explicit merchant registry with consent/rate-limit policies and enforce RFC 6890 SSRF protections on all profile, schema, and evidence URLs.
- Third-party namespace `io.github.atul8007.*` MUST NOT be represented as an official `dev.ucp.*` standard, and MUST migrate to an exclusively controlled registrable domain before production (`docs/13-extension-governance.md`). Graduating to `dev.ucp.*` requires an Enhancement Proposal (EP) and Domain Tech Council approval per `docs/documentation/contributing.md`.

## Revisit Triggers

- UCP maintainers introduce an official product-attribute or cross-merchant discovery capability.
- `ucp-schema` changes container extension resolution semantics.
- Empirical conformance testing reveals that `lookup` / `get_product` response enrichment causes unacceptable payload bloat (in which case assertions can move to a supplemental `catalog.feed` or separate capability).
