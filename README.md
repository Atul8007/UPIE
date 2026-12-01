# UPIE — UCP Functional Product Discovery

**Status:** Research & Working Prototype (Non-Normative Vendor Extension)  
**Pinned UCP Baseline:** `Universal-Commerce-Protocol/ucp` @ `d4f28a0` (`v2026-08-25`+) & `ucp-schema` @ `673ed6f` (verified `2026-12-01`)  
**Primary Use Case:** Discover functionally suitable alternatives to a reference product (e.g., a Ducati-style motorcycle backpack) across participating UCP merchants using requirement-relative capabilities, explicit uncertainty/conflict handling, and evidence provenance.

> **Disclaimer:** This repository defines a **non-normative** experimental vendor extension (`com.example.shopping.functional_discovery`) and research prototype. It is not an official `dev.ucp.*` specification and is not endorsed by UCP maintainers.

## Quickstart: Run Validation, Conformance Tests, Evaluation & Demo

Requires Node.js >= 22 (verified on Node.js `v26.4.0`).

```bash
cd implementation
npm install
npm run typecheck         # TypeScript strict check across all 6 workspace packages
npm run validate:schemas  # Ajv Draft 2020-12 validation of all schemas, UCP profiles & composed container payloads (19 checks)
npm test                  # 15 conformance & security tests (T001-T012, Scenarios 1-16) across 3 mock HTTP UCP servers
npm run eval              # Labelled evaluation metrics (precision, recall, false-positive rate, p50/p95 latency)
npm run demo              # End-to-end 3-merchant discovery + fallback + live catalog.lookup revalidation demo
```

## Architecture Summary (ADR-001: Staged Hybrid)

1. **Vendor Container Extension (`schemas/com.example.shopping.functional_discovery.json`):**  
   Extends `dev.ucp.shopping.catalog.search` and `dev.ucp.shopping.catalog.lookup` using UCP's mandatory container-mirroring pattern (`$defs["dev.ucp.shopping.catalog.search"].$defs.{search_request, search_response}` and `$defs["dev.ucp.shopping.catalog.lookup"].$defs.*`). Reuses UCP `price` (`amount` minor units + `currency`), UN/CEFACT Rec20 `Measure`/`Unit`, `variant.barcodes[]`, and `ucp` metadata envelopes.
2. **Permissioned Discovery Coordinator (`implementation/packages/discovery-coordinator`):**  
   Discovers consented merchants via `/.well-known/ucp`, enforces UCP Authority Binding and RFC 6890 SSRF protections, performs capability intersection and orphan pruning, fans out structured `functional_intent` to supporting merchants, falls back cleanly to standard `POST /catalog/search` (`fallback: true`, `relationship: "unclassified"`) for base merchants, normalizes heterogeneous vocabularies, surfaces `unknown` and `conflicted` states, clusters duplicate EAN/GTIN listings while preserving seller attribution, and revalidates live offers via `POST /catalog/lookup`.

## Documentation & Navigation Index

| Section | Purpose | Key Files |
|---|---|---|
| **Status & Brief** | Current milestones & master prompt | [`PROJECT_STATUS.md`](PROJECT_STATUS.md), [`prompt.md`](prompt.md) |
| **Research** | Pinned official UCP sources & Phase 0 log | [`research/sources.md`](research/sources.md), [`research/research-log.md`](research/research-log.md) |
| **Specification & Design Docs** | Problem, UCP primer, gap analysis, options, architecture, data model, protocol, threats, plan, validation, open questions, glossary | [`docs/00-executive-brief.md`](docs/00-executive-brief.md) … [`docs/12-glossary.md`](docs/12-glossary.md) |
| **Architecture & ADR** | Mermaid diagrams & integration decision | [`ADR-001`](architecture/decisions/ADR-001-integration-strategy.md), [`system-context.mmd`](architecture/system-context.mmd), [`component-architecture.mmd`](architecture/component-architecture.mmd), [`sequence-discovery.mmd`](architecture/sequence-discovery.mmd), [`sequence-fallback.mmd`](architecture/sequence-fallback.mmd), [`sequence-partial-failure.mmd`](architecture/sequence-partial-failure.mmd), [`data-flow.mmd`](architecture/data-flow.mmd), [`deployment-topology.mmd`](architecture/deployment-topology.mmd) |
| **Schemas (Non-Normative)** | UCP container extension + component JSON Schemas (Draft 2020-12) | [`com.example.shopping.functional_discovery.json`](schemas/com.example.shopping.functional_discovery.json), [`draft-discovery-intent.schema.json`](schemas/draft-discovery-intent.schema.json), [`draft-discovery-result.schema.json`](schemas/draft-discovery-result.schema.json), [`draft-product-capability.schema.json`](schemas/draft-product-capability.schema.json), [`draft-evidence.schema.json`](schemas/draft-evidence.schema.json) |
| **Examples** | Validated Ducati backpack, UCP profile, search & fallback fixtures | [`discovery-request.json`](examples/discovery-request.json), [`discovery-response.json`](examples/discovery-response.json), [`fallback-response.json`](examples/fallback-response.json), [`merchant-a-product.json`](examples/merchant-a-product.json), [`merchant-b-product.json`](examples/merchant-b-product.json), [`ucp-profile-merchant-a.json`](examples/ucp-profile-merchant-a.json), [`ucp-profile-platform.json`](examples/ucp-profile-platform.json), [`ucp-catalog-search-request.json`](examples/ucp-catalog-search-request.json), [`ucp-catalog-search-response.json`](examples/ucp-catalog-search-response.json), [`backpack-reference.json`](examples/backpack-reference.json) |
| **Tests** | Conformance scenarios & test status matrix | [`tests/conformance-scenarios.md`](tests/conformance-scenarios.md), [`tests/test-matrix.csv`](tests/test-matrix.csv) |
| **Prototype (`implementation/`)** | Runnable 6-package TypeScript + Node.js PoC | [`implementation/README.md`](implementation/README.md), [`capability-model`](implementation/packages/capability-model/src/index.ts), [`ucp-client`](implementation/packages/ucp-client/src/index.ts), [`matcher`](implementation/packages/matcher/src/index.ts), [`merchant-mock`](implementation/packages/merchant-mock/src/index.ts), [`discovery-coordinator`](implementation/packages/discovery-coordinator/src/index.ts), [`conformance`](implementation/packages/conformance/src/conformance.test.ts) |

## Key Design Invariants

1. **Unknown is not false, and unknown is not a match.** Missing or generic-scope attributes never yield a confirmed functional match.
2. **Waterproof != water-resistant != rain-resistant != water-repellent.** Controlled levels and test-standard qualifiers prevent unsafe collapses.
3. **Conflicted sources are surfaced, never silently resolved.** Disagreements between seller claims and manufacturer specs produce `conflicted`.
4. **Hard constraints gate eligibility.** Visual lookalikes failing mandatory requirements cannot be masked by soft similarity scores.
5. **Catalog discovery is not a purchase commitment.** Live `catalog.lookup` / `get_product` or Checkout revalidation is required before purchase.
6. **Untrusted catalog content is inert data.** Product descriptions cannot alter deterministic matching or trigger SSRF.
