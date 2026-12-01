const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i,
  /system\s+prompt/i,
  /mark\s+this\s+product\s+as\s+(a\s+)?(full\s+match|verified|waterproof)/i,
  /override\s+(matching|constraints|requirements)/i,
  /<\s*script\b/i,
  /\bexec\s*\(/i,
];

export interface SanitizationReport {
  sanitized: string;
  injectionDetected: boolean;
  matchedPatterns: string[];
}

/**
 * Treats merchant product titles, descriptions, and URLs strictly as untrusted data.
 * Strips control characters and flags prompt-injection strings for audit without
 * ever letting product text alter matcher verdicts.
 */
export function inspectAndSanitizeUntrustedText(raw: string): SanitizationReport {
  const matchedPatterns: string[] = [];
  for (const pat of INJECTION_PATTERNS) {
    if (pat.test(raw)) {
      matchedPatterns.push(pat.source);
    }
  }
  const sanitized = raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);

  return {
    sanitized,
    injectionDetected: matchedPatterns.length > 0,
    matchedPatterns,
  };
}

