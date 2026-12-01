# 09 — Implementation Plan

## Phase 0: Protocol reconnaissance

**Tasks**
- Pin UCP release/tag/commit.
- Read current catalog search/lookup schemas and REST/MCP bindings.
- Inspect profile/capability negotiation and extension examples.
- Check existing issues/discussions/proposals for overlap.
- Run official schema tooling on an unmodified UCP example.

**Deliverables:** protocol map, source register, gap report.  
**Exit criteria:** no unsupported claims about current UCP behaviour remain.

## Phase 1: Architecture decision

- Compare merchant-local extension, coordinator, agent fan-out, hybrid, and vocabulary-only options.
- Decide the minimal protocol surface.
- Write ADR with rejected alternatives and reasons.

**Exit:** selected architecture has a clear owner for merchant discovery, authorization, fan-out, matching, and evidence.

## Phase 2: Data semantics

- Start with backpack category.
- Define 10–20 meaningful capabilities and typed values.
- Define units, qualifiers, controlled terms, unknown states, evidence types.
- Map three different merchant schemas to the shared model.
- Review mappings with domain/product experts.

**Exit:** sample records validate and ambiguous cases are documented.

## Phase 3: Schema and interaction prototype

- Draft extension schema using exact UCP conventions.
- Create two or three mock merchant UCP endpoints.
- Implement profile discovery and capability negotiation for pinned release.
- Implement search request/response validation.
- Implement coordinator/fan-out only if selected.
- Add fallback for unsupported extension.

**Exit:** end-to-end flow across independently implemented mock merchants.

## Phase 4: Matching evaluation

- Build a labelled dataset of backpack products and capability evidence.
- Define ground truth for full match, partial match, substitute, and non-match.
- Compare deterministic rules, lexical/semantic retrieval, and optional ML ranking.
- Evaluate hard-constraint false positives separately.
- Keep manual review for ambiguous evidence.

**Exit:** measured performance and known limitations.

## Phase 5: Conformance and security

- Validate schemas with UCP schema tooling.
- Test unsupported extension, version mismatch, invalid schema, partial merchant failure, pagination, duplicates, missing/conflicting evidence, and stale price/stock.
- Run security review for untrusted content, SSRF, access control, and rate limits.

**Exit:** documented conformance and security report.

## Phase 6: Standards proposal

Prepare a proposal containing problem, use cases, non-goals, current UCP gap, extension design, schemas, sequence diagrams, backward compatibility, security, governance, implementation evidence, and open questions. Follow the official UCP contribution workflow.

**Exit:** ready for public discussion; not assumed accepted.

## Suggested POC technology

- TypeScript/Node.js: UCP adapters, coordinator, API.
- PostgreSQL: merchant fixtures, normalized records, evidence metadata, test runs.
- JSON Schema validator: request/response validation.
- pgvector optional: candidate retrieval only; not truth/verification.
- Docker Compose: local environment.
- Python optional: offline dataset analysis and metrics.

## Avoid premature complexity

Do not start with microservices, Kubernetes, graph database, autonomous agent mesh, or all-category ontology. First validate the contract and semantics with three mock merchants.
