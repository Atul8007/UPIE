import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UCP_SCHEMAS_DIR = path.resolve(__dirname, "../ucp-schemas");
const REPO_SCHEMAS_DIR = path.resolve(__dirname, "../../../../schemas");

export interface SchemaValidationResult {
  valid: boolean;
  errors: string[];
}

export interface SchemaLintIssue {
  severity: "error" | "warning";
  code: string;
  file: string;
  path: string;
  message: string;
}

const VALID_UCP_ANNOTATIONS = new Set([
  "ucp_request",
  "ucp_response",
]);

function walkJsonFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkJsonFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      results.push(full);
    }
  }
  return results;
}

function resolveJsonPointer(doc: unknown, fragment: string): boolean {
  if (!fragment || fragment === "#") return true;
  if (!fragment.startsWith("#/")) return false;
  const parts = fragment
    .slice(2)
    .split("/")
    .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  let cur: unknown = doc;
  for (const part of parts) {
    if (!cur || typeof cur !== "object" || !(part in cur)) return false;
    cur = (cur as Record<string, unknown>)[part];
  }
  return true;
}

export class UcpSchemaValidator {
  private readonly ajv: Ajv2020;

  constructor() {
    this.ajv = new Ajv2020({
      strict: false,
      allErrors: true,
      validateFormats: true,
    });
    (addFormats as unknown as (ajv: unknown) => void)(this.ajv);

    for (const file of walkJsonFiles(UCP_SCHEMAS_DIR)) {
      const schema = JSON.parse(fs.readFileSync(file, "utf8"));
      if (schema.$id && !this.ajv.getSchema(schema.$id)) {
        this.ajv.addSchema(schema);
      }
    }

    for (const file of walkJsonFiles(REPO_SCHEMAS_DIR)) {
      const schema = JSON.parse(fs.readFileSync(file, "utf8"));
      if (schema.$id && !this.ajv.getSchema(schema.$id)) {
        this.ajv.addSchema(schema);
      }
    }
  }

  validateByRef(schemaRef: string, data: unknown): SchemaValidationResult {
    const validate = this.ajv.getSchema(schemaRef);
    if (!validate) {
      return {
        valid: false,
        errors: [`Schema reference not found: ${schemaRef}`],
      };
    }
    const valid = Boolean(validate(data));
    const errors = (validate.errors ?? []).map(
      (e: ErrorObject) => `${e.instancePath || "/"} ${e.message ?? "validation error"}`
    );
    return { valid, errors };
  }

  validateCatalogSearchRequest(
    payload: unknown,
    withExtension: boolean
  ): SchemaValidationResult {
    const ref = withExtension
      ? "https://atul8007.github.io/UPIE/schemas/io.github.atul8007.shopping.functional_discovery.json#/$defs/dev.ucp.shopping.catalog.search/$defs/search_request"
      : "https://ucp.dev/schemas/shopping/catalog_search.json#/$defs/search_request";
    return this.validateByRef(ref, payload);
  }

  validateCatalogSearchResponse(
    payload: unknown,
    withExtension: boolean
  ): SchemaValidationResult {
    const ref = withExtension
      ? "https://atul8007.github.io/UPIE/schemas/io.github.atul8007.shopping.functional_discovery.json#/$defs/dev.ucp.shopping.catalog.search/$defs/search_response"
      : "https://ucp.dev/schemas/shopping/catalog_search.json#/$defs/search_response";
    return this.validateByRef(ref, payload);
  }

  validateCatalogLookupResponse(
    payload: unknown,
    withExtension: boolean
  ): SchemaValidationResult {
    const ref = withExtension
      ? "https://atul8007.github.io/UPIE/schemas/io.github.atul8007.shopping.functional_discovery.json#/$defs/dev.ucp.shopping.catalog.lookup/$defs/lookup_response"
      : "https://ucp.dev/schemas/shopping/catalog_lookup.json#/$defs/lookup_response";
    return this.validateByRef(ref, payload);
  }

  validateBusinessProfile(profile: unknown): SchemaValidationResult {
    return this.validateByRef(
      "https://ucp.dev/schemas/profile.json#/$defs/business_schema",
      profile
    );
  }

  validatePlatformProfile(profile: unknown): SchemaValidationResult {
    return this.validateByRef(
      "https://ucp.dev/schemas/profile.json#/$defs/platform_schema",
      profile
    );
  }

