# 12 — Glossary

- **UCP:** Universal Commerce Protocol.
- **Platform:** An agent, application, or platform interacting with a business through UCP (advertises its profile via `UCP-Agent`).
- **Business / merchant:** Commerce provider exposing `/.well-known/ucp` and its own catalogue.
- **Profile:** Machine-readable UCP participant document advertising protocol metadata, `services`, `capabilities`, `payment_handlers`, and optional `keys[]`.
- **Capability:** A versioned function declared in `ucp.capabilities{}` using reverse-domain naming.
- **Container capability:** A UCP capability (such as `dev.ucp.shopping.catalog.search` or `catalog.lookup`) whose operations live under `$defs/{op}_{direction}` rather than a single root object body.
- **Extension:** Optional capability declaring `extends` over one or more parent capabilities and composing schemas via `allOf`.
- **Authority Binding:** UCP rule requiring an entity's `schema` HTTPS host (with reversed labels) to equal or form a label-aligned prefix of its reverse-domain `name`.
- **Catalog search (`dev.ucp.shopping.catalog.search`):** Single-business UCP operation searching a merchant's catalogue.
- **Catalog lookup (`dev.ucp.shopping.catalog.lookup`):** Single-business UCP operation retrieving product/variant details (`lookup_catalog`, `get_product`) used for authoritative price/stock revalidation.
- **Catalog feed (`dev.ucp.shopping.catalog.feed`):** Materialized JSONL/Parquet bulk catalog export extending `dev.ucp.common.feed` for offline indexing.
- **UN/CEFACT Rec20:** International unit code standard (`LTR`, `INH`, `CMT`, `GRM`, `KGM`, `C62`) used by UCP `Measure` and `Unit` schemas.
- **Federation:** Explicit, consented coordination across multiple independent merchant catalogues.
- **Product identity:** Evidence (such as `GTIN`, `EAN`, `UPC`) that listings refer to the same physical product/variant.
- **Functional equivalence:** Requirement-relative satisfaction of all mandatory and preferred capabilities for a given intent.
- **Functional substitute:** Product satisfying all mandatory requirements through a different mechanism or failing/lacking confirmation on a preferred feature.
- **Capability assertion:** Typed, vocabulary-scoped statement of a product feature with explicit `state` (`asserted`, `explicitly_absent`, `unknown`, `not_applicable`, `not_provided`, `conflicted`).
- **Evidence / provenance:** Source type, URI, publisher, `claim_value`, timestamps, `verification_method`, `status`, and `scope` supporting an assertion.
- **Unknown:** No reliable assertion available; never treated as `true`, `false`, or a match.
- **Conflicted:** Disagreement across evidence sources or `disputed` status; surfaced explicitly with no silent winner.
- **Fallback:** Graceful degradation to standard `POST /catalog/search` when a merchant does not negotiate the functional discovery extension (`fallback: true`, `relationship: "unclassified"`).
- **Hard constraint:** Mandatory or excluded requirement that gates full-match eligibility.
- **Soft preference:** Desirable feature affecting ranking within an eligibility tier without disqualifying.
- **Conformance:** Demonstrated compliance with composed UCP schemas, negotiation rules, semantic invariants, and security boundaries.

