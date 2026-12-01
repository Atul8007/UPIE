import type { DiscoveryResult, UcpBarcode } from "@upie/capability-model";

const GS1_TYPES = new Set(["GTIN", "EAN", "UPC", "JAN"]);

/**
 * Validates GS1 check digit for GTIN-8, UPC-A (12), EAN-13 (13), or GTIN-14 (14).
 */
export function verifyGs1CheckDigit(raw: string): boolean {
  const digits = raw.trim();
  if (!/^\d+$/.test(digits)) return false;
  if (![8, 12, 13, 14].includes(digits.length)) return false;

  const checkDigit = Number(digits[digits.length - 1]);
  let sum = 0;
  // Walk right-to-left excluding check digit; odd positions (1-based) multiply by 3
  let posFromRight = 1;
  for (let i = digits.length - 2; i >= 0; i--) {
    const d = Number(digits[i]);
    sum += posFromRight % 2 === 1 ? d * 3 : d;
    posFromRight++;
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === checkDigit;
}

export function validateBarcodes(barcodes: UcpBarcode[] | undefined): {
  validated: UcpBarcode[];
  validGlobalKeys: string[];
  warnings: string[];
} {
  if (!barcodes || barcodes.length === 0) {
    return { validated: [], validGlobalKeys: [], warnings: [] };
  }

  const validated: UcpBarcode[] = [];
  const validGlobalKeys: string[] = [];
  const warnings: string[] = [];

  for (const b of barcodes) {
    const upperType = b.type.toUpperCase();
    const val = b.value.trim();
    if (GS1_TYPES.has(upperType)) {
      const ok = verifyGs1CheckDigit(val);
      validated.push({ ...b, type: upperType, value: val, check_digit_valid: ok });
      if (ok) {
        // Normalize 12-digit UPC / 13-digit EAN to canonical 14-digit GTIN key
        const canonical14 = val.padStart(14, "0");
        validGlobalKeys.push(`GTIN14:${canonical14}`);
      } else {
        warnings.push(`Invalid GS1 check digit for ${upperType}:${val}; excluded from clustering.`);
      }
    } else {
      validated.push(b);
    }
  }

  return { validated, validGlobalKeys, warnings };
}

/**
 * Groups offers across independent merchants ONLY when corroborated by valid GS1
 * barcode identifiers with passing check digits. Never clusters by merchant SKU
 * and never overwrites merchant_id, product_id, or variant_id.
 */
export function assignIdentityClusters(results: DiscoveryResult[]): DiscoveryResult[] {
  const keyToCluster = new Map<string, { clusterId: string; titleHint?: string }>();
  let nextCluster = 1;

  return results.map((res) => {
    const { validated, validGlobalKeys, warnings } = validateBarcodes(res.product.barcodes);
    const updatedProduct = res.product.barcodes
      ? { ...res.product, barcodes: validated }
      : res.product;

    if (validGlobalKeys.length === 0) {
      return {
        ...res,
        product: updatedProduct,
        identity_level: "unverified",
        ...(warnings.length > 0 ? { identity_warnings: warnings } : {}),
      };
    }

    let clusterId: string | undefined;
    for (const key of validGlobalKeys) {
      const existing = keyToCluster.get(key);
      if (existing) {
        clusterId = existing.clusterId;
        break;
      }
    }

    if (!clusterId) {
      clusterId = `cluster-${nextCluster++}`;
    }
    for (const key of validGlobalKeys) {
      keyToCluster.set(key, { clusterId, titleHint: res.product.title });
    }

    return {
      ...res,
      product: updatedProduct,
      identity_cluster_id: clusterId,
      identity_level: "exact_variant",
      ...(warnings.length > 0 ? { identity_warnings: warnings } : {}),
    };
  });
}
