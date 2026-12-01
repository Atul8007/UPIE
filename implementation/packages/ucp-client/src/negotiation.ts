import net from "node:net";
import { domainToASCII } from "node:url";

export interface UcpEntityEntry {
  version: string;
  spec?: string;
  schema?: string;
  extends?: string | string[];
  id?: string;
  transport?: string;
  endpoint?: string;
  config?: Record<string, unknown>;
}

export interface UcpProfile {
  ucp: {
    version: string;
    supported_versions?: Record<string, string>;
    services: Record<string, UcpEntityEntry[]>;
    capabilities?: Record<string, UcpEntityEntry[]>;
    payment_handlers: Record<string, UcpEntityEntry[]>;
  };
  keys?: Array<Record<string, unknown>>;
}

export interface VersionConstraint {
  min: string;
  max?: string;
}

export interface ExtensionRequires {
  protocol?: VersionConstraint;
  capabilities?: Record<string, VersionConstraint>;
}

export interface AuthorityCheckResult {
  valid: boolean;
  authorityPrefix?: string;
  reason?: string;
}

/**
 * Implements UCP Specification Overview -> Authority Binding Derivation Algorithm:
 * 1. Parse via WHATWG URL, require https, forbid userinfo
 * 2. Host must be a registered domain of >= 2 labels (no IP literals or single-label hosts)
 * 3. Lowercase, strip trailing dot, punycode (A-label), reverse labels -> authority_prefix
 * 4. Valid iff name === authority_prefix OR name.startsWith(authority_prefix + ".")
 */
export function validateAuthorityBinding(
  entityName: string,
  schemaUrl: string,
  options: { allowLocalhostHttpForDev?: boolean } = {}
): AuthorityCheckResult {
  let parsed: URL;
  try {
    parsed = new URL(schemaUrl);
  } catch {
    return { valid: false, reason: "malformed_schema_url" };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: "userinfo_forbidden" };
  }

  const isLocal =
    parsed.hostname === "localhost" ||
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname === "::1";

  if (parsed.protocol !== "https:") {
    if (options.allowLocalhostHttpForDev && parsed.protocol === "http:" && isLocal) {
      return { valid: true, authorityPrefix: "local.dev" };
    }
    return { valid: false, reason: "https_required" };
  }

  const hostRaw = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (net.isIP(hostRaw)) {
    return { valid: false, reason: "ip_literal_forbidden" };
  }

  const asciiHost = domainToASCII(hostRaw);
  const labels = asciiHost.split(".").filter(Boolean);
  if (labels.length < 2) {
    return { valid: false, reason: "single_label_host_forbidden" };
  }

  const authorityPrefix = [...labels].reverse().join(".");
  const exact = entityName === authorityPrefix;
  const prefixed = entityName.startsWith(`${authorityPrefix}.`);

  if (!exact && !prefixed) {
    return {
      valid: false,
      authorityPrefix,
      reason: `authority_mismatch: ${entityName} not bound to ${authorityPrefix}`,
    };
  }

  return { valid: true, authorityPrefix };
}

export function isVersionWithin(
  version: string,
  constraint: VersionConstraint
): boolean {
  if (version < constraint.min) return false;
  if (constraint.max && version > constraint.max) return false;
  return true;
}

/** Select the highest mutually supported YYYY-MM-DD protocol version. */
export function selectProtocolVersion(
  businessProfile: UcpProfile,
  platformSupportedVersions: string[]
): { version: string; profileUri?: string } | null {
  const candidates: Array<{ version: string; profileUri?: string }> = [
    { version: businessProfile.ucp.version },
  ];
  if (businessProfile.ucp.supported_versions) {
    for (const [ver, uri] of Object.entries(businessProfile.ucp.supported_versions)) {
      candidates.push({ version: ver, profileUri: uri });
    }
  }

  const mutual = candidates
    .filter((c) => platformSupportedVersions.includes(c.version))
    .sort((a, b) => (a.version > b.version ? -1 : a.version < b.version ? 1 : 0));

  return mutual[0] ?? null;
}

export interface NegotiatedCapability {
  name: string;
  version: string;
  extends?: string | string[];
  schema?: string;
  spec?: string;
  config?: Record<string, unknown>;
}

