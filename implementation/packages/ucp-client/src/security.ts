import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";

export interface FetchSafetyOptions {
  /** Allow http://127.0.0.1 / localhost ONLY when running local development mock servers. */
  allowLocalhostHttp?: boolean;
  timeoutMs?: number;
  maxBytes?: number;
  /** Optional custom lookup for deterministic SSRF testing without real DNS. */
  dnsLookup?: (hostname: string) => Promise<string[]>;
}

// ---------------------------------------------------------------------------
// Special-use address classification (RFC 6890 + IANA special-purpose registries)
// ---------------------------------------------------------------------------

function isSpecialUseIpv4(octets: number[]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 6to4 relay anycast
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast, 240.0.0.0/4 reserved, broadcast
  return false;
}

function parseIpv4(ip: string): number[] | null {
  if (!net.isIPv4(ip)) return null;
  return ip.split(".").map(Number);
}

/** Expands any valid IPv6 textual form (incl. `::` and embedded IPv4 tails) into 16 bytes. */
function parseIpv6(ip: string): number[] | null {
  if (!net.isIPv6(ip)) return null;
  let text = ip.toLowerCase();

  // Convert an embedded dotted IPv4 tail (e.g. ::ffff:127.0.0.1) into two hex groups.
  const lastColon = text.lastIndexOf(":");
  const tail = text.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = parseIpv4(tail);
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    text = `${text.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const [head, rest] = text.split("::");
  const headGroups = head ? head.split(":") : [];
  const restGroups = rest !== undefined && rest !== "" ? rest.split(":") : [];
  const missing = 8 - headGroups.length - restGroups.length;
  const groups =
    rest !== undefined
      ? [...headGroups, ...Array<string>(missing).fill("0"), ...restGroups]
      : headGroups;
  if (groups.length !== 8) return null;

  const bytes: number[] = [];
  for (const g of groups) {
    const v = parseInt(g, 16);
    if (Number.isNaN(v) || v < 0 || v > 0xffff) return null;
    bytes.push(v >> 8, v & 0xff);
  }
  return bytes;
}

function allZero(bytes: number[], from: number, to: number): boolean {
  for (let i = from; i < to; i++) if (bytes[i] !== 0) return false;
  return true;
}

function isSpecialUseIpv6(b: number[]): boolean {
  // ::/128 unspecified, ::1/128 loopback, and the deprecated IPv4-compatible ::/96 block
  if (allZero(b, 0, 12)) return true;
  // ::ffff:0:0/96 IPv4-mapped -> classify the embedded IPv4 address
  if (allZero(b, 0, 10) && b[10] === 0xff && b[11] === 0xff) {
    return isSpecialUseIpv4(b.slice(12, 16));
  }
  // 64:ff9b::/96 well-known NAT64 prefix -> classify the embedded IPv4 address
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && allZero(b, 4, 12)) {
    return isSpecialUseIpv4(b.slice(12, 16));
  }
  // 64:ff9b:1::/48 local-use NAT64 (RFC 8215)
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b[4] === 0x00 && b[5] === 0x01) {
    return true;
  }
  // 100::/64 discard-only (RFC 6666)
  if (b[0] === 0x01 && b[1] === 0x00 && allZero(b, 2, 8)) return true;
  // 2001::/23 IETF protocol assignments (incl. Teredo 2001::/32, ORCHID, benchmarking)
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] < 0x02) return true;
  // 2001:db8::/32 documentation
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true;
  // 2002::/16 6to4 -> classify the embedded IPv4 address (bytes 2..5)
  if (b[0] === 0x20 && b[1] === 0x02) return isSpecialUseIpv4(b.slice(2, 6));
  // 3fff::/20 documentation (RFC 9637)
  if (b[0] === 0x3f && b[1] === 0xff && b[2] < 0x10) return true;
  // fc00::/7 unique local
  if ((b[0] & 0xfe) === 0xfc) return true;
  // fe80::/10 link-local, fec0::/10 deprecated site-local
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true;
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return true;
  // ff00::/8 multicast
  if (b[0] === 0xff) return true;
  return false;
}

/**
 * Checks whether an IPv4 or IPv6 address falls within RFC 6890 special-use /
 * private / link-local / cloud-metadata / translation ranges. Any IPv6 textual
 * form is canonicalised first, so `::ffff:7f00:1`, `::ffff:127.0.0.1` and
 * `64:ff9b::a00:1` are classified by their embedded IPv4 address.
 * Unparseable input is treated as special-use (fail closed).
 */
export function isSpecialUseIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, "").split("%")[0];
  const v4 = parseIpv4(clean);
  if (v4) return isSpecialUseIpv4(v4);
  const v6 = parseIpv6(clean);
  if (v6) return isSpecialUseIpv6(v6);
  return true;
}

function stripBrackets(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, "");
}

export function isLoopbackHost(hostname: string): boolean {
  const lower = stripBrackets(hostname.toLowerCase()).replace(/\.$/, "");
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1";
}

export class SsrfBlockedError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "SsrfBlockedError";
    this.code = code;
  }
}

interface SafeTarget {
  url: URL;
  /**
   * The validated IP address the connection MUST be made to. Pinning the socket to
   * this address closes the DNS-rebinding window between validation and connect.
   * Undefined only for explicitly allowed localhost development targets.
   */
  pinnedAddress?: string;
}

async function resolveSafeTarget(
  rawUrl: string,
  options: FetchSafetyOptions
): Promise<SafeTarget> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError("invalid_url", `Malformed URL: ${rawUrl}`);
  }

  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError("userinfo_forbidden", "URL MUST NOT contain userinfo");
  }

  const isLocal = isLoopbackHost(parsed.hostname);
  const localDevAllowed = Boolean(options.allowLocalhostHttp) && isLocal;

  if (parsed.protocol !== "https:") {
    if (!(localDevAllowed && parsed.protocol === "http:")) {
      throw new SsrfBlockedError(
        "https_required",
        `Non-HTTPS URL blocked: ${parsed.protocol}//${parsed.hostname}`
      );
    }
  }

  // WHATWG URL keeps IPv6 literals bracketed in `hostname`; strip before classifying.
  const host = stripBrackets(parsed.hostname);
  if (net.isIP(host)) {
    if (localDevAllowed) return { url: parsed };
    if (isSpecialUseIp(host)) {
      throw new SsrfBlockedError(
        "ssrf_special_use_ip",
        `Blocked special-use IP literal: ${host}`
      );
    }
    return { url: parsed, pinnedAddress: host };
  }

  if (localDevAllowed) {
    return { url: parsed };
  }

  const lookupFn =
    options.dnsLookup ??
    (async (h: string) => {
      const records = await dns.lookup(h, { all: true, verbatim: true });
      return records.map((r) => r.address);
    });

  let ips: string[];
  try {
    ips = await lookupFn(host);
  } catch (err) {
    throw new SsrfBlockedError(
      "dns_resolution_failed",
      `Failed to resolve ${host}: ${String(err)}`
    );
  }

  if (ips.length === 0) {
    throw new SsrfBlockedError("dns_empty", `No DNS records for ${host}`);
  }

  // Reject if ANY record is special-use: a mixed answer is a classic rebinding setup.
  for (const ip of ips) {
    if (isSpecialUseIp(ip)) {
      throw new SsrfBlockedError(
        "ssrf_dns_blocked",
        `Blocked resolved special-use IP ${ip} for host ${host}`
      );
    }
  }

  return { url: parsed, pinnedAddress: stripBrackets(ips[0]) };
}

