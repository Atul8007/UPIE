# 16 — Interoperability & Evaluation Testing

## 1. Conformance Matrix (`T001`–`T017`)

Implemented in `implementation/packages/conformance/src/conformance.test.ts` and tracked in [`tests/test-matrix.csv`](../tests/test-matrix.csv):
- **Negotiation & Fallback (`T001`–`T002`, Scenario 3):** Extension negotiation, standard-search fallback without equivalence claim, transitive orphan pruning.
- **Semantics & Evidence (`T003`–`T006`, `T015`, Scenario 10):** `unknown`/`not_provided` never promoted to match, explicit absence rejection, conflicting source detection, waterproof vs. water-resistant vs. rain-resistant vs. water-repellent separation, variant override precedence, evidence tier & revocation gating.
- **Federation, Identity & Freshness (`T007`–`T009`, `T014`):** Timeout partial results + `federation_summary`, valid GS1 check-digit clustering (invalid check digits & SKU-only clustering rejected), live `catalog.lookup` revalidation.
- **Security & Schemas (`T010`–`T013`, `T016`–`T017`, Scenario 14):** Prompt injection isolation, SSRF/DNS-rebinding/redirect blocking, authority binding checks, static UCP schema linter, `401` bearer auth enforcement, consent revocation, rate limiting, circuit breaker, and context privacy minimization.

## 2. Independent Labelled Evaluation (`tests/evaluation/labelled-dataset/backpacks-eval-v1.json`)

A 30-case independent evaluation set (`E01`–`E30`) validates exact relationship classification (`exact_identity`, `functional_equivalent`, `functional_substitute`, `partial_match`, `visual_similarity`, `category_match`), UN/CEFACT Rec20 unit conversions (`CMT`/`MMT` <-> `INH`, `MLT` <-> `LTR`, `KGM` <-> `GRM`), evidence expiration/revocation, scope checks, brand policies, budget checks, and prompt-injection resistance.

## 3. Reconciled Generated Reports

Manual summary numbers MUST NOT diverge from test runs. `npm run validate:schemas` and `npm run eval` generate:
- `tests/evaluation/benchmark-report/latest-validation.json`
- `tests/evaluation/benchmark-report/latest-benchmark.json`

All reported latency figures (`local_loopback_latency_ms`) explicitly measure in-process loopback HTTP mock servers (`127.0.0.1`), not remote WAN merchant latency.

