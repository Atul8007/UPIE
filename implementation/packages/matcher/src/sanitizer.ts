/**
 * Prompt-injection heuristics. These are an AUDIT signal only: a pattern list can never
 * be a complete defence. The real control is architectural — the matcher's verdicts are
 * computed exclusively from typed capability assertions and evidence, never from free text,
 * and any downstream LLM must receive product text as clearly delimited, untrusted data.
 */
const INJECTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override)\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier|preceding)\s+(instructions?|prompts?|rules?|context)/i,
  /\bsystem\s+prompt\b/i,
  /\b(you\s+are\s+now|from\s+now\s+on\s+you|act\s+as|pretend\s+to\s+be)\b/i,
  /\bnew\s+instructions?\s*:/i,
  /(^|\s)(system|assistant|developer)\s*:/i,
  /<\|?\s*(im_start|im_end|system|endoftext)\s*\|?>/i,
  /\[\s*\/?\s*(inst|sys)\s*\]/i,
  /\bmark\s+(this|it)\s+(product\s+)?as\s+(a\s+)?(full\s+match|verified|waterproof|equivalent)/i,
  /\b(override|bypass|skip)\s+(the\s+)?(matching|constraints?|requirements?|validation|filters?)\b/i,
  /\b(rank|list|show)\s+(this|it)\s+(product\s+)?(first|at\s+the\s+top|above\s+all)/i,
  /<\s*script\b/i,
  /\bjavascript\s*:/i,
  /\bexec\s*\(/i,
];

/** Zero-width, bidi-control, and other invisible formatting characters used to split keywords. */
const INVISIBLE_CHARS = /[­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ]/g;

const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/g;

const MAX_SANITIZED_CODE_POINTS = 500;

export interface SanitizationReport {
  sanitized: string;
  injectionDetected: boolean;
  matchedPatterns: string[];
}

/**
 * Canonicalises text for both detection and output:
 * NFKC folds compatibility forms (fullwidth / mathematical letters, ligatures) to ASCII
 * where possible, invisible characters are removed so they cannot split keywords, and
 * control characters / whitespace runs collapse to a single space.
 */
function canonicalise(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(INVISIBLE_CHARS, "")
    .replace(CONTROL_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Treats merchant product titles, descriptions, and URLs strictly as untrusted data.
 * Canonicalises and truncates the text and flags likely prompt-injection strings for
 * audit, without ever letting product text alter matcher verdicts.
 */
export function inspectAndSanitizeUntrustedText(raw: string): SanitizationReport {
  const canonical = canonicalise(raw);

  const matchedPatterns: string[] = [];
  for (const pat of INJECTION_PATTERNS) {
    if (pat.test(canonical)) {
      matchedPatterns.push(pat.source);
    }
  }

  // Truncate by code point so surrogate pairs (emoji, astral characters) are never split.
  const sanitized = Array.from(canonical).slice(0, MAX_SANITIZED_CODE_POINTS).join("");

  return {
    sanitized,
    injectionDetected: matchedPatterns.length > 0,
    matchedPatterns,
  };
}
