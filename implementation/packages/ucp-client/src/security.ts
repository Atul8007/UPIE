import dns from "node:dns/promises";
import net from "node:net";

export interface FetchSafetyOptions {
  /** Allow http://127.0.0.1 / localhost ONLY when running local development mock servers. */
  allowLocalhostHttp?: boolean;
  timeoutMs?: number;
  maxBytes?: number;
  /** Optional custom lookup for deterministic SSRF testing without real DNS. */
  dnsLookup?: (hostname: string) => Promise<string[]>;
}

/**
 * Checks whether an IPv4 or IPv6 address falls within RFC 6890 special-use /
 * private / link-local / cloud-metadata ranges.
 */
export function isSpecialUseIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, "").split("%")[0];
  if (net.isIPv4(clean)) {
    const parts = clean.split(".").map(Number);
    const [a, b, c] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8 private
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
    if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
    if (a >= 224) return true; // multicast & reserved
    return false;
  }
  if (net.isIPv6(clean)) {
    const lower = clean.toLowerCase();
    if (lower === "::" || lower === "::1") return true; // unspecified / loopback
    if (lower.startsWith("fe80:")) return true; // link-local
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // unique local ULA
    if (lower.startsWith("::ffff:")) {
      const mapped = lower.slice(7);
      if (net.isIPv4(mapped)) return isSpecialUseIp(mapped);
    }
    return false;
  }
  return true;
}

export function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower === "[::1]";
}

export class SsrfBlockedError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "SsrfBlockedError";
    this.code = code;
  }
}

/**
 * Validates a URL against UCP fetch-safety rules (HTTPS, no userinfo, RFC 6890 IP blocking).
 */
export async function validateSafeUrl(
  rawUrl: string,
  options: FetchSafetyOptions = {}
): Promise<URL> {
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
  if (parsed.protocol !== "https:") {
    if (!(options.allowLocalhostHttp && parsed.protocol === "http:" && isLocal)) {
      throw new SsrfBlockedError(
        "https_required",
        `Non-HTTPS URL blocked: ${parsed.protocol}//${parsed.hostname}`
      );
    }
  }

  if (net.isIP(parsed.hostname)) {
    if (isSpecialUseIp(parsed.hostname) && !(options.allowLocalhostHttp && isLocal)) {
      throw new SsrfBlockedError(
        "ssrf_special_use_ip",
        `Blocked special-use IP literal: ${parsed.hostname}`
      );
    }
    return parsed;
  }

  if (isLocal && options.allowLocalhostHttp) {
    return parsed;
  }

  const lookupFn =
    options.dnsLookup ??
    (async (host: string) => {
      const records = await dns.lookup(host, { all: true });
      return records.map((r) => r.address);
    });

  let ips: string[];
  try {
    ips = await lookupFn(parsed.hostname);
  } catch (err) {
    throw new SsrfBlockedError(
      "dns_resolution_failed",
      `Failed to resolve ${parsed.hostname}: ${String(err)}`
    );
  }

  if (ips.length === 0) {
    throw new SsrfBlockedError("dns_empty", `No DNS records for ${parsed.hostname}`);
  }

  for (const ip of ips) {
    if (isSpecialUseIp(ip) && !(options.allowLocalhostHttp && isLocal)) {
      throw new SsrfBlockedError(
        "ssrf_dns_blocked",
        `Blocked resolved special-use IP ${ip} for host ${parsed.hostname}`
      );
    }
  }

  return parsed;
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
 * - SSRF / RFC 6890 check
 * - Rejects 3xx redirects (`redirect: "manual"`)
 * - Bounds response size (default 256 KiB; >= 128 KiB per UCP spec)
 * - Enforces connect/response timeout
 */
export async function safeFetchJson<T = unknown>(
  rawUrl: string,
  options: FetchSafetyOptions & {
    method?: "GET" | "POST";
    headers?: Record<string, string>;
    body?: unknown;
  } = {}
): Promise<{ status: number; data: T }> {
  const url = await validateSafeUrl(rawUrl, options);
  const timeoutMs = options.timeoutMs ?? 5000;
  const maxBytes = options.maxBytes ?? 262144;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: options.method ?? "GET",
      headers: {
        Accept: "application/json",
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(options.headers ?? {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      redirect: "manual",
      signal: controller.signal,
    });

    if (res.status >= 300 && res.status < 400 && res.status !== 304) {
      throw new SsrfBlockedError(
        "redirect_blocked",
        `Redirects (${res.status}) are forbidden by UCP fetch-safety rules`
      );
    }

    const buf = await res.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      throw new SsrfBlockedError(
        "response_too_large",
        `Response exceeded max size (${buf.byteLength} > ${maxBytes} bytes)`
      );
    }

    const text = new TextDecoder().decode(buf);
    const data = (text ? JSON.parse(text) : {}) as T;
    return { status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

