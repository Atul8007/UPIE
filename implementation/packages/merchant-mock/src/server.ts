import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  BACKPACK_VOCAB_ID,
  EXTENSION_NAMESPACE,
  EXTENSION_SCHEMA_URL,
  EXTENSION_VERSION,
  type UcpProduct,
} from "@upie/capability-model";
import {
  computeCapabilityIntersection,
  safeFetchJson,
  type UcpProfile,
} from "@upie/ucp-client";
import type { MockMerchantFixture } from "./fixtures.ts";

export interface MockMerchantControlOptions {
  delayMs?: number;
  forceStatus?: number;
  requiredAuthToken?: string;
}

export interface RunningMockMerchant {
  merchantId: string;
  merchantName: string;
  supportsExtension: boolean;
  baseUrl: string;
  profileUri: string;
  setFault: (fault: MockMerchantControlOptions) => void;
  setVariantPrice: (productId: string, variantId: string, newAmount: number) => void;
  close: () => Promise<void>;
}

const UCP_VERSION = "2026-08-25";
const EXT_NAME = EXTENSION_NAMESPACE;
const EXT_VERSION = EXTENSION_VERSION;

function buildBusinessProfile(
  baseUrl: string,
  supportsExtension: boolean
): UcpProfile {
  const capabilities: UcpProfile["ucp"]["capabilities"] = {
    "dev.ucp.shopping.catalog.search": [
      {
        version: UCP_VERSION,
        spec: `https://ucp.dev/${UCP_VERSION}/specification/shopping/catalog/search`,
        schema: `https://ucp.dev/${UCP_VERSION}/schemas/shopping/catalog_search.json`,
      },
    ],
    "dev.ucp.shopping.catalog.lookup": [
      {
        version: UCP_VERSION,
        spec: `https://ucp.dev/${UCP_VERSION}/specification/shopping/catalog/lookup`,
        schema: `https://ucp.dev/${UCP_VERSION}/schemas/shopping/catalog_lookup.json`,
      },
    ],
  };

  if (supportsExtension) {
    capabilities[EXT_NAME] = [
      {
        version: EXT_VERSION,
        extends: [
          "dev.ucp.shopping.catalog.search",
          "dev.ucp.shopping.catalog.lookup",
        ],
        spec: "https://atul8007.github.io/UPIE/docs/07-protocol-design",
        schema: EXTENSION_SCHEMA_URL,
        config: {
          supported_vocabularies: [BACKPACK_VOCAB_ID],
          supports_intent_evaluation: true,
        },
      },
    ];
  }

  return {
    ucp: {
      version: UCP_VERSION,
      services: {
        "dev.ucp.shopping": [
          {
            version: UCP_VERSION,
            spec: `https://ucp.dev/${UCP_VERSION}/specification/overview`,
            transport: "rest",
            schema: `https://ucp.dev/${UCP_VERSION}/services/shopping/rest.openapi.json`,
            endpoint: `${baseUrl}/ucp`,
          },
        ],
      },
      capabilities,
      payment_handlers: {},
    },
  };
}

function parseUcpAgentHeader(headerVal: string | string[] | undefined): string | null {
  if (!headerVal) return null;
  const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const match = /profile="([^"]+)"/.exec(raw);
  return match?.[1] ?? null;
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.from(c)));
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "public, max-age=60",
  });
  res.end(json);
}

function matchesSearchInput(product: UcpProduct, body: Record<string, unknown>): boolean {
  const query = typeof body.query === "string" ? body.query.trim().toLowerCase() : "";
  const filters = body.filters as { categories?: string[]; price?: { max?: number; min?: number } } | undefined;

  if (filters?.categories?.length) {
    const prodCats = (product.categories ?? []).map((c) => c.value.toLowerCase());
    const catMatch = filters.categories.some((fc) =>
      prodCats.some((pc) => pc.includes(fc.toLowerCase()))
    );
    if (!catMatch) return false;
  }

  if (filters?.price?.max !== undefined) {
    if (product.price_range.min.amount > filters.price.max) return false;
  }

  if (query) {
    const haystack = [
      product.title,
      product.description.plain ?? "",
      ...(product.tags ?? []),
    ]
      .join(" ")
      .toLowerCase();
    const terms = query.split(/\s+/).filter(Boolean);
    if (!terms.some((t) => haystack.includes(t))) return false;
  }

  return true;
}

