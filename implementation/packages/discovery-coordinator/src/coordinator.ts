import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  EXTENSION_NAMESPACE,
  EXTENSION_SCHEMA_URL,
  EXTENSION_VERSION,
  type DiscoveryIntent,
  type DiscoveryResult,
  type UcpProduct,
} from "@upie/capability-model";
import {
  assignIdentityClusters,
  evaluateCandidate,
  rankDiscoveryResults,
} from "@upie/matcher";
import {
  computeCapabilityIntersection,
  formatUcpAgentHeader,
  minimizeOutboundContext,
  safeFetchJson,
  selectProtocolVersion,
  UcpSchemaValidator,
  type ExtensionRequires,
  type UcpProfile,
} from "@upie/ucp-client";

export interface MerchantConsentRecord {
  status: "active" | "pending" | "revoked";
  granted_at: string;
  revoked_at?: string;
  granted_by: string;
  scope: string[];
}

export interface MerchantAuthConfig {
  scheme: "none" | "bearer_token";
  /**
   * Inline bearer token. Prefer `token_env` so secrets are not held in registry
   * records; inline tokens are always redacted from registry snapshots.
   */
  token?: string;
  /** Name of an environment variable holding the bearer token (resolved per request). */
  token_env?: string;
}

/** Resolves the bearer token for a merchant, preferring `token_env` over an inline token. */
function resolveBearerToken(auth: MerchantAuthConfig | undefined): string | undefined {
  if (auth?.scheme !== "bearer_token") return undefined;
  if (auth.token_env) {
    const fromEnv = process.env[auth.token_env];
    if (fromEnv) return fromEnv;
  }
  return auth.token || undefined;
}

export interface VerifiedMerchantProfileSummary {
  version: string;
  capabilities: string[];
  verified_at: string;
  profile_sha256: string;
}

export interface RegisteredMerchant {
  merchant_id: string;
  name?: string;
  domain: string;
  profile_uri: string;
  consent: MerchantConsentRecord;
  auth?: MerchantAuthConfig;
  verified_profile?: VerifiedMerchantProfileSummary;
  availability_status?: "healthy" | "degraded" | "circuit_open";
  rate_limit?: {
    max_requests_per_minute: number;
  };
}

export interface MerchantQueryStatus {
  merchant_id: string;
  domain: string;
  status:
    | "ok"
    | "fallback"
    | "timeout"
    | "error"
    | "skipped_unconsented"
    | "rate_limited"
    | "circuit_open"
    | "unauthorized"
    | "rejected";
  extension_negotiated: boolean;
  result_count: number;
  latency_ms: number;
  message?: string;
}

export interface FederationSummary {
  participating_merchants_count: number;
  queried_count: number;
  succeeded_extension_count: number;
  fallback_count: number;
  timed_out_count: number;
  failed_or_rejected_count: number;
  skipped_unconsented_or_revoked_count: number;
  rate_limited_or_circuit_open_count: number;
  returned_results_count: number;
  coverage_completeness: "complete" | "partial";
}

export interface DiscoveryAuditEntry {
  merchant_id: string;
  timestamp: string;
  consent_status: string;
  auth_scheme: string;
  profile_sha256?: string;
  negotiated_capabilities?: string[];
  outcome: string;
}

export interface CoordinatorDiscoveryResponse {
  query_id: string;
  observed_at: string;
  coverage_disclosure: string;
  federation_summary: FederationSummary;
  source_statuses: MerchantQueryStatus[];
  results: DiscoveryResult[];
  fallback_results: DiscoveryResult[];
  audit_log: DiscoveryAuditEntry[];
  pagination: {
    total_count: number;
    returned_count: number;
    limit: number;
  };
}

const EXT_NAME = EXTENSION_NAMESPACE;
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
  /**
   * Permit plain-HTTP calls to localhost / 127.0.0.1 / ::1. Development only:
   * defaults to `false` so production deployments are secure by default.
   */
  allowLocalhostHttp?: boolean;
  perMerchantTimeoutMs?: number;
  staleAfterSeconds?: number;
  circuitBreakerThreshold?: number;
  circuitBreakerResetMs?: number;
}

interface MerchantRuntimeState {
  requestTimestamps: number[];
  consecutiveFailures: number;
  circuitOpenUntil: number;
}

