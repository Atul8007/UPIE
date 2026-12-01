# 11 — Open Questions and Research Backlog

## UCP architecture

- Which exact UCP release is the target?
- Does catalog search's operation-specific extension composition support the proposed request and product-response fields?
- Is a separate discovery provider best modelled as a UCP business, a service, a capability, or an external platform integration?
- Is there an existing proposal or extension in UCP that overlaps product capability discovery?
- Which catalogue transports are supported in the target release?

## Product semantics

- Which existing product identifier schemes are available in the first category?
- Which vocabulary should be reused for units and categories?
- How should capability vocabularies be governed and versioned?
- Which backpack capabilities need subtypes or qualifiers?
- How can product-specific test standards be represented?

## Federation

- Who operates the merchant directory?
- How does a merchant opt in and revoke participation?
- What data can a coordinator cache and for how long?
- Can the agent fan out directly instead?
- How are rate limits and merchant costs handled?
- How is cross-border/market-specific availability handled?

## Matching and evidence

- What constitutes a full functional match?
- Which requirements are hard constraints?
- Should unknown required features exclude a product or return it as needs-verification?
- How should evidence hierarchy be defined without overclaiming universal truth?
- How should confidence be calibrated?
- Who handles disputes and corrections?

## Governance

- Who maintains the core capability vocabulary?
- How do vendor extensions graduate to a community proposal?
- What are namespace and schema-hosting requirements in the current UCP release?
- What licensing terms apply to contributed schemas and vocabulary?
