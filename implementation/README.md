# UPIE — Universal Product Intelligence Engine (Implementation Packages)

Runnable TypeScript + Node.js proof-of-concept for **UPIE (Universal Product Intelligence Engine)** implementing [ADR-001](../architecture/decisions/ADR-001-integration-strategy.md) against the pinned UCP baseline (`Universal-Commerce-Protocol/ucp` @ `d4f28a0`).

## Packages

- `packages/capability-model`: Backpack capability vocabulary (`io.github.atul8007.vocab.backpack@2026-12-01`), UN/CEFACT Rec20 unit normalization, conservative merchant attribute normalizer, and evidence/state types.
- `packages/ucp-client`: Pinned official UCP schemas (`ucp-schemas/`), Ajv Draft 2020-12 composed validator, UCP Authority Binding verifier, version & `requires` negotiation, transitive orphan-extension pruning, and RFC 6890 SSRF fetch guard.
- `packages/matcher`: Deterministic requirement-relative matcher with hard-constraint gating, `unknown`/`conflicted` preservation, variant-level override precedence, GTIN/EAN identity clustering, and untrusted-text prompt-injection sanitization.
- `packages/merchant-mock`: Three independent UCP REST mock servers (`merchant-a`, `merchant-b` with distinct attribute vocabulary, `merchant-c` base-UCP fallback + configurable timeout/price-change fault hooks).
- `packages/discovery-coordinator`: Permissioned cross-merchant coordinator performing discovery, negotiation, bounded fan-out, partial-failure disclosure, fallback handling, and live `POST /catalog/lookup` revalidation.
- `packages/conformance`: Automated fixture/schema validator, 24 conformance tests (`T001`–`T022`, covering Scenarios 1–16), and evaluation metrics runner.
- `deployment/local`: Local execution guide and optional PostgreSQL + `pgvector` Docker Compose configuration.

## Commands

```bash
npm install
npm run typecheck
npm run validate:schemas
npm test
npm run eval
npm run demo
```