  /**
   * Static schema linter mirroring `ucp-schema lint` checks:
   * - Valid JSON + presence of `$id`
   * - Internal `#/...` and relative `$ref` resolution (and known remote UCP schema `$id`s)
   * - Valid `ucp_*` annotations
   * - `requires.capabilities` keys must exist in `$defs`
   * - Container capability mirroring check for extensions targeting catalog.search / catalog.lookup
   */
  lintRepositorySchemas(): SchemaLintIssue[] {
    const issues: SchemaLintIssue[] = [];
    const files = walkJsonFiles(REPO_SCHEMAS_DIR);

    for (const file of files) {
      const relFile = path.relative(REPO_SCHEMAS_DIR, file);
      let doc: Record<string, unknown>;
      try {
        doc = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
      } catch (err) {
        issues.push({
          severity: "error",
          code: "E001",
          file: relFile,
          path: "/",
          message: `JSON syntax error: ${String(err)}`,
        });
        continue;
      }

      if (typeof doc.$id !== "string" || !doc.$id) {
        issues.push({
          severity: "warning",
          code: "W002",
          file: relFile,
          path: "/",
          message: "Schema missing $id field",
        });
      }

      // Check requires.capabilities subset of $defs keys
      const requires = doc.requires as { capabilities?: Record<string, unknown> } | undefined;
      const defs = doc.$defs as Record<string, unknown> | undefined;
      if (requires?.capabilities) {
        for (const capKey of Object.keys(requires.capabilities)) {
          if (!defs || !(capKey in defs)) {
            issues.push({
              severity: "error",
              code: "E009",
              file: relFile,
              path: `/requires/capabilities/${capKey}`,
              message: `requires.capabilities key '${capKey}' must exist in root $defs`,
            });
          } else {
            // Verify container mirroring for catalog capabilities
            const capDef = defs[capKey] as { $defs?: Record<string, unknown> } | undefined;
            if (
              (capKey === "dev.ucp.shopping.catalog.search" ||
                capKey === "dev.ucp.shopping.catalog.lookup") &&
              (!capDef || typeof capDef.$defs !== "object")
            ) {
              issues.push({
                severity: "error",
                code: "E010",
                file: relFile,
                path: `/$defs/${capKey}`,
                message: `Container capability '${capKey}' must mirror operations under $defs`,
              });
            }
          }
        }
      }

      const inspect = (node: unknown, ptr: string) => {
        if (Array.isArray(node)) {
          node.forEach((item, i) => inspect(item, `${ptr}/${i}`));
          return;
        }
        if (!node || typeof node !== "object") return;
        const obj = node as Record<string, unknown>;

        if (typeof obj.$ref === "string") {
          const refVal = obj.$ref;
          if (refVal.startsWith("#")) {
            if (!resolveJsonPointer(doc, refVal)) {
              issues.push({
                severity: "error",
                code: "E003",
                file: relFile,
                path: ptr || "/",
                message: `Broken internal $ref anchor: ${refVal}`,
              });
            }
          } else if (refVal.startsWith("https://") || refVal.startsWith("http://")) {
            if (!this.ajv.getSchema(refVal)) {
              issues.push({
                severity: "error",
                code: "E004",
                file: relFile,
                path: ptr || "/",
                message: `Unresolved remote $ref in pinned schema registry: ${refVal}`,
              });
            }
          } else {
            const [filePart, frag] = refVal.split("#");
            const targetPath = path.resolve(path.dirname(file), filePart);
            if (!fs.existsSync(targetPath)) {
              issues.push({
                severity: "error",
                code: "E002",
                file: relFile,
                path: ptr || "/",
                message: `Referenced schema file not found: ${filePart}`,
              });
            } else if (frag) {
              const targetDoc = JSON.parse(fs.readFileSync(targetPath, "utf8"));
              if (!resolveJsonPointer(targetDoc, `#${frag}`)) {
                issues.push({
                  severity: "error",
                  code: "E003",
                  file: relFile,
                  path: ptr || "/",
                  message: `Anchor '#${frag}' not found in ${filePart}`,
                });
              }
            }
          }
        }

        for (const [k, v] of Object.entries(obj)) {
          if (k.startsWith("ucp_") && !VALID_UCP_ANNOTATIONS.has(k)) {
            issues.push({
              severity: "warning",
              code: "W007",
              file: relFile,
              path: `${ptr}/${k}`,
              message: `Unknown ucp_* annotation: ${k}`,
            });
          }
          if (k === "ucp_request") {
            const validSimple = v === "omit" || v === "optional" || v === "required";
            const validPerOp =
              typeof v === "object" &&
              v !== null &&
              Object.values(v).every(
                (val) => val === "omit" || val === "optional" || val === "required"
              );
            if (!validSimple && !validPerOp) {
              issues.push({
                severity: "error",
                code: "E005",
                file: relFile,
                path: `${ptr}/${k}`,
                message: `Invalid ucp_request value`,
              });
            }
          }
          if (k !== "examples" && k !== "enum" && k !== "const" && k !== "default") {
            inspect(v, `${ptr}/${k}`);
          }
        }
      };

      inspect(doc, "");
    }

    return issues;
  }
}
