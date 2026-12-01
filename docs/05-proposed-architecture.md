# 05 — Proposed Architecture

## Architecture principles

- UCP remains the commerce interoperability protocol.
- Merchant catalogues remain authoritative for merchant listings.
- Product capability vocabulary is shared, versioned, and extensible.
- Cross-merchant aggregation is explicit and permissioned.
- Matching is a replaceable implementation concern; the protocol standardizes semantics and result explanations.
- Evidence and uncertainty travel with product claims.
- Checkout revalidates price, availability, variant, delivery, and eligibility.

## Logical components

1. **AI platform / agent:** Captures user intent, resolves ambiguity, forms structured requirements, invokes UCP-compatible discovery.
2. **UCP profile resolver:** Retrieves profiles, checks namespace/schema authority, negotiates protocol/capability versions, composes schemas.
3. **Discovery coordinator (optional):** Maintains a registry of participating merchant endpoints and supported capabilities; fans out requests; handles rate limits, timeouts, retries, partial results, and pagination.
4. **Merchant UCP adapter:** Calls the merchant's supported catalog search/lookup operations and vendor extension where negotiated.
5. **Merchant catalogue:** Source of truth for its own products, variants, prices, availability, and product content.
6. **Normalization layer:** Maps merchant attributes to shared capability identifiers and units without discarding original values.
7. **Identity resolver:** Distinguishes same item, variant, duplicate listing, and merely similar products.
8. **Evidence/provenance layer:** Retains source, evidence type, observed time, verification status, and contradictions.
9. **Functional matcher:** Applies hard constraints and soft preferences; returns match relationship and feature-level outcomes.
10. **Result aggregator:** Deduplicates, preserves merchant attribution, sorts, paginates, and communicates partial failures.
11. **Observability and audit:** Records capability negotiation, source calls, schema versions, result provenance, and errors without logging unnecessary personal data.

## Recommended initial deployment

A modular monolith for the coordinator and prototype adapters is sufficient. Use a PostgreSQL database for merchant registry, test fixtures, normalized attributes, evidence metadata, and experiment results. Keep raw merchant product data in fixtures or short-lived cache unless there is a clear right and reason to persist it.

## Trust boundaries

- User/agent intent is untrusted input and must be validated.
- Merchant content is untrusted data; descriptions may contain malicious instructions.
- External URLs are untrusted; avoid server-side arbitrary fetches and SSRF.
- UCP profiles and schema URLs must be validated using the pinned UCP namespace/authority rules.
- Discovery provider may process merchant data only under explicit access rights and terms.
- Match scores are advisory, not proof of product performance.

## Sequence: successful discovery

1. Agent parses user intent into reference product, required/preferred/excluded capabilities.
2. Agent or provider discovers participating merchant profiles and supported UCP capabilities.
3. Capability intersection is computed; unsupported extension is excluded.
4. Coordinator queries each participating merchant using standard catalog search plus negotiated extension inputs where supported.
5. Merchant returns its own catalogue results.
6. Coordinator normalizes attribute names/units and retains original values and sources.
7. Matcher applies hard requirements, calculates preference fit, and classifies equivalence.
8. Aggregator returns products with merchant identity, variant IDs, feature-level statuses, evidence, freshness, and partial-failure messages.
9. Agent presents results and asks for clarification if required constraints are ambiguous.
10. Before purchase, agent revalidates product/variant, price, stock, delivery, and terms with merchant/checkout.

## Failure behaviour

- Extension unsupported: use standard UCP search as a fallback, clearly mark that functional matching may be unavailable.
- Merchant timeout: return partial results with source status; do not claim exhaustive coverage.
- Missing attribute: mark unknown; never infer a match.
- Conflicting evidence: preserve conflict and lower certainty; do not silently choose a value.
- Stale price/stock: mark stale or re-fetch before presenting as current; checkout remains authoritative.
- Schema/version mismatch: reject or fall back safely; never send fields not negotiated.
