# UPIE — Universal Product Intelligence Engine

**Status:** Research & Working Prototype (Phases 0–4 Completed; Phase 5 Standards Readiness Next)  
**Date:** 2026-12-01  
**Pinned UCP Baseline:** `Universal-Commerce-Protocol/ucp` @ `d4f28a0` (`v2026-08-25` + draft `dev.ucp.shopping.catalog.feed`) & `Universal-Commerce-Protocol/ucp-schema` @ `673ed6f`  
**Primary Use Case:** Discover functionally suitable alternatives to a reference product (e.g., a Ducati-style motorcycle backpack) across participating UCP merchants using requirement-relative capabilities, explicit uncertainty/conflict handling, and evidence provenance.

> **Non-Normative Disclaimer:** This repository defines an experimental vendor extension (`com.example.shopping.functional_discovery`) and research prototype. It is **not** an official `dev.ucp.*` specification, is not endorsed by UCP maintainers, and is not production-ready based on mock merchant tests.

---

## 1. Problem Context & Research Question

### Originating Scenario
A customer wanted a backpack functionally comparable to a Ducati motorcycle backpack while remaining open to other brands. Standard keyword and category search failed because:
- The shopper may not know every technical capability of the reference product.
- Merchants describe equivalent capabilities with incompatible terms and units (`helmet_holder` vs. `helmet_net`, `rain_resistant` vs. `water repellent`).
- Visually similar products may fail mandatory functional requirements (e.g., lacking helmet carry).
- Product specifications are frequently incomplete, stale, or contradictory across sellers and manufacturers.
- Searching one merchant's catalogue in UCP does not automatically federate across other merchants.

### Primary Research Question
*How can UCP enable independent commerce systems to understand and exchange product capabilities consistently, allowing AI agents to discover functionally suitable alternatives across participating merchants without requiring a shared central product database or bespoke integration for every merchant?*

### Explicit Non-Goals
This project is **not**:
- A consumer marketplace or standalone shopping search engine unrelated to UCP.
- A universal central product database replacing merchant-owned catalogues.
- A generic web crawler or unapproved marketplace scraper.
- A foundation model project, price-comparison-only service, or UI redesign exercise.
- A claim that UCP already provides a universal cross-merchant discovery directory.

---

## 2. Project Status & Milestones

### Completed (Phases 0–4)
- [x] **Phase 0 — Protocol Reconnaissance:** Inspected live `Universal-Commerce-Protocol/ucp` (`d4f28a0`) and `ucp-schema` (`673ed6f`), verifying `catalog_search.json`, `catalog_lookup.json`, `catalog_feed.json`, `fulfillment.json`, `ucp.json`, `capability.json`, `common/types/measure.json` (UN/CEFACT Rec20), `variant.barcodes[]`, Authority Binding rules, and container extension `$defs` composition.
- [x] **Phase 1 — Architecture Decision:** Evaluated Approaches A–E in [`docs/04-solution-options.md`](docs/04-solution-options.md) and selected **Option D (Staged Hybrid)** in [`ADR-001`](architecture/decisions/ADR-001-integration-strategy.md).
- [x] **Phase 2 — Data Semantics & Schemas:** Defined backpack vocabulary `com.example.vocab.backpack@2026-12-01` (12 capabilities), UN/CEFACT Rec20 unit conversions, evidence/provenance records, equivalence taxonomy, and UCP-composed Draft 2020-12 JSON Schemas (`19/19` schema & fixture validations passing).
- [x] **Phase 3 — Protocol Prototype:** Built 6 modular TypeScript + Node.js packages under [`implementation/`](implementation/README.md) with 3 independent mock UCP HTTP servers (`merchant-a`, `merchant-b`, `merchant-c`), capability negotiation, orphan pruning, standard-search fallback, GTIN/EAN clustering, and live `POST /catalog/lookup` revalidation.
- [x] **Phase 4 — Conformance, Security & Evaluation:** `15/15` automated conformance & security tests passing (`T001`–`T012`, Scenarios 1–16); evaluation benchmark reports `mandatory_precision = 1.0`, `mandatory_recall = 1.0`, `false_positive_equivalence_rate = 0.0`, local HTTP `p50 = 6.87 ms` / `p95 = 8.94 ms`.

