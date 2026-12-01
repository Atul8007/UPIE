# 15 — Federation & Discovery Coordination Contract

## Clarifying the Two Protocol Boundaries

UPIE enforces an explicit separation between two distinct contracts:

| Concern | Contract 1: Merchant Capability Extension | Contract 2: Discovery Coordination Interface |
|---|---|---|
| **Scope** | Single-merchant UCP catalogue | Cross-merchant orchestration & aggregation |
| **Standardization status** | UCP-aligned vendor container extension (`io.github.atul8007.shopping.functional_discovery`) | Application/coordinator contract outside core UCP |
| **Transport / Endpoints** | UCP REST (`POST /ucp/catalog/search`, `/lookup`, `/product`) & MCP | Coordinator service / SDK API (`DiscoveryCoordinator.discover`) |
| **Responsibilities** | Accept optional `functional_intent`; return typed `capability_assertions[]` and `evidence[]` | Registry, consent, auth, fan-out, rate limiting, fallback, normalization, identity clustering, coverage disclosure |

UCP `catalog.search` searches **one business's catalogue**. Cross-merchant discovery is never implied by UCP automatically.

## Explicit Federation Coverage Contract

Every `CoordinatorDiscoveryResponse` MUST include `federation_summary` and `coverage_disclosure`:
- `participating_merchants_count`: total merchants registered in the coordinator
- `queried_count`: merchants actually queried after consent, rate-limit, and circuit-breaker checks
- `succeeded_extension_count`: merchants returning schema-valid results with the negotiated extension
- `fallback_count`: merchants returning standard UCP `catalog.search` fallback (`fallback: true`, `relationship: "unclassified"`)
- `timed_out_count`: merchants exceeding `perMerchantTimeoutMs`
- `failed_or_rejected_count`: merchants failing HTTP, auth (`401`/`403`), schema validation, or negotiation
- `skipped_unconsented_or_revoked_count`: merchants skipped due to inactive/revoked consent
- `rate_limited_or_circuit_open_count`: merchants skipped by rate limiter or open circuit breaker
- `returned_results_count`: total functional + fallback offers returned
- `coverage_completeness`: `"complete"` iff all participating merchants succeeded with extension negotiation; `"partial"` otherwise.

