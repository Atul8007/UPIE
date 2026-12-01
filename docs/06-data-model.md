# 06 — Product Capability and Evidence Data Model

## Design goals

- Category-specific, extensible capability definitions (`io.github.atul8007.vocab.backpack@2026-12-01`).
- Typed values aligned with UCP `common/types/measure.json` & `unit.json` (UN/CEFACT Rec20 units + integer `scale`) and `common/types/price.json` (`amount` minor units + ISO 4217 `currency`).
- Preserve original merchant terms and values (`source_value`).
- Distinguish `asserted`, `explicitly_absent`, `unknown`, `not_applicable`, `not_provided`, and `conflicted`.
- Preserve evidence provenance (`source_type`, `status`, `scope`, `observed_at`, `claim_value`).
- Avoid treating AI extraction as verification.

## Core entities

### Product reference
- `merchant_id`, `product_id`, `variant_id`
- `barcodes[]` (`GTIN`, `EAN`, `UPC`, `ISBN`, `JAN` — aligned with UCP `variant.barcodes`)
- `brand`, `model`, `category`
- `identity_cluster_id`: optional cluster ID assigned only when corroborated by global barcode evidence; never replaces merchant identifiers.

### Capability assertion (`schemas/draft-product-capability.schema.json`)
- `capability_id`: stable, vocabulary-scoped identifier.
- `state`: `asserted` | `explicitly_absent` | `unknown` | `not_applicable` | `not_provided` | `conflicted`.
- `value`: typed value (boolean, number, string, enum, array).
- `measure`: optional UCP-aligned `{ value, unit (UN/CEFACT Rec20), scale, display_text }`.
- `qualifiers`: conditions, rating (`IPX6`), test standard, etc.
- `source_value`: original merchant wording/value.
- `evidence_ids[]` / `evidence[]`: supporting provenance records.
- `vocabulary_version`: `YYYY-MM-DD`.

### Evidence record (`schemas/draft-evidence.schema.json`)
- `evidence_id`
- `source_type`: `manufacturer_document`, `certification`, `independent_test`, `merchant_listing`, `seller_claim`, `customer_report`, `visual_inference`, `model_extraction`, `other`.
- `source_uri`, `publisher`, `claim_value`
- `observed_at`, `valid_until`, `verification_method`
- `status`: `unverified`, `source_attributed`, `independently_verified`, `expired`, `disputed`
- `scope`: `exact_variant`, `exact_model`, `product_family`, `batch`, `generic_category`

### Discovery intent (`schemas/draft-discovery-intent.schema.json`)
- `category`, optional `reference_product`
- `required_capabilities[]`, `preferred_capabilities[]`, `excluded_constraints[]`
- `budget` (`currency`, `maximum_amount` in minor units)
- `brand_policy` (`any`, `same_brand_only`, `allowlist`, `denylist`), `condition`, `market`, `limit`

### Discovery result (`schemas/draft-discovery-result.schema.json`)
- `merchant` (`merchant_id`, `name`, `profile_uri`, `extension_negotiated`)
- `product` (`product_id`, `variant_id`, `title`, `brand`, `barcodes[]`, `product_uri`, `price`, `availability`)
- `relationship`: `exact_identity`, `same_model_variant`, `functional_equivalent`, `functional_substitute`, `partial_match`, `visual_similarity`, `category_match`, `unclassified`
- `fallback`: boolean (`true` for standard UCP fallback without functional extension)
- `feature_assessments[]`, `unmet_requirements[]`, `unknown_requirements[]`, `conflicted_requirements[]`
- `evidence[]`, `match_score`, `score_method`, `freshness`, `observed_at`

## Initial backpack capability vocabulary (`io.github.atul8007.vocab.backpack@2026-12-01`)

Implemented in `implementation/packages/capability-model/src/vocabulary.ts`:
- `backpack.helmet_carry.method` (`integrated_compartment`, `external_holder`, `external_net`, `compatible_accessory`, `none`)
- `backpack.water_protection.level` (`waterproof`, `water_resistant`, `rain_resistant`, `water_repellent`, `none`)
- `backpack.laptop_compartment.present` (`boolean`)
- `backpack.laptop_compartment.max_device_size` (`INH` / converted from `CMT`/`MMT`)
- `backpack.capacity.litres` (`LTR` / converted from `MLT`)
- `backpack.expandable.present` (`boolean`)
- `backpack.material.primary` (`string`)
- `backpack.weight.grams` (`GRM` / converted from `KGM`)
- `backpack.hydration_compatible.present` (`boolean`)
- `backpack.aerodynamic_shell.present` (`boolean`)
- `backpack.reflective_elements.present` (`boolean`)
- `backpack.condition` (`new`, `used`, `refurbished`)

## Matching & semantic invariants

- Hard constraints (`required_capabilities`, `excluded_constraints`) are eligibility gates; failed items have `match_score` capped below `0.5` and cannot receive `functional_equivalent` / `functional_substitute`.
- `unknown` is never converted to `true` or `false` and never passes a mandatory requirement.
- Disputed or disagreeing `claim_value` entries across evidence records resolve to `conflicted` with no silent winner.
- Variant-level assertions override product-level assertions for that variant; `generic_category`-scoped evidence cannot verify a specific variant.
- Visual similarity alone never establishes functional equivalence.
