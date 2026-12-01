import {
  BACKPACK_CAPABILITY_VOCABULARY,
  convertMeasure,
  convertNumericWithUnit,
  type AssessmentStatus,
  type CapabilityAssertion,
  type DiscoveryIntent,
  type DiscoveryResult,
  type EvidenceRecord,
  type EvidenceSourceType,
  type EvidenceTierFilter,
  type FeatureAssessment,
  type RelationshipType,
  type Requirement,
  type UcpProduct,
  type UcpVariant,
} from "@upie/capability-model";
import { inspectAndSanitizeUntrustedText } from "./sanitizer.ts";

const EVIDENCE_SOURCE_RANK: Record<EvidenceSourceType, number> = {
  certification: 4,
  independent_test: 4,
  manufacturer_document: 3,
  merchant_listing: 2,
  seller_claim: 2,
  customer_report: 1,
  visual_inference: 1,
  model_extraction: 1,
  other: 1,
};

function requiredTierRank(tier: EvidenceTierFilter | undefined): number {
  switch (tier) {
    case "independent_or_certified":
      return 4;
    case "manufacturer_document":
      return 3;
    case "merchant_listing":
      return 2;
    default:
      return 0;
  }
}

export interface MatchCandidateInput {
  merchant_id: string;
  merchant_name?: string;
  profile_uri?: string;
  extension_negotiated: boolean;
  fallback: boolean;
  product: UcpProduct;
  variant: UcpVariant;
  observed_at: string;
  brand?: string;
  /** Optional raw attributes normalized from metadata when not natively asserted. */
  fallback_assertions?: CapabilityAssertion[];
  fallback_evidence?: EvidenceRecord[];
  stale?: boolean;
}

const RELATIONSHIP_ORDER: Record<RelationshipType, number> = {
  exact_identity: 8,
  same_model_variant: 7,
  functional_equivalent: 6,
  functional_substitute: 5,
  partial_match: 4,
  visual_similarity: 3,
  category_match: 2,
  unclassified: 1,
};