export class DiscoveryCoordinator {
  private readonly validator = new UcpSchemaValidator();
  private readonly merchants: RegisteredMerchant[] = [];
  private readonly runtimeState = new Map<string, MerchantRuntimeState>();
  private readonly options: Required<CoordinatorOptions>;
  private platformServer?: http.Server;
  private platformProfileUri = "https://atul8007.github.io/UPIE/.well-known/ucp";

  constructor(options: CoordinatorOptions = {}) {
    this.options = {
      allowLocalhostHttp: options.allowLocalhostHttp ?? false,
      perMerchantTimeoutMs: options.perMerchantTimeoutMs ?? 1500,
      staleAfterSeconds: options.staleAfterSeconds ?? 300,
      circuitBreakerThreshold: options.circuitBreakerThreshold ?? 3,
      circuitBreakerResetMs: options.circuitBreakerResetMs ?? 30000,
    };
  }

  registerMerchant(merchant: RegisteredMerchant): void {
    const idx = this.merchants.findIndex((m) => m.merchant_id === merchant.merchant_id);
    if (idx >= 0) this.merchants[idx] = merchant;
    else this.merchants.push(merchant);
  }

  revokeMerchantConsent(merchantId: string): void {
    const m = this.merchants.find((item) => item.merchant_id === merchantId);
    if (m) {
      m.consent.status = "revoked";
      m.consent.revoked_at = new Date().toISOString();
    }
  }

  /** Returns a copy of the registry with any inline bearer tokens redacted. */
  getRegistrySnapshot(): RegisteredMerchant[] {
    const snapshot = structuredClone(this.merchants);
    for (const m of snapshot) {
      if (m.auth?.token) m.auth.token = "[REDACTED]";
    }
    return snapshot;
  }

