# UPIE — Universal Product Intelligence Engine

**Status:** Research & Working Prototype (Phases 0–4 Implemented; Phase 5 Standards Readiness & Remote Interop Next)  
**Date:** 2026-12-01  
**Pinned UCP Baseline:** `Universal-Commerce-Protocol/ucp` @ `d4f28a0` (`v2026-08-25` + draft `dev.ucp.shopping.catalog.feed`) & `Universal-Commerce-Protocol/ucp-schema` @ `673ed6f`  
**Extension Namespace:** `io.github.atul8007.shopping.functional_discovery` (vocabulary `io.github.atul8007.vocab.backpack@2026-12-01`)  
**Primary Use Case:** Discover functionally suitable alternatives to a reference product (e.g., a Ducati-style motorcycle backpack) across participating UCP merchants using requirement-relative capabilities, explicit uncertainty/conflict handling, and evidence provenance.

> **Non-Normative Disclaimer:** This repository defines an experimental vendor extension (`io.github.atul8007.shopping.functional_discovery`) and research prototype. It is **not** an official `dev.ucp.*` specification, is not endorsed by UCP maintainers, and is not production-ready based solely on local mock merchant tests.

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

## 2. Protocol Boundary & Architecture Summary ([ADR-001](architecture/decisions/ADR-001-integration-strategy.md))

UPIE explicitly separates two distinct contracts ([`docs/15-federation-contract.md`](docs/15-federation-contract.md)):

1. **Contract 1 — Merchant Capability Extension ([`schemas/io.github.atul8007.shopping.functional_discovery.json`](schemas/io.github.atul8007.shopping.functional_discovery.json)):**  
   A UCP-aligned multi-parent container extension over `dev.ucp.shopping.catalog.search` and `dev.ucp.shopping.catalog.lookup` (`$defs["dev.ucp.shopping.catalog.search"].$defs.{search_request, search_response}` and `catalog.lookup`). Reuses UCP `price` (`amount` minor units + `currency`), UN/CEFACT Rec20 `Measure`/`Unit`, `variant.barcodes[]`, and `ucp` metadata envelopes.
2. **Contract 2 — Discovery Coordination & Federation Interface ([`implementation/packages/discovery-coordinator`](implementation/packages/discovery-coordinator/src/coordinator.ts)):**  
   An orchestration layer outside core UCP that maintains a permissioned merchant registry (separating consent, profile verification, and API authorization), enforces UCP Authority Binding and RFC 6890 SSRF protections, negotiates capabilities, sends `functional_intent` to supporting merchants, falls back safely to standard `POST /catalog/search` (`fallback: true`, `relationship: "unclassified"`), validates GS1 barcode check digits, surfaces `unknown`/`not_provided`/`conflicted` states, discloses full vs. partial `federation_summary`, and revalidates live offers via `POST /catalog/lookup`.

---

## 3. Project Status, Validation & Reconciled Reports

- **Phases 0–4 Implemented:** Protocol reconnaissance (`d4f28a0`), ADR-001 (Staged Hybrid), UCP container schemas + stronger evidence/state models, 6 modular TypeScript packages + 3 HTTP mock UCP servers, GS1 check-digit validation, bearer auth, per-merchant rate limiting & circuit breaking, 30-case independent evaluation set (`backpacks-eval-v1`), and CI workflows (`.github/workflows/`).
- **Single Source of Truth Reports (generated directly by scripts — no manually maintained metrics):**
  - Schema & static UCP lint report: [`tests/evaluation/benchmark-report/latest-validation.json`](tests/evaluation/benchmark-report/latest-validation.json)
  - Independent 30-case evaluation & local loopback latency report: [`tests/evaluation/benchmark-report/latest-benchmark.json`](tests/evaluation/benchmark-report/latest-benchmark.json)
  - Conformance test matrix (`T001`–`T017`): [`tests/test-matrix.csv`](tests/test-matrix.csv)
- **Phase 5 Next Steps:** Migrate `io.github.atul8007.*` to an exclusively controlled registrable domain (`docs/13-extension-governance.md`), run Rust `ucp-schema` CI validation on `ubuntu-latest` (`.github/workflows/schema-validation.yml`), and pilot with independent remote merchants & `dev.ucp.shopping.catalog.feed`.

---

## 4. Quickstart: Run Validation, Conformance Tests, Evaluation & Demo

Requires Node.js >= 22 (verified on Node.js `v26.4.0`).

```bash
cd implementation
npm install
npm run typecheck         # TypeScript strict check across all 6 workspace packages
npm run validate:schemas  # Ajv Draft 2020-12 + static UCP lint -> generates latest-validation.json
npm test                  # Conformance & security tests (T001-T017, Scenarios 1-16)
npm run eval              # 30-case independent dataset + loopback latency -> generates latest-benchmark.json
npm run demo              # End-to-end 3-merchant discovery + fallback + live catalog.lookup revalidation demo
```

---

## 5. Repository Structure & Navigation

