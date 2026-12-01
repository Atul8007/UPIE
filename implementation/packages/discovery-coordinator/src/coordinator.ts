import http from "node:http";
import type { AddressInfo } from "node:net";
import type {
  DiscoveryIntent,
  DiscoveryResult,
  UcpProduct,
} from "@upie/capability-model";
import {
  assignIdentityClusters,
  evaluateCandidate,
  rankDiscoveryResults,
} from "@upie/matcher";
import {
  computeCapabilityIntersection,
  formatUcpAgentHeader,
  safeFetchJson,
  selectProtocolVersion,
  UcpSchemaValidator,
  type ExtensionRequires,
  type UcpProfile,
} from "@upie/ucp-client";

export interface RegisteredMerchant {
  merchant_id: string;
  name?: string;
  profile_uri: string;
  consented: boolean;
}

export interface MerchantQueryStatus {
  merchant_id: string;
  status: "ok" | "fallback" | "timeout" | "error" | "skipped_unconsented" | "rejected";
  extension_negotiated: boolean;
  result_count: number;
  latency_ms: number;
  message?: string;
}

export interface CoordinatorDiscoveryResponse {
  query_id: string;
  observed_at: string;
  coverage_disclosure: string;
  source_statuses: MerchantQueryStatus[];
  results: DiscoveryResult[];
  fallback_results: DiscoveryResult[];
  pagination: {
    total_count: number;
    returned_count: number;
    limit: number;
  };
}

const EXT_NAME = "com.example.shopping.functional_discovery";
const EXT_REQUIRES: Record<string, ExtensionRequires> = {
  [EXT_NAME]: {
    protocol: { min: "2026-08-25" },
    capabilities: {
      "dev.ucp.shopping.catalog.search": { min: "2026-08-25" },
      "dev.ucp.shopping.catalog.lookup": { min: "2026-08-25" },
    },
  },
};

export interface CoordinatorOptions {
  allowLocalhostHttp?: boolean;
  perMerchantTimeoutMs?: number;
  staleAfterSeconds?: number;
}

export class DiscoveryCoordinator {
  private readonly validator = new UcpSchemaValidator();
  private readonly merchants: RegisteredMerchant[] = [];
  private readonly options: Required<CoordinatorOptions>;
  private platformServer?: http.Server;
  private platformProfileUri = "https://platform.example.com/.well-known/ucp";

  constructor(options: CoordinatorOptions = {}) {
    this.options = {
      allowLocalhostHttp: options.allowLocalhostHttp ?? true,
      perMerchantTimeoutMs: options.perMerchantTimeoutMs ?? 1500,
      staleAfterSeconds: options.staleAfterSeconds ?? 300,
    };
  }

  registerMerchant(merchant: RegisteredMerchant): void {
    const idx = this.merchants.findIndex((m) => m.merchant_id === merchant.merchant_id);
    if (idx >= 0) this.merchants[idx] = merchant;
    else this.merchants.push(merchant);
  }

  buildPlatformProfile(baseUrl = "https://platform.example.com"): UcpProfile {
    return {
      ucp: {
        version: "2026-08-25",
        services: {
          "dev.ucp.shopping": [
            {
              version: "2026-08-25",
              spec: "https://ucp.dev/2026-08-25/specification/overview/",
              transport: "rest",
              schema: "https://ucp.dev/2026-08-25/services/shopping/rest.openapi.json",
              endpoint: `${baseUrl}/ucp`,
            },
          ],
        },
        capabilities: {
          "dev.ucp.shopping.catalog.search": [
            {
              version: "2026-08-25",
              spec: "https://ucp.dev/2026-08-25/specification/shopping/catalog/search",
              schema: "https://ucp.dev/2026-08-25/schemas/shopping/catalog_search.json",
            },
          ],
          "dev.ucp.shopping.catalog.lookup": [
            {
              version: "2026-08-25",
              spec: "https://ucp.dev/2026-08-25/specification/shopping/catalog/lookup",
              schema: "https://ucp.dev/2026-08-25/schemas/shopping/catalog_lookup.json",
            },
          ],
          [EXT_NAME]: [
            {
              version: "2026-12-01",
              extends: [
                "dev.ucp.shopping.catalog.search",
                "dev.ucp.shopping.catalog.lookup",
              ],
              spec: "https://example.com/specs/functional-discovery",
              schema: `https://example.com/schemas/${EXT_NAME}.json`,
            },
          ],
        },
        payment_handlers: {},
      },
    };
  }