/**
 * Validates a URL against UCP fetch-safety rules (HTTPS, no userinfo, RFC 6890 IP blocking).
 *
 * Note: validation alone cannot prevent DNS rebinding, because a later connection may
 * re-resolve the name. Use {@link safeFetchJson}, which pins the connection to the
 * address validated here.
 */
export async function validateSafeUrl(
  rawUrl: string,
  options: FetchSafetyOptions = {}
): Promise<URL> {
  return (await resolveSafeTarget(rawUrl, options)).url;
}

const CONTEXT_ALLOWED_KEYS = new Set([
  "address_country",
  "address_region",
  "language",
  "currency",
  "intent",
]);

/**
 * Minimizes buyer context before forwarding to external merchants, stripping
 * unexpected or personally identifying fields.
 */
export function minimizeOutboundContext(
  context: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!context) return undefined;
  const minimized: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(context)) {
    if (CONTEXT_ALLOWED_KEYS.has(k) && v !== undefined && v !== null) {
      minimized[k] = v;
    }
  }
  return minimized;
}

/**
 * Fetches JSON with UCP profile/schema safety controls:
 * - SSRF / RFC 6890 check, with the socket pinned to the validated IP (DNS-rebinding safe)
 * - Rejects 3xx redirects (never followed)
 * - Bounds response size while streaming (default 256 KiB; >= 128 KiB per UCP spec)
 * - Enforces an overall request timeout
 */