function compareRequirementValue(
  req: Requirement,
  assertion: CapabilityAssertion
): { matched: boolean; explanation: string } {
  const op = req.operator ?? "equals";

  // Numeric comparison with UN/CEFACT Rec20 unit conversion when applicable
  const targetDef = BACKPACK_CAPABILITY_VOCABULARY[req.capability_id];
  const reqUnit = req.unit ?? targetDef?.canonical_unit;

  let actualVal = assertion.value;
  if (assertion.measure && reqUnit) {
    const converted = convertMeasure(assertion.measure, reqUnit);
    if (converted !== null) {
      actualVal = converted;
    }
  } else if (
    typeof assertion.value === "number" &&
    typeof assertion.qualifiers?.unit === "string" &&
    reqUnit
  ) {
    const converted = convertNumericWithUnit(
      assertion.value,
      assertion.qualifiers.unit,
      reqUnit
    );
    if (converted !== null) {
      actualVal = converted;
    }
  }

  switch (op) {
    case "equals": {
      const ok = actualVal === req.value;
      return {
        matched: ok,
        explanation: ok
          ? `Asserted value (${String(actualVal)}) equals required (${String(req.value)}).`
          : `Asserted value (${String(actualVal)}) does not equal (${String(req.value)}).`,
      };
    }
    case "not_equals": {
      const ok = actualVal !== req.value;
      return {
        matched: ok,
        explanation: ok
          ? `Asserted value (${String(actualVal)}) satisfies not_equals (${String(req.value)}).`
          : `Asserted value (${String(actualVal)}) violates not_equals (${String(req.value)}).`,
      };
    }
    case "in": {
      const list = Array.isArray(req.value) ? req.value : [req.value];
      const ok = list.includes(actualVal);
      return {
        matched: ok,
        explanation: ok
          ? `Asserted value '${String(actualVal)}' is in allowed set [${list.join(", ")}].`
          : `Asserted value '${String(actualVal)}' is not in [${list.join(", ")}].`,
      };
    }
    case "contains": {
      const ok = Array.isArray(actualVal)
        ? actualVal.includes(req.value)
        : typeof actualVal === "string" && typeof req.value === "string"
        ? actualVal.toLowerCase().includes(req.value.toLowerCase())
        : false;
      return {
        matched: ok,
        explanation: ok
          ? `Asserted value contains '${String(req.value)}'.`
          : `Asserted value does not contain '${String(req.value)}'.`,
      };
    }
    case "greater_than":
    case "greater_than_or_equal":
    case "less_than":
    case "less_than_or_equal": {
      if (typeof actualVal !== "number" || typeof req.value !== "number") {
        return { matched: false, explanation: "Non-numeric value for numeric comparison." };
      }
      const ok =
        op === "greater_than"
          ? actualVal > req.value
          : op === "greater_than_or_equal"
          ? actualVal >= req.value
          : op === "less_than"
          ? actualVal < req.value
          : actualVal <= req.value;
      return {
        matched: ok,
        explanation: `${actualVal}${reqUnit ? ` ${reqUnit}` : ""} ${op.replace(/_/g, " ")} ${req.value}${reqUnit ? ` ${reqUnit}` : ""}: ${ok ? "pass" : "fail"}.`,
      };
    }
    case "range": {
      const rangeVal = req.value as { min?: number; max?: number } | undefined;
      if (typeof actualVal !== "number" || !rangeVal) {
        return { matched: false, explanation: "Invalid range comparison operands." };
      }
      const minOk = rangeVal.min === undefined || actualVal >= rangeVal.min;
      const maxOk = rangeVal.max === undefined || actualVal <= rangeVal.max;
      const ok = minOk && maxOk;
      return {
        matched: ok,
        explanation: `Value ${actualVal} within [${rangeVal.min ?? "-inf"}, ${rangeVal.max ?? "+inf"}]: ${ok ? "pass" : "fail"}.`,
      };
    }
    default:
      return { matched: false, explanation: `Unsupported operator: ${String(op)}` };
  }
}

/**
 * Resolves effective assertions for a specific variant:
 * Variant-level assertions override product-level assertions for the same capability_id.
 * Also detects conflicting evidence within a capability's attached evidence records.
 */
function resolveEffectiveAssertions(
  product: UcpProduct,
  variant: UcpVariant,
  fallbackAssertions?: CapabilityAssertion[],
  fallbackEvidence?: EvidenceRecord[]
): {
  assertionMap: Map<string, CapabilityAssertion>;
  evidenceMap: Map<string, EvidenceRecord>;
  scopeWarnings: Map<string, string>;
} {
  const evidenceMap = new Map<string, EvidenceRecord>();
  for (const ev of [
    ...(product.evidence ?? []),
    ...(variant.evidence ?? []),
    ...(fallbackEvidence ?? []),
  ]) {
    evidenceMap.set(ev.evidence_id, ev);
  }

  const assertionMap = new Map<string, CapabilityAssertion>();
  const scopeWarnings = new Map<string, string>();

  const register = (a: CapabilityAssertion, sourceLevel: "product" | "variant" | "fallback") => {
    for (const inlineEv of a.evidence ?? []) {
      evidenceMap.set(inlineEv.evidence_id, inlineEv);
    }

    // Check if multiple evidence records on this assertion have different claim_values or disputed status
    const evIds = a.evidence_ids ?? (a.evidence?.map((e) => e.evidence_id) ?? []);
    const linkedEvidence = evIds
      .map((id) => evidenceMap.get(id))
      .filter((e): e is EvidenceRecord => Boolean(e));

    const hasDisputed = linkedEvidence.some(
      (e) => e.status === "disputed" || e.dispute_status === "open"
    );
    const allRevokedOrExpired =
      linkedEvidence.length > 0 &&
      linkedEvidence.every(
        (e) => e.revoked === true || e.status === "revoked" || e.status === "expired"
      );
    const activeEvidence = linkedEvidence.filter(
      (e) => e.revoked !== true && e.status !== "revoked" && e.status !== "expired"
    );
    const distinctClaims = new Set(
      activeEvidence
        .map((e) => e.claim_value)
        .filter((v) => v !== undefined)
        .map((v) => JSON.stringify(v))
    );

    if (hasDisputed || distinctClaims.size > 1) {
      assertionMap.set(a.capability_id, {
        ...a,
        state: "conflicted",
      });
      return;
    }

    if (allRevokedOrExpired) {
      scopeWarnings.set(
        a.capability_id,
        "All linked evidence records are expired or revoked; treating capability as unknown."
      );
      assertionMap.set(a.capability_id, {
        ...a,
        state: "unknown",
      });
      return;
    }

    // Variant scope check: if assertion comes from product level, verify evidence isn't purely generic_category
    if (
      sourceLevel === "product" &&
      linkedEvidence.length > 0 &&
      linkedEvidence.every((e) => e.scope === "generic_category")
    ) {
      scopeWarnings.set(
        a.capability_id,
        "Evidence has generic_category scope only and is not verified for this specific variant."
      );
      assertionMap.set(a.capability_id, {
        ...a,
        state: "unknown",
      });
      return;
    }

    assertionMap.set(a.capability_id, a);
  };

  for (const a of fallbackAssertions ?? []) register(a, "fallback");
  for (const a of product.capability_assertions ?? []) register(a, "product");
  for (const a of variant.capability_assertions ?? []) register(a, "variant");

  return { assertionMap, evidenceMap, scopeWarnings };
}

