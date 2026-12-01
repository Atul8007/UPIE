# 01 — Problem Definition

## 1. User scenario

A shopper sees a Ducati backpack and wants another backpack with similar useful functionality. The shopper is not necessarily loyal to Ducati and does not require an identical appearance. They may require helmet-carrying capability and water protection, prefer a laptop compartment and expandable storage, and have a budget constraint.

The shopper currently has to:

1. Identify the relevant features of the reference product.
2. Search several marketplaces and brand websites.
3. Translate between inconsistent feature terminology.
4. Open product listings and manuals individually.
5. Determine whether each product actually satisfies the requirements.
6. Resolve contradictory or missing specifications.
7. Compare prices and availability, then revalidate before purchase.

This is a high-friction research task.

## 2. Root causes

### 2.1 Catalogue-local search

A merchant's search is normally scoped to its own catalogue. A query against one merchant is not a universal query across the web.

### 2.2 Heterogeneous product representation

Merchants use different schemas, attribute names, taxonomies, units, levels of detail, and terminology.

### 2.3 Ambiguous semantics

Similar words may represent different technical claims. For example, waterproof, water-resistant, and water-repellent should not be normalized into one unqualified boolean.

### 2.4 Identity and similarity are different

The same GTIN/model can identify the same product across sellers; visual or semantic similarity does not establish identity. Functional substitutability is a separate relationship.

### 2.5 Evidence is uneven

A seller description, manufacturer manual, certification, independent test, and AI visual inference have different evidential strength. Systems often fail to preserve this distinction.

### 2.6 Missing data is common

An absent attribute does not mean the feature is absent. It also does not mean the feature is present. Unknown must be represented explicitly.

### 2.7 Cross-merchant aggregation is not automatic

Even if each merchant supports catalogue search, another component must know which merchants participate, obtain permission, query them, handle failures, merge results, and attribute each result.

## 3. Design problem statement

Independent commerce systems maintain different product representations, attribute structures, and discovery mechanisms. Consequently, AI agents cannot consistently interpret product capabilities, express functional requirements, and identify suitable alternatives across merchant boundaries.

**Design challenge:** Define a UCP-compatible interoperable mechanism for representing product capabilities, expressing functional discovery intent, coordinating discovery across participating merchant catalogues, and returning evidence-backed product comparisons without requiring a universal product database or replacing merchant-owned catalogues.

## 4. Scope

### In scope

- Product capability representation.
- Category-specific attribute vocabulary and units.
- Reference-product and requirement-based discovery intent.
- Functional-equivalence and substitution semantics.
- Evidence and provenance representation.
- Merchant participation and cross-merchant coordination.
- UCP extension/capability/service design.
- Compatibility, security, conformance, and fallback.

### Out of scope for initial prototype

- All e-commerce categories.
- A universal product registry.
- Production-scale web crawling.
- Purchase execution beyond existing UCP checkout flows.
- Guaranteeing product performance or quality.
- Mandating a single AI model or matching algorithm.

## 5. Users and stakeholders

- Shopper: expresses intent and evaluates alternatives.
- AI platform/agent: interprets user intent and invokes discovery.
- Merchant: owns product catalogue and claims.
- Discovery provider (if selected): coordinates queries across participating merchants.
- Vocabulary/schema steward: maintains category semantics and identifiers.
- Standards maintainers: evaluate compatibility and governance.

## 6. Core requirements

- R1: A product capability has a stable identifier, typed value, unit/qualifier where needed, and category context.
- R2: A discovery request distinguishes required, preferred, and excluded constraints.
- R3: A result distinguishes exact identity, variant, functional equivalent, substitute, partial match, and visual similarity.
- R4: Every capability claim can carry provenance and verification status.
- R5: Unknown, not applicable, absent, and contradicted are distinct states.
- R6: Results identify merchant and merchant product/variant identifiers.
- R7: Cross-merchant federation is explicit; no implicit universal directory is assumed.
- R8: Unsupported extensions degrade gracefully to existing search.
- R9: Current transactional price and availability are revalidated through merchant/checkout before purchase.
- R10: Protocol contracts remain algorithm-neutral where possible.