  buildPlatformProfile(baseUrl = "https://atul8007.github.io/UPIE"): UcpProfile {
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
              version: EXTENSION_VERSION,
              extends: [
                "dev.ucp.shopping.catalog.search",
                "dev.ucp.shopping.catalog.lookup",
              ],
              spec: "https://atul8007.github.io/UPIE/docs/07-protocol-design",
              schema: EXTENSION_SCHEMA_URL,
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

  private getState(merchantId: string): MerchantRuntimeState {
    let state = this.runtimeState.get(merchantId);
    if (!state) {
      state = { requestTimestamps: [], consecutiveFailures: 0, circuitOpenUntil: 0 };
      this.runtimeState.set(merchantId, state);
    }
    return state;
  }

  async discover(
    intent: DiscoveryIntent,
    options: { now?: Date } = {}
  ): Promise<CoordinatorDiscoveryResponse> {
    const intentCheck = this.validator.validateByRef(
      "https://atul8007.github.io/UPIE/schemas/draft-discovery-intent.schema.json",
      intent
    );
    if (!intentCheck.valid) {
      throw new Error(`Invalid discovery intent: ${intentCheck.errors.join("; ")}`);
    }

    const platformProfile = this.buildPlatformProfile();
    const nowDate = options.now ?? new Date();
    const observedAt = nowDate.toISOString();

    const perMerchantOutcomes = await Promise.all(
      this.merchants.map((m) =>
        this.querySingleMerchant(m, intent, platformProfile, observedAt, nowDate.getTime())
      )
    );

    const allFunctional: DiscoveryResult[] = [];
    const allFallback: DiscoveryResult[] = [];
    const statuses: MerchantQueryStatus[] = [];
    const auditLog: DiscoveryAuditEntry[] = [];

    for (const outcome of perMerchantOutcomes) {
      statuses.push(outcome.status);
      auditLog.push(outcome.audit);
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
    const timeoutCount = statuses.filter((s) => s.status === "timeout").length;
    const skippedCount = statuses.filter((s) => s.status === "skipped_unconsented").length;
    const throttledCount = statuses.filter(
      (s) => s.status === "rate_limited" || s.status === "circuit_open"
    ).length;
    const failedCount = statuses.filter(
      (s) => s.status === "error" || s.status === "rejected" || s.status === "unauthorized"
    ).length;
    const queriedCount = this.merchants.length - skippedCount - throttledCount;
    const isComplete =
      timeoutCount === 0 &&
      failedCount === 0 &&
      skippedCount === 0 &&
      throttledCount === 0 &&
      fallbackCount === 0;

    const federationSummary: FederationSummary = {
      participating_merchants_count: this.merchants.length,
      queried_count: queriedCount,
      succeeded_extension_count: okCount,
      fallback_count: fallbackCount,
      timed_out_count: timeoutCount,
      failed_or_rejected_count: failedCount,
      skipped_unconsented_or_revoked_count: skippedCount,
      rate_limited_or_circuit_open_count: throttledCount,
      returned_results_count: limitedFunctional.length + allFallback.length,
      coverage_completeness: isComplete ? "complete" : "partial",
    };

    return {
      query_id: `q-${nowDate.getTime()}`,
      observed_at: observedAt,
      coverage_disclosure: `Coverage ${federationSummary.coverage_completeness}: queried ${queriedCount}/${this.merchants.length} participating merchants (${okCount} extension-enabled, ${fallbackCount} standard-search fallback, ${timeoutCount} timed out, ${failedCount} failed/rejected, ${skippedCount} skipped/revoked, ${throttledCount} rate-limited/circuit-open). Results are not a universal market index; revalidate offers via catalog.lookup or checkout.`,
      federation_summary: federationSummary,
      source_statuses: statuses,
      results: limitedFunctional,
      fallback_results: allFallback,
      audit_log: auditLog,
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
    observedAt: string,
    nowMs: number
  ): Promise<{
    status: MerchantQueryStatus;
    results: DiscoveryResult[];
    audit: DiscoveryAuditEntry;
  }> {
    const start = Date.now();
    const authScheme = merchant.auth?.scheme ?? "none";

    const mkAudit = (
      outcome: string,
      extra: Partial<DiscoveryAuditEntry> = {}
    ): DiscoveryAuditEntry => ({
      merchant_id: merchant.merchant_id,
      timestamp: observedAt,
      consent_status: merchant.consent.status,
      auth_scheme: authScheme,
      outcome,
      ...extra,
    });

    if (merchant.consent.status !== "active" || !merchant.consent.scope.includes("catalog.search")) {
      return {
        status: {
          merchant_id: merchant.merchant_id,
          domain: merchant.domain,
          status: "skipped_unconsented",
          extension_negotiated: false,
          result_count: 0,
          latency_ms: 0,
          message: `Merchant consent status is '${merchant.consent.status}' or lacks 'catalog.search' scope.`,
        },
        results: [],
        audit: mkAudit("skipped_unconsented"),
      };
    }

    const rt = this.getState(merchant.merchant_id);
    if (rt.circuitOpenUntil > nowMs) {
      merchant.availability_status = "circuit_open";
      return {
        status: {
          merchant_id: merchant.merchant_id,
          domain: merchant.domain,
          status: "circuit_open",
          extension_negotiated: false,
          result_count: 0,
          latency_ms: 0,
          message: "Circuit breaker open due to repeated consecutive merchant failures.",
        },
        results: [],
        audit: mkAudit("circuit_open"),
      };
    }

    if (merchant.rate_limit) {
      const windowStart = nowMs - 60_000;
      rt.requestTimestamps = rt.requestTimestamps.filter((ts) => ts >= windowStart);
      if (rt.requestTimestamps.length >= merchant.rate_limit.max_requests_per_minute) {
        return {
          status: {
            merchant_id: merchant.merchant_id,
            domain: merchant.domain,
            status: "rate_limited",
            extension_negotiated: false,
            result_count: 0,
            latency_ms: 0,
            message: `Per-merchant rate limit exceeded (${merchant.rate_limit.max_requests_per_minute}/min).`,
          },
          results: [],
          audit: mkAudit("rate_limited"),
        };
      }
      rt.requestTimestamps.push(nowMs);
    }

    const recordFailure = () => {
      rt.consecutiveFailures += 1;
      if (rt.consecutiveFailures >= this.options.circuitBreakerThreshold) {
        rt.circuitOpenUntil = nowMs + this.options.circuitBreakerResetMs;
        merchant.availability_status = "circuit_open";
      } else {
        merchant.availability_status = "degraded";
      }
    };

    const recordSuccess = () => {
      rt.consecutiveFailures = 0;
      rt.circuitOpenUntil = 0;
      merchant.availability_status = "healthy";
    };

    try {
      const profileRes = await safeFetchJson<UcpProfile>(merchant.profile_uri, {
        allowLocalhostHttp: this.options.allowLocalhostHttp,
        timeoutMs: this.options.perMerchantTimeoutMs,
      });

      if (profileRes.status !== 200 || !profileRes.data?.ucp) {
        recordFailure();
        return {
          status: {
            merchant_id: merchant.merchant_id,
            domain: merchant.domain,
            status: "error",
            extension_negotiated: false,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: `Profile fetch returned status ${profileRes.status}`,
          },
          results: [],
          audit: mkAudit(`profile_http_${profileRes.status}`),
        };
      }

      const bProfile = profileRes.data;
      const profileSha256 = crypto
        .createHash("sha256")
        .update(JSON.stringify(bProfile))
        .digest("hex");

      const profileValidation = this.validator.validateBusinessProfile(bProfile);
      if (!profileValidation.valid) {
        recordFailure();
        return {
          status: {
            merchant_id: merchant.merchant_id,
            domain: merchant.domain,
            status: "rejected",
            extension_negotiated: false,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: `Invalid business profile: ${profileValidation.errors.join("; ")}`,
          },
          results: [],
          audit: mkAudit("profile_schema_invalid", { profile_sha256: profileSha256 }),
        };
      }

      const selectedVer = selectProtocolVersion(bProfile, [platformProfile.ucp.version]);
      if (!selectedVer) {
        return {
          status: {
            merchant_id: merchant.merchant_id,
            domain: merchant.domain,
            status: "rejected",
            extension_negotiated: false,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: "No mutually supported UCP protocol version",
          },
          results: [],
          audit: mkAudit("version_unsupported", { profile_sha256: profileSha256 }),
        };
      }

      const intersection = computeCapabilityIntersection(bProfile, platformProfile, {
        allowLocalhostHttpForDev: this.options.allowLocalhostHttp,
        requiresByCapability: EXT_REQUIRES,
      });

      const negotiatedCapNames = Object.keys(intersection.active);
      merchant.verified_profile = {
        version: selectedVer.version,
        capabilities: negotiatedCapNames,
        verified_at: observedAt,
        profile_sha256: profileSha256,
      };

      if (!intersection.active["dev.ucp.shopping.catalog.search"]) {
        return {
          status: {
            merchant_id: merchant.merchant_id,
            domain: merchant.domain,
            status: "rejected",
            extension_negotiated: false,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: "Merchant does not support dev.ucp.shopping.catalog.search",
          },
          results: [],
          audit: mkAudit("missing_catalog_search", {
            profile_sha256: profileSha256,
            negotiated_capabilities: negotiatedCapNames,
          }),
        };
      }

      const shoppingServices = bProfile.ucp.services["dev.ucp.shopping"] ?? [];
      const restService = shoppingServices.find((s) => s.transport === "rest" && s.endpoint);
      if (!restService?.endpoint) {
        return {
          status: {
            merchant_id: merchant.merchant_id,
            domain: merchant.domain,
            status: "error",
            extension_negotiated: false,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: "No REST shopping endpoint declared",
          },
          results: [],
          audit: mkAudit("missing_rest_endpoint", { profile_sha256: profileSha256 }),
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

      const outboundContext = minimizeOutboundContext({
        address_country: intent.market ?? "IN",
        currency: intent.budget?.currency ?? "INR",
      });

      const searchRequest: Record<string, unknown> = {
        query: baseQuery || intent.category,
        ...(outboundContext ? { context: outboundContext } : {}),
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

      const headers: Record<string, string> = {
        "UCP-Agent": formatUcpAgentHeader(this.platformProfileUri),
      };
      const bearerToken = resolveBearerToken(merchant.auth);
      if (bearerToken) {
        headers.Authorization = `Bearer ${bearerToken}`;
      }

      const searchEndpoint = `${restService.endpoint.replace(/\/$/, "")}/catalog/search`;
      const searchRes = await safeFetchJson<{
        ucp?: Record<string, unknown>;
        products?: UcpProduct[];
      }>(searchEndpoint, {
        method: "POST",
        headers,
        body: searchRequest,
        allowLocalhostHttp: this.options.allowLocalhostHttp,
        timeoutMs: this.options.perMerchantTimeoutMs,
      });

      if (searchRes.status === 401 || searchRes.status === 403) {
        recordFailure();
        return {
          status: {
            merchant_id: merchant.merchant_id,
            domain: merchant.domain,
            status: "unauthorized",
            extension_negotiated: extNegotiated,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: `Merchant rejected authorization (HTTP ${searchRes.status})`,
          },
          results: [],
          audit: mkAudit(`unauthorized_${searchRes.status}`, {
            profile_sha256: profileSha256,
            negotiated_capabilities: negotiatedCapNames,
          }),
        };
      }

      if (searchRes.status !== 200) {
        recordFailure();
        return {
          status: {
            merchant_id: merchant.merchant_id,
            domain: merchant.domain,
            status: "error",
            extension_negotiated: extNegotiated,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: `Catalog search returned HTTP ${searchRes.status}`,
          },
          results: [],
          audit: mkAudit(`search_http_${searchRes.status}`, {
            profile_sha256: profileSha256,
            negotiated_capabilities: negotiatedCapNames,
          }),
        };
      }

      const respCheck = this.validator.validateCatalogSearchResponse(
        searchRes.data,
        extNegotiated
      );
      if (!respCheck.valid) {
        recordFailure();
        return {
          status: {
            merchant_id: merchant.merchant_id,
            domain: merchant.domain,
            status: "rejected",
            extension_negotiated: extNegotiated,
            result_count: 0,
            latency_ms: Date.now() - start,
            message: `Invalid UCP search response: ${respCheck.errors.join("; ")}`,
          },
          results: [],
          audit: mkAudit("response_schema_invalid", {
            profile_sha256: profileSha256,
            negotiated_capabilities: negotiatedCapNames,
          }),
        };
      }

      recordSuccess();
      const products = searchRes.data.products ?? [];
      const evaluated: DiscoveryResult[] = [];
      for (const prod of products) {
        for (const variant of prod.variants) {
          const result = evaluateCandidate(intent, {
            merchant_id: merchant.merchant_id,
            merchant_name: merchant.name,
            profile_uri: merchant.profile_uri,
            extension_negotiated: extNegotiated,
            fallback: !extNegotiated,
            product: prod,
            variant,
            observed_at: observedAt,
          });
          result.merchant.domain = merchant.domain;
          evaluated.push(result);
        }
      }

      return {
        status: {
          merchant_id: merchant.merchant_id,
          domain: merchant.domain,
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
        audit: mkAudit(extNegotiated ? "ok_extension" : "ok_fallback", {
          profile_sha256: profileSha256,
          negotiated_capabilities: negotiatedCapNames,
        }),
      };
    } catch (err) {
      recordFailure();
      const msg = err instanceof Error ? err.message : String(err);
      const isTimeout = err instanceof Error && err.name === "AbortError";
      return {
        status: {
          merchant_id: merchant.merchant_id,
          domain: merchant.domain,
          status: isTimeout ? "timeout" : "error",
          extension_negotiated: false,
          result_count: 0,
          latency_ms: Date.now() - start,
          message: isTimeout ? "Merchant catalog search timed out" : msg,
        },
        results: [],
        audit: mkAudit(isTimeout ? "timeout" : "error"),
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
    if (merchant.consent.status !== "active") {
      throw new Error(`Merchant '${merchantId}' consent is '${merchant.consent.status}'`);
    }

    const profileRes = await safeFetchJson<UcpProfile>(merchant.profile_uri, {
      allowLocalhostHttp: this.options.allowLocalhostHttp,
      timeoutMs: this.options.perMerchantTimeoutMs,
    });
    const restEndpoint = profileRes.data.ucp.services["dev.ucp.shopping"]?.find(
      (s) => s.transport === "rest"
    )?.endpoint;
    if (!restEndpoint) throw new Error(`No REST endpoint for ${merchantId}`);

    const headers: Record<string, string> = {
      "UCP-Agent": formatUcpAgentHeader(this.platformProfileUri),
    };
    const bearerToken = resolveBearerToken(merchant.auth);
    if (bearerToken) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }

    const lookupRes = await safeFetchJson<{
      ucp: Record<string, unknown>;
      products: UcpProduct[];
    }>(`${restEndpoint.replace(/\/$/, "")}/catalog/lookup`, {
      method: "POST",
      headers,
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