function checkBrandAndBudget(
  intent: DiscoveryIntent,
  candidate: MatchCandidateInput
): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const brand = (candidate.brand ?? (candidate.product.metadata?.brand as string | undefined) ?? "").trim();

  if (intent.brand_policy === "same_brand_only" && intent.reference_product?.brand) {
    if (brand.toLowerCase() !== intent.reference_product.brand.toLowerCase()) {
      reasons.push(`brand '${brand || "unknown"}' != required '${intent.reference_product.brand}'`);
    }
  } else if (intent.brand_policy === "allowlist" && intent.brand_allowlist?.length) {
    const allowed = intent.brand_allowlist.map((b) => b.toLowerCase());
    if (!allowed.includes(brand.toLowerCase())) {
      reasons.push(`brand '${brand || "unknown"}' not in allowlist`);
    }
  } else if (intent.brand_policy === "denylist" && intent.brand_denylist?.length) {
    const denied = intent.brand_denylist.map((b) => b.toLowerCase());
    if (denied.includes(brand.toLowerCase())) {
      reasons.push(`brand '${brand}' is in denylist`);
    }
  }

  if (intent.budget) {
    const price = candidate.variant.price;
    if (price.currency !== intent.budget.currency) {
      reasons.push(`currency mismatch (${price.currency} != ${intent.budget.currency})`);
    } else if (price.amount > intent.budget.maximum_amount) {
      reasons.push(`price ${price.amount} exceeds budget ${intent.budget.maximum_amount}`);
    }
  }

  return { ok: reasons.length === 0, reasons };
}

function isExactReferenceMatch(
  intent: DiscoveryIntent,
  candidate: MatchCandidateInput
): "exact_identity" | "same_model_variant" | null {
  const ref = intent.reference_product;
  if (!ref) return null;

  const barcodes = candidate.variant.barcodes ?? [];
  if (ref.gtin && barcodes.some((b) => b.value === ref.gtin)) {
    return "exact_identity";
  }

  const brand = (candidate.brand ?? (candidate.product.metadata?.brand as string | undefined) ?? "").toLowerCase();
  const model = (candidate.product.metadata?.model as string | undefined)?.toLowerCase();
  if (ref.brand && ref.model && brand === ref.brand.toLowerCase() && model === ref.model.toLowerCase()) {
    if (ref.variant_id && candidate.variant.id !== ref.variant_id) {
      return "same_model_variant";
    }
    return "exact_identity";
  }

  return null;
}

