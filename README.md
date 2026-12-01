# UPIE — UCP Functional Product Discovery

**Status:** Research & Working Prototype (Non-Normative Vendor Extension)  
**Pinned UCP Baseline:** `Universal-Commerce-Protocol/ucp` @ `d4f28a0` (`v2026-08-25`+) & `ucp-schema` @ `673ed6f` (verified `2026-12-01`)  
**Primary Use Case:** Discover functionally suitable alternatives to a reference product (e.g., a Ducati-style motorcycle backpack) across participating UCP merchants using requirement-relative capabilities and evidence provenance.

> **Disclaimer:** This repository defines a **non-normative** experimental vendor extension (`com.example.shopping.functional_discovery`) and research prototype. It is not an official `dev.ucp.*` specification and is not endorsed by UCP maintainers.

## Quickstart: Run Validation, Conformance Tests, Evaluation & Demo

Requires Node.js >= 22 (verified on Node.js `v26.4.0`).

```bash
cd implementation
npm install
npm run typecheck         # TypeScript strict check across all 6 workspace packages
npm run validate:schemas  # Ajv Draft 2020-12 validation of all schemas, UCP profiles & composed container payloads (18 checks)
npm test                  # 15 conformance & security tests (T001-T012, Scenarios 1-16) across 3 mock HTTP UCP servers
npm run eval              # Labelled evaluation metrics (precision, recall, false-positive rate, p50/p95 latency)
npm run demo              # End-to-end 3-merchant discovery + fallback + live catalog.lookup revalidation demo
```

## Architecture Summary (ADR-001: Staged Hybrid)

1. **Vendor Container Extension (`schemas/com.example.shopping.functional_discovery.json`):**  
   Extends `dev.ucp.shopping.catalog.search` and `dev.ucp.shopping.catalog.lookup` using UCP's mandatory container-mirroring pattern (`$defs["dev.ucp.shopping.catalog.search"].$defs.{search_request, search_response}` and `$defs["dev.ucp.shopping.catalog.lookup"].$defs.*`). Reuses UCP `price` (`amount` minor units + `currency`), UN/CEFACT Rec20 `Measure`/`Unit`, `variant.barcodes[]`, and `ucp` metadata envelopes.
2. **Permissioned Discovery Coordinator (`implementation/packages/discovery-coordinator`):**  
   Discovers consented merchants via `/.well-known/ucp`, enforces UCP Authority Binding and RFC 6890 SSRF protections, performs capability intersection and orphan pruning, fans out structured `functional_intent` to supporting merchants, falls back cleanly to standard `POST /catalog/search` (`fallback: true`, `relationship: "unclassified"`) for base merchants, normalizes heterogeneous vocabularies, surfaces `unknown` and `conflicted` states, clusters duplicates by EAN/GTIN while preserving seller attribution, and revalidates live offers via `POST /catalog/lookup`.

## Repository Structure

```text
.
├── README.md
├── PROJECT_STATUS.md
├── prompt.md
├── research/                     # Verified UCP sources and Phase 0 research log
├── docs/                         # Primer, gap analysis, options, architecture, data model, threats, plans
├── architecture/                 # Mermaid diagrams (system, component, sequences, data-flow, deployment) & ADR-001
├── schemas/                      # Non-normative Draft 2020-12 & UCP container extension schemas
├── examples/                     # Validated Ducati backpack, UCP profile, search request/response fixtures
├── tests/                        # Conformance scenarios (1-16) and test matrix (T001-T012)
└── implementation/               # Runnable TypeScript + Node.js proof-of-concept
    ├── packages/
    │   ├── capability-model/     # Backpack vocab (2026-12-01), UN/CEFACT Rec20 unit conversion, normalization
    │   ├── ucp-client/           # Bundled UCP schemas (d4f28a0), Ajv validator, negotiation, authority & SSRF guard
    │   ├── matcher/              # Deterministic hard-gated matcher, identity clustering, prompt-injection sanitizer
    │   ├── merchant-mock/        # 3 independent UCP HTTP mock servers (A, B with alt vocab, C legacy fallback)
    │   ├── discovery-coordinator/# Multi-merchant fan-out coordinator, partial-failure handler, live revalidator
    │   └── conformance/          # Automated schema validation, 15 conformance tests, and evaluation benchmark
    └── deployment/local/         # Local run instructions & optional PostgreSQL/pgvector compose file
```

## Key Implementation Principles

1. **Unknown is not false, and unknown is not a match.** Missing or generic-scope attributes never yield a confirmed functional match.
2. **Waterproof != water-resistant != rain-resistant != water-repellent.** Controlled levels and test-standard qualifiers prevent unsafe collapses.
3. **Conflicted sources are surfaced, never silently resolved.** Disagreements between seller claims and manufacturer specs produce `conflicted`.
4. **Hard constraints gate eligibility.** Visual lookalikes failing mandatory requirements cannot be masked by soft similarity scores.
5. **Catalog discovery is not a purchase commitment.** Live `catalog.lookup` / `get_product` or Checkout revalidation is required before purchase.
6. **Untrusted catalog content is inert data.** Product descriptions cannot alter deterministic matching or trigger SSRF.
