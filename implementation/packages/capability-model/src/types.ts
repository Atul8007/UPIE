/**
 * Core domain and UCP-aligned protocol types for UPIE (Universal Product Intelligence Engine).
 * NON-NORMATIVE research prototype types.
 */

export const EXTENSION_NAMESPACE = "io.github.atul8007.shopping.functional_discovery";
export const EXTENSION_VERSION = "2026-12-01";
export const EXTENSION_SCHEMA_URL =
  "https://atul8007.github.io/UPIE/schemas/io.github.atul8007.shopping.functional_discovery.json";

export type SemanticState =
  | "asserted"
  | "explicitly_absent"
  | "unknown"
  | "not_applicable"
  | "not_provided"
  | "conflicted";

export type EvidenceSourceType =
  | "certification"
  | "independent_test"
  | "manufacturer_document"
  | "merchant_listing"
  | "seller_claim"
  | "customer_report"
  | "visual_inference"
  | "model_extraction"
  | "other";

export type EvidenceDocumentType =
  | "lab_certificate"
  | "manufacturer_datasheet"
  | "user_manual"
  | "merchant_catalog_entry"
  | "marketplace_listing"
  | "user_review"
  | "model_output"
  | "other";

export type EvidenceStatus =
  | "unverified"
  | "source_attributed"
  | "independently_verified"
  | "expired"
  | "disputed"
  | "revoked";

export type EvidenceScope =
  | "exact_variant"
  | "exact_model"
  | "product_family"
  | "batch"
  | "generic_category";

export type DisputeStatus =
  | "none"
  | "open"
  | "resolved_confirmed"
  | "resolved_rejected";

export type EvidenceTierFilter =
  | "any"
  | "merchant_listing"
  | "manufacturer_document"
  | "independent_or_certified";

export interface EvidenceRecord {
  evidence_id: string;
  source_type: EvidenceSourceType;
  document_type?: EvidenceDocumentType;
  source_uri?: string;
  content_hash?: string;
  publisher?: string;
  verifier_id?: string;
  verifier_name?: string;
  claim_value?: unknown;
  test_standard?: string;
  test_conditions?: string;
  observed_at?: string;
  verified_at?: string;
  valid_until?: string;
  verification_method?: string;
  status: EvidenceStatus;
  revoked?: boolean;
  revocation_reason?: string;
  dispute_status?: DisputeStatus;
  scope?: EvidenceScope;
  notes?: string;
}

/** UCP common/types/measure.json compatible structure (UN/CEFACT Rec20). */
export interface UcpMeasure {
  value: number;
  unit: string;
  scale?: number;
  display_text: string;
}

/** UCP common/types/price.json compatible structure (minor units). */
export interface UcpPrice {
  amount: number;
  currency: string;
  observed_at?: string;
}

export interface UcpBarcode {
  type: "UPC" | "EAN" | "ISBN" | "GTIN" | "JAN" | string;
  value: string;
  check_digit_valid?: boolean;
}

export interface CapabilityAssertion {
  capability_id: string;
  state: SemanticState;
  value?: unknown;
  measure?: UcpMeasure;
  qualifiers?: Record<string, unknown>;
  source_value?: string;
  evidence_ids?: string[];
  evidence?: EvidenceRecord[];
  vocabulary_version?: string;
}

export type RequirementOperator =
  | "equals"
  | "not_equals"
  | "greater_than"
  | "greater_than_or_equal"
  | "less_than"
  | "less_than_or_equal"
  | "contains"
  | "in"
  | "range";

export interface Requirement {
  capability_id: string;
  importance: "required" | "preferred" | "excluded";
  operator?: RequirementOperator;
  value?: unknown;
  unit?: string;
  qualifiers?: Record<string, unknown>;
}

export interface ReferenceProduct {
  brand?: string;
  model?: string;
  gtin?: string;
  mpn?: string;
  product_uri?: string;
  merchant_id?: string;
  product_id?: string;
  variant_id?: string;
  category?: string;
  [key: string]: unknown;
}

export interface DiscoveryIntent {
  category: string;
  reference_product?: ReferenceProduct;
  required_capabilities?: Requirement[];
  preferred_capabilities?: Requirement[];
  excluded_constraints?: Requirement[];
  brand_policy?: "any" | "same_brand_only" | "allowlist" | "denylist";
  brand_allowlist?: string[];
  brand_denylist?: string[];
  min_evidence_tier?: EvidenceTierFilter;
  budget?: {
    currency: string;
    maximum_amount: number;
  };
  condition?: "new" | "used" | "refurbished" | "any";
  market?: string;
  limit?: number;
}

export type RelationshipType =
  | "exact_identity"
  | "same_model_variant"
  | "functional_equivalent"
  | "functional_substitute"
  | "partial_match"
  | "visual_similarity"
  | "category_match"
  | "unclassified";

export type AssessmentStatus =
  | "match"
  | "no_match"
  | "unknown"
  | "conflicted"
  | "not_applicable";

export interface FeatureAssessment {
  capability_id: string;
  importance?: "required" | "preferred" | "excluded";
  status: AssessmentStatus;
  explanation?: string;
  evidence_ids?: string[];
}

export interface DiscoveryResult {
  merchant: {
    merchant_id: string;
    name?: string;
    domain?: string;
    profile_uri?: string;
    extension_negotiated?: boolean;
  };
  product: {
    product_id: string;
    variant_id?: string;
    sku?: string;
    title?: string;
    brand?: string;
    barcodes?: UcpBarcode[];
    product_uri?: string;
    price?: UcpPrice;
    availability?: {
      available?: boolean;
      status?: string;
    };
  };
  identity_cluster_id?: string;
  identity_level?: "exact_variant" | "model_family" | "unverified";
  identity_warnings?: string[];
  relationship: RelationshipType;
  fallback?: boolean;
  feature_assessments: FeatureAssessment[];
  unmet_requirements?: string[];
  unknown_requirements?: string[];
  conflicted_requirements?: string[];
  evidence?: EvidenceRecord[];
  match_score?: number;
  score_method?: string;
  score_version?: string;
  freshness?: {
    observed_at?: string;
    stale?: boolean;
    revalidate_via?: string;
  };
  observed_at?: string;
}

export interface UcpVariant {
  id: string;
  sku?: string;
  barcodes?: UcpBarcode[];
  handle?: string;
  title: string;
  description: { plain?: string; html?: string };
  url?: string;
  price: UcpPrice;
  availability?: { available?: boolean; status?: string };
  options?: Array<{ name: string; label: string }>;
  tags?: string[];
  metadata?: Record<string, unknown>;
  seller?: { name?: string; links?: Array<{ type: string; url: string }> };
  capability_assertions?: CapabilityAssertion[];
  evidence?: EvidenceRecord[];
  capability_vocabulary_version?: string;
}

export interface UcpProduct {
  id: string;
  handle?: string;
  title: string;
  description: { plain?: string; html?: string };
  url?: string;
  categories?: Array<{ value: string; taxonomy?: string }>;
  price_range: { min: UcpPrice; max: UcpPrice };
  variants: UcpVariant[];
  tags?: string[];
  metadata?: Record<string, unknown>;
  capability_assertions?: CapabilityAssertion[];
  evidence?: EvidenceRecord[];
  capability_vocabulary_version?: string;
}