export function evaluateCandidate(
  intent: DiscoveryIntent,
  candidate: MatchCandidateInput
): DiscoveryResult {
  // Inspect untrusted text strictly for security auditing (never executes or alters match)
  const titleAudit = inspectAndSanitizeUntrustedText(candidate.product.title);
  const descAudit = inspectAndSanitizeUntrustedText(candidate.product.description?.plain ?? "");

  // Fallback path: merchant did NOT negotiate functional discovery extension
  if (candidate.fallback || !candidate.extension_negotiated) {
    const assessments: FeatureAssessment[] = [
      ...(intent.required_capabilities ?? []),
      ...(intent.preferred_capabilities ?? []),
    ].map((req) => ({
      capability_id: req.capability_id,
      importance: req.importance,
      status: "unknown",
      explanation:
        "Merchant did not negotiate functional discovery extension; standard catalog fallback cannot verify capability.",
      evidence_ids: [],
    }));

    return {
      merchant: {
        merchant_id: candidate.merchant_id,
        name: candidate.merchant_name,
        profile_uri: candidate.profile_uri,
        extension_negotiated: false,
      },
      product: {
        product_id: candidate.product.id,
        variant_id: candidate.variant.id,
        title: titleAudit.sanitized,
        brand: candidate.brand ?? (candidate.product.metadata?.brand as string | undefined),
        barcodes: candidate.variant.barcodes,
        product_uri: candidate.product.url,
        price: {
          amount: candidate.variant.price.amount,
          currency: candidate.variant.price.currency,
          observed_at: candidate.observed_at,
        },
        availability: candidate.variant.availability,
      },
      relationship: "unclassified",
      fallback: true,
      feature_assessments: assessments,
      unmet_requirements: [],
      unknown_requirements: (intent.required_capabilities ?? []).map((r) => r.capability_id),
      conflicted_requirements: [],
      evidence: [],
      freshness: {
        observed_at: candidate.observed_at,
        stale: candidate.stale ?? false,
        revalidate_via: "dev.ucp.shopping.catalog.lookup",
      },
      observed_at: candidate.observed_at,
    };
  }

  const { assertionMap, evidenceMap, scopeWarnings } = resolveEffectiveAssertions(
    candidate.product,
    candidate.variant,
    candidate.fallback_assertions,
    candidate.fallback_evidence
  );

  const featureAssessments: FeatureAssessment[] = [];
  const unmetRequirements: string[] = [];
  const unknownRequirements: string[] = [];
  const conflictedRequirements: string[] = [];
  const referencedEvidenceIds = new Set<string>();

  const assessList = (
    reqs: Requirement[],
    importanceOverride: "required" | "preferred" | "excluded"
  ) => {
    for (const req of reqs) {
      const importance = req.importance ?? importanceOverride;
      const assertion = assertionMap.get(req.capability_id);
      let status: AssessmentStatus = "unknown";
      let explanation = "";
      let evIds: string[] = [];

      if (!assertion || assertion.state === "unknown" || assertion.state === "not_provided") {
        status = "unknown";
        explanation =
          scopeWarnings.get(req.capability_id) ??
          "No reliable assertion provided for this capability (unknown is never treated as a match).";
      } else if (assertion.state === "conflicted") {
        status = "conflicted";
        explanation = "Conflicting or disputed evidence exists across sources; manual verification required.";
        evIds = assertion.evidence_ids ?? assertion.evidence?.map((e) => e.evidence_id) ?? [];
      } else if (assertion.state === "not_applicable") {
        status = "not_applicable";
        explanation = "Capability marked not applicable to this product.";
        evIds = assertion.evidence_ids ?? [];
      } else if (assertion.state === "explicitly_absent") {
        if (importance === "excluded") {
          status = "match";
          explanation = "Feature is explicitly absent as required by exclusion constraint.";
        } else {
          status = "no_match";
          explanation = "Feature is explicitly absent in product assertions.";
        }
        evIds = assertion.evidence_ids ?? [];
      } else {
        // state === "asserted"
        evIds = assertion.evidence_ids ?? assertion.evidence?.map((e) => e.evidence_id) ?? [];
        const minRank = requiredTierRank(intent.min_evidence_tier);
        const linkedEv = evIds
          .map((id) => evidenceMap.get(id))
          .filter((e): e is EvidenceRecord => Boolean(e))
          .filter((e) => e.revoked !== true && e.status !== "revoked" && e.status !== "expired");
        const bestRank = linkedEv.reduce(
          (max, ev) => Math.max(max, EVIDENCE_SOURCE_RANK[ev.source_type] ?? 0),
          0
        );

        if (minRank > 0 && bestRank < minRank) {
          status = "unknown";
          explanation = `Asserted value lacks required evidence tier (${intent.min_evidence_tier}; best available rank=${bestRank}).`;
        } else {
          const cmp = compareRequirementValue(req, assertion);
          if (importance === "excluded") {
            status = cmp.matched ? "no_match" : "match";
            explanation = cmp.matched
              ? `Excluded condition matched (${cmp.explanation}).`
              : `Excluded condition not present (${cmp.explanation}).`;
          } else {
            status = cmp.matched ? "match" : "no_match";
            explanation = cmp.explanation;
          }
        }
      }

      for (const id of evIds) referencedEvidenceIds.add(id);

      featureAssessments.push({
        capability_id: req.capability_id,
        importance,
        status,
        explanation,
        evidence_ids: evIds,
      });

      if (importance === "required" || importance === "excluded") {
        if (
          status === "no_match" ||
          (importance === "required" && status === "not_applicable")
        ) {
          unmetRequirements.push(req.capability_id);
        } else if (status === "unknown") {
          unknownRequirements.push(req.capability_id);
        } else if (status === "conflicted") {
          conflictedRequirements.push(req.capability_id);
        }
      }
    }
  };

  assessList(intent.required_capabilities ?? [], "required");
  assessList(intent.preferred_capabilities ?? [], "preferred");
  assessList(intent.excluded_constraints ?? [], "excluded");

  const policyCheck = checkBrandAndBudget(intent, candidate);
  if (!policyCheck.ok) {
    for (const reason of policyCheck.reasons) {
      unmetRequirements.push(reason);
    }
  }

  // Classify relationship deterministically
  const requiredList = [
    ...(intent.required_capabilities ?? []),
    ...(intent.excluded_constraints ?? []),
  ];
  const preferredList = intent.preferred_capabilities ?? [];

  const allHardPass =
    unmetRequirements.length === 0 &&
    unknownRequirements.length === 0 &&
    conflictedRequirements.length === 0;

  let relationship: RelationshipType;
  const exactRef = isExactReferenceMatch(intent, candidate);

  if (exactRef && allHardPass) {
    relationship = exactRef;
  } else if (allHardPass) {
    // Distinguish functional_equivalent vs functional_substitute:
    // If all hard requirements pass AND no preferred capabilities explicitly fail, equivalent;
    // otherwise functional_substitute (still meets all mandatory requirements!).
    const preferredFailed = featureAssessments.some(
      (fa) =>
        fa.importance === "preferred" &&
        (fa.status === "no_match" || fa.status === "conflicted")
    );
    relationship = preferredFailed ? "functional_substitute" : "functional_equivalent";
  } else if (unmetRequirements.length > 0) {
    // Check if any required feature matched at all; if none, visual/category similarity only
    const requiredMatches = featureAssessments.filter(
      (fa) => fa.importance === "required" && fa.status === "match"
    ).length;
    const preferredMatches = featureAssessments.filter(
      (fa) => fa.importance === "preferred" && fa.status === "match"
    ).length;
    if (requiredList.length > 0 && requiredMatches === 0 && preferredMatches === 0) {
      relationship = candidate.product.metadata?.visually_similar
        ? "visual_similarity"
        : "category_match";
    } else if (
      requiredList.length > 0 &&
      requiredMatches === 0 &&
      candidate.product.metadata?.visually_similar
    ) {
      relationship = "visual_similarity";
    } else {
      relationship = "partial_match";
    }
  } else {
    // Only unknowns or conflicts prevent full match
    relationship = "partial_match";
  }

  // Score calculation: hard constraints gate max score; preferred features rank within tier
  let score = 0;
  if (preferredList.length > 0) {
    const prefAssessments = featureAssessments.filter((fa) => fa.importance === "preferred");
    const prefMatches = prefAssessments.filter((fa) => fa.status === "match").length;
    score = Number((prefMatches / preferredList.length).toFixed(4));
  } else {
    score = allHardPass ? 1 : 0;
  }

  // Hard constraint gate: never let a high score mask failed/unknown mandatory constraints
  if (!allHardPass) {
    score = Number(Math.min(score * 0.5, 0.49).toFixed(4));
  }

  const evidenceList: EvidenceRecord[] = [];
  for (const id of referencedEvidenceIds) {
    const rec = evidenceMap.get(id);
    if (rec) evidenceList.push(rec);
  }

  // Audit note only; never alter match decision based on product prose
  void descAudit;

  return {
    merchant: {
      merchant_id: candidate.merchant_id,
      name: candidate.merchant_name,
      profile_uri: candidate.profile_uri,
      extension_negotiated: true,
    },
    product: {
      product_id: candidate.product.id,
      variant_id: candidate.variant.id,
      sku: candidate.variant.sku,
      title: titleAudit.sanitized,
      brand: candidate.brand ?? (candidate.product.metadata?.brand as string | undefined),
      barcodes: candidate.variant.barcodes,
      product_uri: candidate.product.url,
      price: {
        amount: candidate.variant.price.amount,
        currency: candidate.variant.price.currency,
        observed_at: candidate.observed_at,
      },
      availability: candidate.variant.availability,
    },
    relationship,
    fallback: false,
    feature_assessments: featureAssessments,
    unmet_requirements: unmetRequirements,
    unknown_requirements: unknownRequirements,
    conflicted_requirements: conflictedRequirements,
    evidence: evidenceList,
    match_score: score,
    score_method: "deterministic_hard_gate_plus_preferred_ratio",
    score_version: "1.0.0",
    freshness: {
      observed_at: candidate.observed_at,
      stale: candidate.stale ?? false,
      revalidate_via: "dev.ucp.shopping.catalog.lookup",
    },
    observed_at: candidate.observed_at,
  };
}

/**
 * Deterministic ranking & tie-breaking:
 * 1. Relationship tier (exact_identity > same_model_variant > functional_equivalent > functional_substitute > partial_match > visual_similarity > category_match > unclassified)
 * 2. match_score descending
 * 3. Price ascending (when same currency)
 * 4. merchant_id + product_id lexical order
 */
export function rankDiscoveryResults(results: DiscoveryResult[]): DiscoveryResult[] {
  return [...results].sort((a, b) => {
    const tierDiff = RELATIONSHIP_ORDER[b.relationship] - RELATIONSHIP_ORDER[a.relationship];
    if (tierDiff !== 0) return tierDiff;

    const scoreDiff = (b.match_score ?? 0) - (a.match_score ?? 0);
    if (Math.abs(scoreDiff) > 1e-6) return scoreDiff;

    const aPrice = a.product.price?.amount ?? Number.MAX_SAFE_INTEGER;
    const bPrice = b.product.price?.amount ?? Number.MAX_SAFE_INTEGER;
    if (aPrice !== bPrice) return aPrice - bPrice;

    return `${a.merchant.merchant_id}:${a.product.product_id}`.localeCompare(
      `${b.merchant.merchant_id}:${b.product.product_id}`
    );
  });
}
