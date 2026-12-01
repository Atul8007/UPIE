# 07 — Protocol Design — UPIE (Universal Product Intelligence Engine)

## Status

This document specifies the **non-normative** experimental vendor extension `io.github.atul8007.shopping.functional_discovery` (`2026-12-01`) composed over the pinned UCP baseline (`Universal-Commerce-Protocol/ucp` @ `d4f28a0`, `v2026-08-25`+). It is not an official `dev.ucp.*` specification. For the separate cross-merchant orchestration contract, see [`docs/15-federation-contract.md`](15-federation-contract.md).

## Container Extension Composition (`schemas/io.github.atul8007.shopping.functional_discovery.json`)

Because `dev.ucp.shopping.catalog.search` and `dev.ucp.shopping.catalog.lookup` are UCP **container capabilities** (`ucp-schema/tests/container_test.rs`), `io.github.atul8007.shopping.functional_discovery` declares:

- `extends: ["dev.ucp.shopping.catalog.search", "dev.ucp.shopping.catalog.lookup"]`
- `requires.protocol: { "min": "2026-08-25" }`
- `requires.capabilities`: `{ "dev.ucp.shopping.catalog.search": { "min": "2026-08-25" }, "dev.ucp.shopping.catalog.lookup": { "min": "2026-08-25" } }`
- Mirrored operation `$defs`:
  - `$defs["dev.ucp.shopping.catalog.search"].$defs.search_request` (`allOf` base `catalog_search.json#/$defs/search_request` + optional `functional_intent`)
  - `$defs["dev.ucp.shopping.catalog.search"].$defs.search_response` (`allOf` base `catalog_search.json#/$defs/search_response` + enriched `products[]` & `variants[]`)
  - `$defs["dev.ucp.shopping.catalog.lookup"].$defs.{lookup_request, lookup_response, get_product_request, get_product_response}`

Product and variant enrichment adds optional response-only (`ucp_request: "omit"`) fields:
- `capability_assertions[]` (`draft-product-capability.schema.json`)
- `evidence[]` (`draft-evidence.schema.json`)
- `functional_assessment` (relationship, per-feature assessments, unmet/unknown/conflicted lists, calibrated score)
- `capability_vocabulary_version` (`YYYY-MM-DD`)

## Profile Discovery, Authority Binding & Negotiation

1. Platform fetches Business `/.well-known/ucp` with RFC 6890 SSRF protections and redirect blocking (`3xx` rejected).
2. Platform validates `schema` origin against `name` using UCP's Authority Binding derivation algorithm (`atul8007.github.io` -> `io.github.atul8007`; see [`docs/13-extension-governance.md`](13-extension-governance.md) for dedicated domain migration).
3. Platform selects mutually supported `ucp.version`, computes capability intersection, enforces `requires` version bounds, and transitively prunes orphaned extensions.
4. On REST requests (`POST /catalog/search`, `POST /catalog/lookup`, `POST /catalog/product`), Platform sends `UCP-Agent: profile="..."`.

## Cross-Merchant Coordination & Fallback

- **Negotiated path:** Coordinator sends `functional_intent` inside `POST /catalog/search`, validates against composed schemas, normalizes attributes/units, and runs deterministic hard-gated matching.
- **Fallback path:** When `io.github.atul8007.shopping.functional_discovery` is absent from the capability intersection, Coordinator MUST NOT send `functional_intent`; it falls back to standard `POST /catalog/search` (`query` + `filters`) and marks returned offers `fallback: true`, `relationship: "unclassified"`.
- **Revalidation:** Live `POST /catalog/lookup` / `POST /catalog/product` revalidates current price and availability before checkout.

## Algorithm Neutrality

The wire schema standardizes the meaning of intents, semantic states (`asserted`, `explicitly_absent`, `unknown`, `conflicted`), evidence records, and relationship classifications without mandating a specific retrieval/ranking implementation—subject to passing semantic conformance invariants.