/**
 * Implements UCP Intersection Algorithm + transitive orphan pruning + `requires` checks.
 */
export function computeCapabilityIntersection(
  businessProfile: UcpProfile,
  platformProfile: UcpProfile,
  options: {
    allowLocalhostHttpForDev?: boolean;
    requiresByCapability?: Record<string, ExtensionRequires>;
  } = {}
): {
  active: Record<string, NegotiatedCapability>;
  rejected: Array<{ name: string; reason: string }>;
} {
  const bCaps = businessProfile.ucp.capabilities ?? {};
  const pCaps = platformProfile.ucp.capabilities ?? {};
  const protocolVersion = businessProfile.ucp.version;
  const rejected: Array<{ name: string; reason: string }> = [];

  const active: Record<string, NegotiatedCapability> = {};

  // Step 1 & 2: Intersection + version selection + authority binding + dev.ucp.* version match
  for (const [name, bEntries] of Object.entries(bCaps)) {
    const pEntries = pCaps[name];
    if (!pEntries || pEntries.length === 0) continue;

    const pVersions = new Set(pEntries.map((e) => e.version));
    const sharedEntries = bEntries
      .filter((be) => pVersions.has(be.version))
      .sort((a, b) => (a.version > b.version ? -1 : a.version < b.version ? 1 : 0));

    if (sharedEntries.length === 0) {
      rejected.push({ name, reason: "no_mutual_version" });
      continue;
    }

    const chosen = sharedEntries[0];

    // Per UCP spec: dev.ucp.* entries MUST match profile ucp.version
    if (name.startsWith("dev.ucp.") && chosen.version !== protocolVersion) {
      rejected.push({
        name,
        reason: `dev_ucp_version_mismatch (${chosen.version} != ${protocolVersion})`,
      });
      continue;
    }

    // Per UCP spec: validate authority binding for capability schema URL
    if (chosen.schema) {
      const auth = validateAuthorityBinding(name, chosen.schema, {
        allowLocalhostHttpForDev: options.allowLocalhostHttpForDev,
      });
      if (!auth.valid) {
        rejected.push({ name, reason: auth.reason ?? "invalid_authority_binding" });
        continue;
      }
    }

    active[name] = {
      name,
      version: chosen.version,
      extends: chosen.extends,
      schema: chosen.schema,
      spec: chosen.spec,
      config: chosen.config,
    };
  }

  // Step 3 & 4: Transitive orphan pruning
  const pruneOrphans = () => {
    let changed = true;
    while (changed) {
      changed = false;
      for (const [name, cap] of Object.entries(active)) {
        if (!cap.extends) continue;
        const parents = Array.isArray(cap.extends) ? cap.extends : [cap.extends];
        const hasParent = parents.some((p) => Boolean(active[p]));
        if (!hasParent) {
          delete active[name];
          rejected.push({ name, reason: "orphaned_extension_parent_absent" });
          changed = true;
        }
      }
    }
  };

  pruneOrphans();

  // Check `requires` constraints if provided and re-prune
  if (options.requiresByCapability) {
    let excludedAny = false;
    for (const [name, reqs] of Object.entries(options.requiresByCapability)) {
      const cap = active[name];
      if (!cap) continue;
      if (reqs.protocol && !isVersionWithin(protocolVersion, reqs.protocol)) {
        delete active[name];
        rejected.push({ name, reason: "requires_protocol_unsatisfied" });
        excludedAny = true;
        continue;
      }
      if (reqs.capabilities) {
        for (const [depName, depRange] of Object.entries(reqs.capabilities)) {
          const dep = active[depName];
          if (dep && !isVersionWithin(dep.version, depRange)) {
            delete active[name];
            rejected.push({
              name,
              reason: `requires_capability_${depName}_unsatisfied`,
            });
            excludedAny = true;
            break;
          }
        }
      }
    }
    if (excludedAny) {
      pruneOrphans();
    }
  }

  return { active, rejected };
}

/** Format RFC 8941 UCP-Agent header value. */
export function formatUcpAgentHeader(profileUri: string): string {
  return `profile="${profileUri}"`;
}

