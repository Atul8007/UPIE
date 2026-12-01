# 04 — Solution Options & Comparative Analysis

This document evaluates five architectural options against the verified UCP `d4f28a0` (`v2026-08-25`+) specification.

## Options Evaluated

### Option A — Merchant-local `catalog.search` / `catalog.lookup` Extension Only
Extend `dev.ucp.shopping.catalog.search` and `dev.ucp.shopping.catalog.lookup` using a controlled vendor namespace (`io.github.atul8007.shopping.functional_discovery`) via UCP container composition (`$defs["dev.ucp.shopping.catalog.search"].$defs.{search_request, search_response}`).
- **Strengths:** Uses native UCP discovery (`/.well-known/ucp`), authority binding, capability negotiation, and `allOf` composition; zero new service/transport definitions; backward-compatible fallback when unnegotiated.
- **Weaknesses:** Strictly single-merchant. Does not solve merchant discovery, cross-merchant fan-out, deduplication, or heterogeneous attribute normalization for merchants that do not adopt the extension.

### Option B — Standalone Cross-Merchant Discovery Service / New Capability
Define a brand-new top-level UCP service or capability exposed by a centralized discovery provider that crawls/indexes or queries merchants and serves unified functional results.
- **Strengths:** Single API call for the AI shopping agent; centralized normalization, evidence verification, and deduplication.
- **Weaknesses:** Requires inventing a new UCP service/capability before proving existing catalog primitives are insufficient (violating UCP's "keep core light" governance in `docs/documentation/contributing.md`); creates a directory/trust bottleneck; cannot inspect merchant-private attributes without merchant participation or `catalog.feed`.

### Option C — Agent-Side Distributed Fan-Out Only
Each AI shopping agent independently discovers merchants, negotiates capabilities, normalizes every merchant's bespoke `metadata`/descriptions, resolves identities, and merges results.
- **Strengths:** No central coordinator; direct merchant-to-agent relationship.
- **Weaknesses:** Duplicates complex normalization, unit conversion, evidence provenance, and semantic matching across every platform; lacks shared merchant-side structured assertions unless paired with Option A.

### Option D — Staged Hybrid (Recommended)
Combine three cleanly separated layers:
1. **Shared Capability & Evidence Data Model** (`io.github.atul8007.vocab.backpack`, reusing UCP `Measure`/UN/CEFACT Rec20, `Price`, and `barcodes[]`).
2. **Merchant-Side Multi-Parent UCP Extension** (`io.github.atul8007.shopping.functional_discovery` extending `dev.ucp.shopping.catalog.search` and `dev.ucp.shopping.catalog.lookup`) for merchants that can expose structured capabilities and/or evaluate structured `functional_intent` natively.
3. **Permissioned Cross-Merchant Discovery Coordinator** (operable by a platform or an authorized discovery provider) that:
   - Discovers registered participating merchants via `/.well-known/ucp`
   - Enforces authority binding and negotiates capabilities
   - Queries extension-capable merchants with `functional_intent`, falls back to standard `POST /catalog/search` for base UCP merchants (and optionally ingests authorized `dev.ucp.shopping.catalog.feed` snapshots)
   - Normalizes heterogeneous merchant vocabularies, preserves evidence/unknowns/conflicts, runs deterministic hard-constraint matching, and attributes every offer to its source merchant with live checkout/lookup revalidation.

### Option E — External Vocabulary / Post-Hoc Mapping Only (Unmodified UCP)
Use unmodified `dev.ucp.shopping.catalog.search` and map `product.categories`, `tags`, `description`, and `metadata` post-hoc using Schema.org / GS1.
- **Strengths:** Zero UCP schema changes; works with any merchant today.
- **Weaknesses:** `product.metadata` has no standardized schema; merchants cannot signal `explicitly_absent` vs `unknown` vs `conflicted`; no standardized `evidence[]` provenance; cannot push structured hard constraints down to merchant search; every platform invents incompatible `metadata` conventions.

## Decision Matrix

| Criterion (Weight) | Option A (Extension Only) | Option B (New Capability Only) | Option C (Agent Fan-Out Only) | Option D (Staged Hybrid) | Option E (Vocab Mapping Only) |
|---|---|---|---|---|---|
| **UCP spec conformance (`d4f28a0`)** | High (native container ext.) | Low (unjustified new root cap.) | High (standard client) | **High** (native ext. + standard client) | High (no ext.) |
| **Merchant-local structured search** | High | Medium | Medium | **High** | Low |
| **Cross-merchant functional discovery** | Low (single-merchant) | High | Medium | **High** | Low–Medium |
| **Graceful fallback for legacy merchants** | High | Low | Medium | **High** | High |
| **Evidence & `unknown`/`conflict` fidelity** | High (for adopters) | Medium | Low–Medium | **High** | Low |
| **Incremental adoption / governance fit** | High | Low | Medium | **High** | High |
| **Operational / onboarding realism** | High | Low | Medium | **Medium–High** | High |

## Decision

Adopt **Option D (Staged Hybrid)** as the project architecture, starting with:
1. A non-normative vendor extension (`io.github.atul8007.shopping.functional_discovery`) built strictly on UCP's container extension pattern (`catalog.search` + `catalog.lookup`), and
2. A modular Discovery Coordinator that executes real UCP discovery (`/.well-known/ucp`), authority binding, capability negotiation, standard-search fallback, normalization, evidence-preserving deterministic matching, and partial-failure reporting across three independent mock merchants.

See [`architecture/decisions/ADR-001-integration-strategy.md`](../architecture/decisions/ADR-001-integration-strategy.md) for the formal record.