### Remaining Before Standards Submission (Phase 5)
- Host extension schemas on a real vendor domain (replacing the `example.com` placeholder) and cross-validate with the Rust `ucp-schema` CLI linter.
- Pilot with real merchant `dev.ucp.shopping.catalog.feed` snapshots paired with live `catalog.lookup` revalidation and optional PostgreSQL/`pgvector` candidate retrieval.
- Draft a formal UCP Enhancement Proposal (EP) per `Universal-Commerce-Protocol/ucp/docs/documentation/contributing.md` once multi-party ecosystem validation is complete.

---

## 3. Architecture Summary (ADR-001: Staged Hybrid)

1. **Vendor Container Extension ([`schemas/com.example.shopping.functional_discovery.json`](schemas/com.example.shopping.functional_discovery.json)):**  
   Extends `dev.ucp.shopping.catalog.search` and `dev.ucp.shopping.catalog.lookup` using UCP's mandatory container-mirroring pattern (`$defs["dev.ucp.shopping.catalog.search"].$defs.{search_request, search_response}` and `$defs["dev.ucp.shopping.catalog.lookup"].$defs.*`). Reuses UCP `price` (`amount` minor units + `currency`), UN/CEFACT Rec20 `Measure`/`Unit`, `variant.barcodes[]`, and `ucp` metadata envelopes.
2. **Permissioned Discovery Coordinator ([`implementation/packages/discovery-coordinator`](implementation/packages/discovery-coordinator/src/coordinator.ts)):**  
   Discovers consented merchants via `/.well-known/ucp`, enforces UCP Authority Binding and RFC 6890 SSRF protections, computes capability intersection and orphan pruning, sends `functional_intent` to supporting merchants, falls back safely to standard `POST /catalog/search` (`fallback: true`, `relationship: "unclassified"`) for base UCP merchants, normalizes heterogeneous vocabularies, surfaces `unknown` and `conflicted` states, clusters duplicate EAN/GTIN listings while keeping seller attribution, and revalidates live offers via `POST /catalog/lookup`.

---

## 4. Quickstart: Run Validation, Conformance Tests, Evaluation & Demo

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

---

## 5. Repository Structure & Navigation

