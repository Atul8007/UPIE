# 05 — Proposed Architecture (UPIE — Universal Product Intelligence Engine)

## Architecture principles

- UCP remains the commerce interoperability protocol (`dev.ucp.shopping.catalog.search` & `catalog.lookup`).
- Merchant catalogues remain authoritative for merchant listings, prices, and availability.
- Product capability vocabulary is category-scoped, versioned, and extensible (`io.github.atul8007.vocab.backpack@2026-12-01`).
- Cross-merchant aggregation is explicit and permissioned (`consented: true`), never masquerading as a universal web index.
- Matching is a replaceable implementation concern; the protocol standardizes semantics, states, evidence, and result contracts.
- Uncertainty (`unknown`) and disagreement (`conflicted`) travel explicitly with product claims.
- Live `catalog.lookup` / `get_product` or Checkout revalidates price, availability, variant, delivery, and eligibility before transaction.

## Logical components

1. **AI platform / agent:** Captures user intent, resolves ambiguity, forms `DiscoveryIntent`, invokes discovery.
2. **UCP client & profile resolver (`implementation/packages/ucp-client`):** Fetches `/.well-known/ucp` with RFC 6890 SSRF protections, validates UCP Authority Binding, selects mutually supported versions, computes capability intersection + orphan pruning, and validates composed schemas via Ajv Draft 2020-12.
3. **Discovery coordinator (`implementation/packages/discovery-coordinator`):** Maintains the consented merchant registry, fans out bounded parallel requests, manages timeouts/partial failures, separates extension-evaluated results from standard-search fallbacks, and exposes live `revalidateOffer` lookup.
4. **Merchant UCP endpoints (`implementation/packages/merchant-mock`):** Serve `/.well-known/ucp`, `POST /ucp/catalog/search`, `POST /ucp/catalog/lookup`, and `POST /ucp/catalog/product`.
5. **Capability vocabulary & normalization (`implementation/packages/capability-model`):** Maps heterogeneous merchant terms (`helmet_holder`, `helmet_net`, `rain_resistant`, `water repellent`) and units (`INH`, `CMT`, `LTR`, `GRM`) into UN/CEFACT Rec20 Measures while preserving `source_value`.
6. **Deterministic matcher, identity resolver & sanitizer (`implementation/packages/matcher`):** Treats catalog prose as untrusted data, resolves variant-level overrides, applies hard eligibility gates, preserves `unknown`/`conflicted` states, clusters exact duplicates by `GTIN`/`EAN`/`UPC`, and ranks transparently.

## Architecture diagrams

- System context: [`architecture/system-context.mmd`](../architecture/system-context.mmd)
- Component architecture: [`architecture/component-architecture.mmd`](../architecture/component-architecture.mmd)
- Successful discovery sequence: [`architecture/sequence-discovery.mmd`](../architecture/sequence-discovery.mmd)
- Unsupported extension fallback sequence: [`architecture/sequence-fallback.mmd`](../architecture/sequence-fallback.mmd)
- Partial merchant failure sequence: [`architecture/sequence-partial-failure.mmd`](../architecture/sequence-partial-failure.mmd)
- Data flow & trust boundaries: [`architecture/data-flow.mmd`](../architecture/data-flow.mmd)
- Deployment topology (local prototype vs. scalable production): [`architecture/deployment-topology.mmd`](../architecture/deployment-topology.mmd)

## Deployment notes

The local proof-of-concept runs in-process over real loopback HTTP servers (`127.0.0.1`) with JSON fixtures and zero external database requirements (`npm test`, `npm run demo`). For persistent merchant fixtures, candidate retrieval experiments, and `dev.ucp.shopping.catalog.feed` snapshot ingestion at larger scale, `implementation/deployment/local/docker-compose.yml` provides an optional PostgreSQL + `pgvector` service (candidate retrieval only; embeddings are never authoritative for functional equivalence).

## Trust boundaries & failure behavior

- **Untrusted inputs:** User intent is schema-validated; merchant product titles, descriptions, and URLs are sanitized and never executed as instructions (`sanitizer.ts`).
- **Network/schema safety:** Profile and schema URLs are validated with UCP Authority Binding (`negotiation.ts`), `3xx` redirects are blocked, body sizes are bounded, and RFC 6890 special-use IPs are rejected (`security.ts`).
- **Extension unsupported:** Standard `POST /catalog/search` fallback runs without `functional_intent`; results are tagged `fallback: true`, `relationship: "unclassified"`.
- **Merchant timeout / outage:** Coordinator returns healthy merchant results alongside per-merchant `source_statuses[]` (`timeout`/`error`) and `coverage_disclosure`.
- **Missing or conflicting attributes:** Missing/generic-scope stays `unknown`; conflicting claims stay `conflicted`; neither is promoted to a full match.