export async function safeFetchJson<T = unknown>(
  rawUrl: string,
  options: FetchSafetyOptions & {
    method?: "GET" | "POST";
    headers?: Record<string, string>;
    body?: unknown;
  } = {}
): Promise<{ status: number; data: T }> {
  const { url, pinnedAddress } = await resolveSafeTarget(rawUrl, options);
  const timeoutMs = options.timeoutMs ?? 5000;
  const maxBytes = options.maxBytes ?? 262144;
  const payload = options.body !== undefined ? JSON.stringify(options.body) : undefined;

  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(payload !== undefined
      ? {
          "Content-Type": "application/json",
          "Content-Length": String(Buffer.byteLength(payload)),
        }
      : {}),
    ...(options.headers ?? {}),
  };

  // Force every connection attempt to the pre-validated address. The original hostname
  // is still used for the Host header and TLS SNI / certificate verification.
  const pinnedLookup: net.LookupFunction | undefined = pinnedAddress
    ? (_hostname, lookupOpts, callback) => {
        const family = net.isIPv6(pinnedAddress) ? 6 : 4;
        if ((lookupOpts as { all?: boolean }).all) {
          (callback as unknown as (
            err: NodeJS.ErrnoException | null,
            addresses: Array<{ address: string; family: number }>
          ) => void)(null, [{ address: pinnedAddress, family }]);
        } else {
          callback(null, pinnedAddress, family);
        }
      }
    : undefined;

  const transport = url.protocol === "https:" ? https : http;

  return new Promise<{ status: number; data: T }>((resolve, reject) => {
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.destroy();
      reject(err);
    };

    const req = transport.request(
      url,
      {
        method: options.method ?? "GET",
        headers,
        ...(pinnedLookup ? { lookup: pinnedLookup } : {}),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && status !== 304) {
          res.resume();
          fail(
            new SsrfBlockedError(
              "redirect_blocked",
              `Redirects (${status}) are forbidden by UCP fetch-safety rules`
            )
          );
          return;
        }

        const declared = Number(res.headers["content-length"]);
        if (Number.isFinite(declared) && declared > maxBytes) {
          res.resume();
          fail(
            new SsrfBlockedError(
              "response_too_large",
              `Response exceeded max size (declared ${declared} > ${maxBytes} bytes)`
            )
          );
          return;
        }

        const chunks: Buffer[] = [];
        let received = 0;
        res.on("data", (chunk: Buffer) => {
          received += chunk.length;
          if (received > maxBytes) {
            fail(
              new SsrfBlockedError(
                "response_too_large",
                `Response exceeded max size (> ${maxBytes} bytes)`
              )
            );
            return;
          }
          chunks.push(chunk);
        });
        res.on("error", (err) => fail(err));
        res.on("end", () => {
          if (settled) return;
          try {
            const text = Buffer.concat(chunks).toString("utf8");
            const data = (text ? JSON.parse(text) : {}) as T;
            settled = true;
            clearTimeout(timer);
            resolve({ status, data });
          } catch (err) {
            fail(err as Error);
          }
        });
      }
    );

    const timer = setTimeout(() => {
      const err = new Error(`Request to ${url.host} timed out after ${timeoutMs}ms`);
      err.name = "AbortError";
      fail(err);
    }, timeoutMs);

    req.on("error", (err) => fail(err));
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}
