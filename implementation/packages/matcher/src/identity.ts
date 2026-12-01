import type { DiscoveryResult } from "@upie/capability-model";

const GLOBAL_BARCODE_TYPES = new Set(["GTIN", "EAN", "UPC", "ISBN", "JAN"]);

/**
 * Groups offers across independent merchants ONLY when corroborated by global
 * barcode identifiers (GTIN/EAN/UPC/ISBN/JAN). Never overwrites merchant_id,
 * product_id, or variant_id.
 */
export function assignIdentityClusters(results: DiscoveryResult[]): DiscoveryResult[] {
  const barcodeToCluster = new Map<string, string>();
  let nextCluster = 1;

  return results.map((res) => {
    const barcodes = res.product.barcodes ?? [];
    const globalCodes = barcodes
      .filter((b) => GLOBAL_BARCODE_TYPES.has(b.type.toUpperCase()) && b.value.trim().length >= 8)
      .map((b) => `${b.type.toUpperCase()}:${b.value.trim()}`);

    if (globalCodes.length === 0) {
      return res;
    }

    let clusterId: string | undefined;
    for (const code of globalCodes) {
      const existing = barcodeToCluster.get(code);
      if (existing) {
        clusterId = existing;
        break;
      }
    }

    if (!clusterId) {
      clusterId = `cluster-${nextCluster++}`;
    }
    for (const code of globalCodes) {
      barcodeToCluster.set(code, clusterId);
    }

    return {
      ...res,
      identity_cluster_id: clusterId,
    };
  });
}