  async startPlatformProfileHost(): Promise<string> {
    if (this.platformServer) return this.platformProfileUri;
    let baseUrl = "";
    this.platformServer = http.createServer((req, res) => {
      if (req.url === "/.well-known/ucp") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(this.buildPlatformProfile(baseUrl)));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => {
      this.platformServer!.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = this.platformServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    this.platformProfileUri = `${baseUrl}/.well-known/ucp`;
    return this.platformProfileUri;
  }

  async stop(): Promise<void> {
    if (!this.platformServer) return;
    await new Promise<void>((resolve, reject) => {
      this.platformServer!.close((err) => (err ? reject(err) : resolve()));
    });
    this.platformServer = undefined;
  }

  async discover(
    intent: DiscoveryIntent,
    options: { now?: Date } = {}
  ): Promise<CoordinatorDiscoveryResponse> {
    const intentCheck = this.validator.validateByRef(
      "https://example.com/schemas/draft-discovery-intent.schema.json",
      intent
    );
    if (!intentCheck.valid) {
      throw new Error(`Invalid discovery intent: ${intentCheck.errors.join("; ")}`);
    }

    const platformProfile = this.buildPlatformProfile();
    const nowDate = options.now ?? new Date();
    const observedAt = nowDate.toISOString();

    const perMerchantOutcomes = await Promise.all(
      this.merchants.map((m) => this.querySingleMerchant(m, intent, platformProfile, observedAt))
    );

    const allFunctional: DiscoveryResult[] = [];
    const allFallback: DiscoveryResult[] = [];
    const statuses: MerchantQueryStatus[] = [];

    for (const outcome of perMerchantOutcomes) {
      statuses.push(outcome.status);
      for (const r of outcome.results) {
        if (r.fallback) allFallback.push(r);
        else allFunctional.push(r);
      }
    }

    const clusteredFunctional = assignIdentityClusters(rankDiscoveryResults(allFunctional));
    const limit = intent.limit ?? 20;
    const limitedFunctional = clusteredFunctional.slice(0, limit);

    const okCount = statuses.filter((s) => s.status === "ok").length;
    const fallbackCount = statuses.filter((s) => s.status === "fallback").length;
    const failedCount = statuses.filter(
      (s) => s.status === "timeout" || s.status === "error" || s.status === "rejected"
    ).length;

    return {
      query_id: `q-${nowDate.getTime()}`,
      observed_at: observedAt,
      coverage_disclosure: `Queried ${this.merchants.length} registered participating merchants (${okCount} extension-enabled, ${fallbackCount} standard-search fallback, ${failedCount} unavailable/rejected). Results are not a universal web index; prices/availability must be revalidated via catalog.lookup or checkout.`,
      source_statuses: statuses,
      results: limitedFunctional,
      fallback_results: allFallback,
      pagination: {
        total_count: clusteredFunctional.length,
        returned_count: limitedFunctional.length,
        limit,
      },
    };
  }

  private async querySingleMerchant(
    merchant: RegisteredMerchant,
    intent: DiscoveryIntent,
    platformProfile: UcpProfile,
    observedAt: string
  ): Promise<{ status: MerchantQueryStatus; results: DiscoveryResult[] }> {
    const start = Date.now();
    if (!merchant.consented) {
      return {
        status: {
          merchant_id: merchant.merchant_id,
          status: "skipped_unconsented",
          extension_negotiated: false,
          result_count: 0,
          latency_ms: 0,
          message: "Merchant has not opted in / consented to coordinator access.",
        },
        results: [],
      };
    }

    try {
      const profileRes = await safeFetchJson<UcpProfile>(merchant.profile_uri, {
        allowLocalhostHttp: this.options.allowLocalhostHttp,
        timeoutMs: this.options.perMerchantTimeoutMs,
      });

      if (profileRes.status !== 200 || !profileRes.data?.ucp) {
        return {
          status: {
            merchant_id: merchant.merchant_id,
            status: "error",
            extension_negotiated: false,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: `Profile fetch returned status ${profileRes.status}`,
          },
          results: [],
        };
      }

      const bProfile = profileRes.data;
      const profileValidation = this.validator.validateBusinessProfile(bProfile);
      if (!profileValidation.valid) {
        return {
          status: {
            merchant_id: merchant.merchant_id,
            status: "rejected",
            extension_negotiated: false,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: `Invalid business profile: ${profileValidation.errors.join("; ")}`,
          },
          results: [],
        };
      }

      const selectedVer = selectProtocolVersion(bProfile, [platformProfile.ucp.version]);
      if (!selectedVer) {
        return {
          status: {
            merchant_id: merchant.merchant_id,
            status: "rejected",
            extension_negotiated: false,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: "No mutually supported UCP protocol version",
          },
          results: [],
        };
      }

      const intersection = computeCapabilityIntersection(bProfile, platformProfile, {
        allowLocalhostHttpForDev: this.options.allowLocalhostHttp,
        requiresByCapability: EXT_REQUIRES,
      });

      if (!intersection.active["dev.ucp.shopping.catalog.search"]) {
        return {
          status: {
            merchant_id: merchant.merchant_id,
            status: "rejected",
            extension_negotiated: false,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: "Merchant does not support dev.ucp.shopping.catalog.search",
          },
          results: [],
        };
      }

      const shoppingServices = bProfile.ucp.services["dev.ucp.shopping"] ?? [];
      const restService = shoppingServices.find((s) => s.transport === "rest" && s.endpoint);
      if (!restService?.endpoint) {
        return {
          status: {
            merchant_id: merchant.merchant_id,
            status: "error",
            extension_negotiated: false,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: "No REST shopping endpoint declared",
          },
          results: [],
        };
      }

      const extNegotiated = Boolean(intersection.active[EXT_NAME]);
      const baseQuery = [
        intent.category,
        intent.reference_product?.brand,
        intent.reference_product?.model,
      ]
        .filter(Boolean)
        .join(" ");

      const searchRequest: Record<string, unknown> = {
        query: baseQuery || intent.category,
        context: {
          address_country: intent.market ?? "IN",
          currency: intent.budget?.currency ?? "INR",
        },
        filters: {
          categories: ["Backpacks"],
          ...(intent.budget ? { price: { max: intent.budget.maximum_amount } } : {}),
        },
        pagination: { limit: intent.limit ?? 20 },
      };

      if (extNegotiated) {
        searchRequest.functional_intent = intent;
      }

      const reqCheck = this.validator.validateCatalogSearchRequest(
        searchRequest,
        extNegotiated
      );
      if (!reqCheck.valid) {
        throw new Error(`Outgoing UCP search request failed schema validation: ${reqCheck.errors.join("; ")}`);
      }

      const searchEndpoint = `${restService.endpoint.replace(/\/$/, "")}/catalog/search`;
      const searchRes = await safeFetchJson<{
        ucp?: Record<string, unknown>;
        products?: UcpProduct[];
      }>(searchEndpoint, {
        method: "POST",
        headers: {
          "UCP-Agent": formatUcpAgentHeader(this.platformProfileUri),
        },
        body: searchRequest,
        allowLocalhostHttp: this.options.allowLocalhostHttp,
        timeoutMs: this.options.perMerchantTimeoutMs,
      });

      if (searchRes.status !== 200) {
        return {
          status: {
            merchant_id: merchant.merchant_id,
            status: "error",
            extension_negotiated: extNegotiated,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: `Catalog search returned HTTP ${searchRes.status}`,
          },
          results: [],
        };
      }

      const respCheck = this.validator.validateCatalogSearchResponse(
        searchRes.data,
        extNegotiated
      );
      if (!respCheck.valid) {
        return {
          status: {
            merchant_id: merchant.merchant_id,
            status: "rejected",
            extension_negotiated: extNegotiated,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: `Invalid UCP search response: ${respCheck.errors.join("; ")}`,
          },
          results: [],
        };
      }

      const products = searchRes.data.products ?? [];
      const evaluated: DiscoveryResult[] = [];
      for (const prod of products) {
        for (const variant of prod.variants) {
          evaluated.push(
            evaluateCandidate(intent, {
              merchant_id: merchant.merchant_id,
              merchant_name: merchant.name,
              profile_uri: merchant.profile_uri,
              extension_negotiated: extNegotiated,
              fallback: !extNegotiated,
              product: prod,
              variant,
              observed_at: observedAt,
            })
          );
        }
      }

      return {
        status: {
          merchant_id: merchant.merchant_id,
          status: extNegotiated ? "ok" : "fallback",
          extension_negotiated: extNegotiated,
          result_count: evaluated.length,
          latency_ms: Date.now() - start,
          ...(extNegotiated
            ? {}
            : {
                message:
                  "Merchant does not support functional_discovery extension; returned unverified standard catalog fallback.",
              }),
        },
        results: evaluated,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTimeout = err instanceof Error && err.name === "AbortError";
      return {
        status: {
          merchant_id: merchant.merchant_id,
          status: isTimeout ? "timeout" : "error",
          extension_negotiated: false,
          result_count: 0,
          latency_ms: Date.now() - start,
          message: isTimeout ? "Merchant catalog search timed out" : msg,
        },
        results: [],
      };
    }
  }

  /**
   * Revalidates current authoritative price and availability via UCP catalog.lookup
   * before proceeding to checkout.
   */
  async revalidateOffer(
    merchantId: string,
    variantId: string
  ): Promise<{
    verified_at: string;
    price: { amount: number; currency: string };
    available: boolean;
  }> {
    const merchant = this.merchants.find((m) => m.merchant_id === merchantId);
    if (!merchant) throw new Error(`Unknown merchant: ${merchantId}`);

    const profileRes = await safeFetchJson<UcpProfile>(merchant.profile_uri, {
      allowLocalhostHttp: this.options.allowLocalhostHttp,
      timeoutMs: this.options.perMerchantTimeoutMs,
    });
    const restEndpoint = profileRes.data.ucp.services["dev.ucp.shopping"]?.find(
      (s) => s.transport === "rest"
    )?.endpoint;
    if (!restEndpoint) throw new Error(`No REST endpoint for ${merchantId}`);

    const lookupRes = await safeFetchJson<{
      ucp: Record<string, unknown>;
      products: UcpProduct[];
    }>(`${restEndpoint.replace(/\/$/, "")}/catalog/lookup`, {
      method: "POST",
      headers: { "UCP-Agent": formatUcpAgentHeader(this.platformProfileUri) },
      body: { ids: [variantId] },
      allowLocalhostHttp: this.options.allowLocalhostHttp,
      timeoutMs: this.options.perMerchantTimeoutMs,
    });

    const check = this.validator.validateCatalogLookupResponse(lookupRes.data, false);
    if (!check.valid) {
      throw new Error(`Invalid lookup response: ${check.errors.join("; ")}`);
    }

    const variant = lookupRes.data.products?.[0]?.variants?.[0];
    if (!variant) {
      throw new Error(`Variant '${variantId}' not found at ${merchantId}`);
    }

    return {
      verified_at: new Date().toISOString(),
      price: { amount: variant.price.amount, currency: variant.price.currency },
      available: Boolean(variant.availability?.available),
    };
  }
}