export async function startMockMerchantServer(
  fixture: MockMerchantFixture,
  port = 0
): Promise<RunningMockMerchant> {
  const products: UcpProduct[] = structuredClone(fixture.products);
  let fault: MockMerchantControlOptions = {};

  let baseUrl = "";

  const server = http.createServer(async (req, res) => {
    if (fault.delayMs && fault.delayMs > 0) {
      await new Promise((r) => setTimeout(r, fault.delayMs));
    }
    if (fault.forceStatus) {
      sendJson(res, fault.forceStatus, {
        code: "service_unavailable",
        content: "Injected merchant fault",
      });
      return;
    }

    const reqUrl = new URL(req.url ?? "/", baseUrl || "http://127.0.0.1");

    if (req.method === "GET" && reqUrl.pathname === "/.well-known/ucp") {
      sendJson(res, 200, buildBusinessProfile(baseUrl, fixture.supportsExtension));
      return;
    }

    if (req.method !== "POST") {
      sendJson(res, 405, { code: "method_not_allowed" });
      return;
    }

    if (fault.requiredAuthToken) {
      const authHeader = req.headers.authorization;
      if (authHeader !== `Bearer ${fault.requiredAuthToken}`) {
        sendJson(res, 401, {
          code: "unauthorized",
          content: "Missing or invalid merchant API authorization token",
        });
        return;
      }
    }

    const platformProfileUri = parseUcpAgentHeader(req.headers["ucp-agent"]);
    let activeCaps: Record<string, { version: string; extends?: string | string[] }> = {
      "dev.ucp.shopping.catalog.search": { version: UCP_VERSION },
      "dev.ucp.shopping.catalog.lookup": { version: UCP_VERSION },
    };

    const businessProfile = buildBusinessProfile(baseUrl, fixture.supportsExtension);

    if (platformProfileUri) {
      try {
        const fetched = await safeFetchJson<UcpProfile>(platformProfileUri, {
          allowLocalhostHttp: true,
          timeoutMs: 2000,
        });
        if (fetched.status !== 200 || !fetched.data?.ucp) {
          sendJson(res, 422, { code: "profile_malformed", content: "Invalid platform profile" });
          return;
        }
        if (fetched.data.ucp.version !== UCP_VERSION) {
          sendJson(res, 422, {
            code: "version_unsupported",
            content: `Protocol version ${fetched.data.ucp.version} unsupported`,
            continue_url: baseUrl,
          });
          return;
        }
        const intersection = computeCapabilityIntersection(businessProfile, fetched.data);
        activeCaps = {};
        for (const [k, v] of Object.entries(intersection.active)) {
          activeCaps[k] = { version: v.version, ...(v.extends ? { extends: v.extends } : {}) };
        }
      } catch {
        sendJson(res, 424, { code: "profile_unreachable", content: "Unable to fetch platform profile" });
        return;
      }
    }

    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { code: "invalid_json", content: "Malformed request JSON" });
      return;
    }

    if (reqUrl.pathname === "/ucp/catalog/search") {
      const hasInput = Boolean(body.query || body.filters || body.functional_intent);
      if (!hasInput) {
        sendJson(res, 400, {
          code: "invalid_request",
          content: "Search requires query, filters, or functional_intent",
        });
        return;
      }

      const extNegotiated = Boolean(activeCaps[EXT_NAME]);
      if (!extNegotiated && body.functional_intent !== undefined) {
        // Per UCP compatibility: do not silently accept un-negotiated extension fields as supported
        sendJson(res, 400, {
          code: "extension_not_negotiated",
          content: `${EXT_NAME} was not negotiated for this merchant`,
        });
        return;
      }

      const matched = products.filter((p) => matchesSearchInput(p, body)).map((p) => {
        if (extNegotiated) return p;
        const copy = structuredClone(p);
        delete copy.capability_assertions;
        delete copy.evidence;
        delete copy.capability_vocabulary_version;
        for (const v of copy.variants) {
          delete v.capability_assertions;
          delete v.evidence;
          delete v.capability_vocabulary_version;
        }
        return copy;
      });

      sendJson(res, 200, {
        ucp: {
          version: UCP_VERSION,
          capabilities: {
            "dev.ucp.shopping.catalog.search": [{ version: UCP_VERSION }],
            ...(extNegotiated
              ? {
                  [EXT_NAME]: [
                    {
                      version: EXT_VERSION,
                      extends: [
                        "dev.ucp.shopping.catalog.search",
                        "dev.ucp.shopping.catalog.lookup",
                      ],
                    },
                  ],
                }
              : {}),
          },
        },
        products: matched,
        pagination: { has_next_page: false, total_count: matched.length },
      });
      return;
    }

    if (reqUrl.pathname === "/ucp/catalog/lookup") {
      const ids = Array.isArray(body.ids) ? (body.ids as string[]) : [];
      if (ids.length === 0) {
        sendJson(res, 400, { code: "invalid_request", content: "ids[] is required" });
        return;
      }

      const foundProducts: unknown[] = [];
      for (const product of products) {
        const matchedVariants = product.variants
          .filter((v) => ids.includes(v.id) || ids.includes(product.id))
          .map((v) => ({
            ...structuredClone(v),
            inputs: [
              ...(ids.includes(v.id) ? [{ id: v.id, match: "exact" }] : []),
              ...(ids.includes(product.id) && !ids.includes(v.id)
                ? [{ id: product.id, match: "featured" }]
                : []),
            ],
          }));

        if (matchedVariants.length > 0) {
          foundProducts.push({
            ...structuredClone(product),
            variants: matchedVariants,
          });
        }
      }

      sendJson(res, 200, {
        ucp: {
          version: UCP_VERSION,
          capabilities: {
            "dev.ucp.shopping.catalog.lookup": [{ version: UCP_VERSION }],
          },
        },
        products: foundProducts,
      });
      return;
    }

    if (reqUrl.pathname === "/ucp/catalog/product") {
      const id = typeof body.id === "string" ? body.id : "";
      for (const product of products) {
        const variant = product.variants.find((v) => v.id === id);
        if (product.id === id || variant) {
          sendJson(res, 200, {
            ucp: {
              version: UCP_VERSION,
              capabilities: {
                "dev.ucp.shopping.catalog.lookup": [{ version: UCP_VERSION }],
              },
            },
            product: {
              ...structuredClone(product),
              variants: variant ? [structuredClone(variant), ...product.variants.filter((v) => v.id !== variant.id)] : product.variants,
            },
          });
          return;
        }
      }
      sendJson(res, 200, {
        ucp: { version: UCP_VERSION, status: "error", capabilities: {} },
        messages: [
          {
            type: "error",
            code: "NOT_FOUND",
            content: `Product or variant '${id}' not found`,
            severity: "unrecoverable",
          },
        ],
      });
      return;
    }

    sendJson(res, 404, { code: "not_found" });
  });

  await new Promise<void>((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    merchantId: fixture.merchantId,
    merchantName: fixture.merchantName,
    supportsExtension: fixture.supportsExtension,
    baseUrl,
    profileUri: `${baseUrl}/.well-known/ucp`,
    setFault(next) {
      fault = next;
    },
    setVariantPrice(productId, variantId, newAmount) {
      const p = products.find((item) => item.id === productId);
      const v = p?.variants.find((item) => item.id === variantId);
      if (p && v) {
        v.price.amount = newAmount;
        p.price_range.min.amount = Math.min(...p.variants.map((item) => item.price.amount));
        p.price_range.max.amount = Math.max(...p.variants.map((item) => item.price.amount));
      }
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