| Section | Purpose | Key Files |
|---|---|---|
| **Research** | Pinned official UCP sources & Phase 0 log | [`research/sources.md`](research/sources.md), [`research/research-log.md`](research/research-log.md) |
| **Design & Governance Docs** | Problem, UCP primer, gaps, options, architecture, data model, protocol, threats, plan, validation, open questions, glossary, governance, onboarding, federation, interop, production readiness | [`00-executive-brief.md`](docs/00-executive-brief.md) … [`12-glossary.md`](docs/12-glossary.md), [`13-extension-governance.md`](docs/13-extension-governance.md), [`14-merchant-onboarding.md`](docs/14-merchant-onboarding.md), [`15-federation-contract.md`](docs/15-federation-contract.md), [`16-interoperability-testing.md`](docs/16-interoperability-testing.md), [`17-production-readiness.md`](docs/17-production-readiness.md) |
| **Architecture & ADR** | Mermaid diagrams & integration decision | [`ADR-001`](architecture/decisions/ADR-001-integration-strategy.md), [`system-context.mmd`](architecture/system-context.mmd), [`component-architecture.mmd`](architecture/component-architecture.mmd), [`sequence-discovery.mmd`](architecture/sequence-discovery.mmd), [`sequence-fallback.mmd`](architecture/sequence-fallback.mmd), [`sequence-partial-failure.mmd`](architecture/sequence-partial-failure.mmd), [`data-flow.mmd`](architecture/data-flow.mmd), [`deployment-topology.mmd`](architecture/deployment-topology.mmd) |
| **Schemas (Non-Normative)** | UCP container extension + component JSON Schemas (Draft 2020-12) | [`io.github.atul8007.shopping.functional_discovery.json`](schemas/io.github.atul8007.shopping.functional_discovery.json), [`draft-discovery-intent.schema.json`](schemas/draft-discovery-intent.schema.json), [`draft-discovery-result.schema.json`](schemas/draft-discovery-result.schema.json), [`draft-product-capability.schema.json`](schemas/draft-product-capability.schema.json), [`draft-evidence.schema.json`](schemas/draft-evidence.schema.json) |
| **Examples** | Validated Ducati backpack, UCP profile, search & fallback fixtures | [`discovery-request.json`](examples/discovery-request.json), [`discovery-response.json`](examples/discovery-response.json), [`fallback-response.json`](examples/fallback-response.json), [`merchant-a-product.json`](examples/merchant-a-product.json), [`merchant-b-product.json`](examples/merchant-b-product.json), [`ucp-profile-merchant-a.json`](examples/ucp-profile-merchant-a.json), [`ucp-profile-platform.json`](examples/ucp-profile-platform.json), [`ucp-catalog-search-request.json`](examples/ucp-catalog-search-request.json), [`ucp-catalog-search-response.json`](examples/ucp-catalog-search-response.json), [`backpack-reference.json`](examples/backpack-reference.json) |
| **Tests & Evaluation** | Conformance scenarios, test matrix, 30-case dataset & generated reports | [`conformance-scenarios.md`](tests/conformance-scenarios.md), [`test-matrix.csv`](tests/test-matrix.csv), [`backpacks-eval-v1.json`](tests/evaluation/labelled-dataset/backpacks-eval-v1.json), [`latest-validation.json`](tests/evaluation/benchmark-report/latest-validation.json), [`latest-benchmark.json`](tests/evaluation/benchmark-report/latest-benchmark.json) |
| **Prototype (`implementation/`)** | Runnable 6-package TypeScript + Node.js PoC | [`implementation/README.md`](implementation/README.md), [`capability-model`](implementation/packages/capability-model/src/index.ts), [`ucp-client`](implementation/packages/ucp-client/src/index.ts), [`matcher`](implementation/packages/matcher/src/index.ts), [`merchant-mock`](implementation/packages/merchant-mock/src/index.ts), [`discovery-coordinator`](implementation/packages/discovery-coordinator/src/index.ts), [`conformance`](implementation/packages/conformance/src/conformance.test.ts), [`deployment/local`](implementation/deployment/local/README.md) |
| **CI Workflows** | Automated build, security & Rust `ucp-schema` CI checks | [`ci.yml`](.github/workflows/ci.yml), [`schema-validation.yml`](.github/workflows/schema-validation.yml), [`security.yml`](.github/workflows/security.yml) |

---

## 6. Design Invariants & Working Rules

1. **Merchant ownership:** Merchant catalogue data remains merchant-owned and authoritative; merchant SKUs are never treated as globally unique.
2. **Evidence ≠ AI extraction:** A product attribute is never treated as verified merely because an LLM extracted it; revoked/expired evidence cannot verify claims.
3. **Unknown is not false, and unknown is not a match:** `unknown`, `not_provided`, and generic-category scope never yield a confirmed functional match.
4. **Distinct protection & carry semantics:** `waterproof`, `water_resistant`, `rain_resistant`, and `water_repellent` remain distinct; `helmet_holder` vs. `helmet_net` vs. `integrated_compartment` are explicitly typed.
5. **Requirement-relative equivalence & optional scores:** Mandatory constraints gate eligibility; `match_score` is optional, versioned, and never overrides a failed mandatory requirement.
6. **Conflicted claims are surfaced:** Disagreeing seller and manufacturer evidence produces `conflicted` with no silent winner.
7. **Discovery is not a purchase commitment:** Price, stock, variant, shipping, and eligibility MUST be revalidated via `catalog.lookup` / `get_product` or Checkout before purchase.
8. **Backward compatibility & namespace governance:** Use a controlled vendor namespace (`io.github.atul8007.*` during research, dedicated domain before production; never `dev.ucp.*`) and fall back gracefully when an extension is not negotiated.
9. **Untrusted catalog content & SSRF defense:** Treat product descriptions, titles, and URLs as untrusted data; enforce UCP Authority Binding, block `3xx` redirects, and block RFC 6890 special-use IPs.
10. **Authorized access only:** Separate consent, UCP profile discovery, and API authorization; never scrape or call private marketplace endpoints without permission.