| Section | Purpose | Key Files |
|---|---|---|
| **Research** | Pinned official UCP sources & Phase 0 log | [`research/sources.md`](research/sources.md), [`research/research-log.md`](research/research-log.md) |
| **Specification & Design Docs** | Brief, problem, UCP primer, gap analysis, options, architecture, data model, protocol, 20-item risk register, plan, validation results, open questions, glossary | [`00-executive-brief.md`](docs/00-executive-brief.md), [`01-problem-definition.md`](docs/01-problem-definition.md), [`02-ucp-primer.md`](docs/02-ucp-primer.md), [`03-gap-analysis.md`](docs/03-gap-analysis.md), [`04-solution-options.md`](docs/04-solution-options.md), [`05-proposed-architecture.md`](docs/05-proposed-architecture.md), [`06-data-model.md`](docs/06-data-model.md), [`07-protocol-design.md`](docs/07-protocol-design.md), [`08-threats-risks.md`](docs/08-threats-risks.md), [`09-implementation-plan.md`](docs/09-implementation-plan.md), [`10-validation-plan.md`](docs/10-validation-plan.md), [`11-open-questions.md`](docs/11-open-questions.md), [`12-glossary.md`](docs/12-glossary.md) |
| **Architecture & ADR** | Mermaid diagrams & integration decision | [`ADR-001`](architecture/decisions/ADR-001-integration-strategy.md), [`system-context.mmd`](architecture/system-context.mmd), [`component-architecture.mmd`](architecture/component-architecture.mmd), [`sequence-discovery.mmd`](architecture/sequence-discovery.mmd), [`sequence-fallback.mmd`](architecture/sequence-fallback.mmd), [`sequence-partial-failure.mmd`](architecture/sequence-partial-failure.mmd), [`data-flow.mmd`](architecture/data-flow.mmd), [`deployment-topology.mmd`](architecture/deployment-topology.mmd) |
| **Schemas (Non-Normative)** | UCP container extension + component JSON Schemas (Draft 2020-12) | [`com.example.shopping.functional_discovery.json`](schemas/com.example.shopping.functional_discovery.json), [`draft-discovery-intent.schema.json`](schemas/draft-discovery-intent.schema.json), [`draft-discovery-result.schema.json`](schemas/draft-discovery-result.schema.json), [`draft-product-capability.schema.json`](schemas/draft-product-capability.schema.json), [`draft-evidence.schema.json`](schemas/draft-evidence.schema.json) |
| **Examples** | Validated Ducati backpack, UCP profile, search & fallback fixtures | [`discovery-request.json`](examples/discovery-request.json), [`discovery-response.json`](examples/discovery-response.json), [`fallback-response.json`](examples/fallback-response.json), [`merchant-a-product.json`](examples/merchant-a-product.json), [`merchant-b-product.json`](examples/merchant-b-product.json), [`ucp-profile-merchant-a.json`](examples/ucp-profile-merchant-a.json), [`ucp-profile-platform.json`](examples/ucp-profile-platform.json), [`ucp-catalog-search-request.json`](examples/ucp-catalog-search-request.json), [`ucp-catalog-search-response.json`](examples/ucp-catalog-search-response.json), [`backpack-reference.json`](examples/backpack-reference.json) |
| **Tests** | Conformance scenarios (1–16) & test status matrix (`T001`–`T012`) | [`tests/conformance-scenarios.md`](tests/conformance-scenarios.md), [`tests/test-matrix.csv`](tests/test-matrix.csv) |
| **Prototype (`implementation/`)** | Runnable 6-package TypeScript + Node.js PoC | [`implementation/README.md`](implementation/README.md), [`capability-model`](implementation/packages/capability-model/src/index.ts), [`ucp-client`](implementation/packages/ucp-client/src/index.ts), [`matcher`](implementation/packages/matcher/src/index.ts), [`merchant-mock`](implementation/packages/merchant-mock/src/index.ts), [`discovery-coordinator`](implementation/packages/discovery-coordinator/src/index.ts), [`conformance`](implementation/packages/conformance/src/conformance.test.ts), [`deployment/local`](implementation/deployment/local/README.md) |

---

## 6. Design Invariants & Working Rules

1. **Merchant ownership:** Merchant catalogue data remains merchant-owned and authoritative for that merchant's listing.
2. **Evidence ≠ AI extraction:** A product attribute is never treated as verified merely because an LLM extracted it.
3. **Unknown is not false, and unknown is not a match:** Missing or generic-scope attributes never yield a confirmed functional match.
4. **Distinct protection & carry semantics:** `waterproof`, `water_resistant`, `rain_resistant`, and `water_repellent` remain distinct; `helmet_holder` vs. `helmet_net` vs. `integrated_compartment` are explicitly typed.
5. **Requirement-relative equivalence:** Functional equivalence is defined relative to the requested intent, never as an absolute visual similarity property.
6. **Conflicted claims are surfaced:** Disagreeing seller and manufacturer evidence produces `conflicted` with no silent winner.
7. **Discovery is not a purchase commitment:** Price, stock, variant, shipping, and eligibility MUST be revalidated via `catalog.lookup` / `get_product` or Checkout before purchase.
8. **Backward compatibility & namespace governance:** Use a vendor namespace (`com.example.*`, never `dev.ucp.*`) and fall back gracefully when an extension is not negotiated.
9. **Untrusted catalog content & SSRF defense:** Treat product descriptions, titles, and URLs as untrusted data (never follow embedded instructions); enforce UCP Authority Binding, block `3xx` redirects, and block RFC 6890 special-use IPs.
10. **Authorized access only:** Never scrape or call private marketplace endpoints without permission.
