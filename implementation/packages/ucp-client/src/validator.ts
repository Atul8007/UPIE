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

export class UcpSchemaValidator {
  private readonly ajv: Ajv2020;

  constructor() {
    this.ajv = new Ajv2020({
      strict: false,
      allErrors: true,
      validateFormats: true,
    });
    (addFormats as unknown as (ajv: unknown) => void)(this.ajv);

    // Load pinned official UCP schemas (d4f28a0)
    for (const file of walkJsonFiles(UCP_SCHEMAS_DIR)) {
      const schema = JSON.parse(fs.readFileSync(file, "utf8"));
      if (schema.$id && !this.ajv.getSchema(schema.$id)) {
        this.ajv.addSchema(schema);
      }
    }

    // Load UPIE draft schemas + vendor container extension schema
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
      ? "https://example.com/schemas/com.example.shopping.functional_discovery.json#/$defs/dev.ucp.shopping.catalog.search/$defs/search_request"
      : "https://ucp.dev/schemas/shopping/catalog_search.json#/$defs/search_request";
    return this.validateByRef(ref, payload);
  }

  validateCatalogSearchResponse(
    payload: unknown,
    withExtension: boolean
  ): SchemaValidationResult {
    const ref = withExtension
      ? "https://example.com/schemas/com.example.shopping.functional_discovery.json#/$defs/dev.ucp.shopping.catalog.search/$defs/search_response"
      : "https://ucp.dev/schemas/shopping/catalog_search.json#/$defs/search_response";
    return this.validateByRef(ref, payload);
  }

  validateCatalogLookupResponse(
    payload: unknown,
    withExtension: boolean
  ): SchemaValidationResult {
    const ref = withExtension
      ? "https://example.com/schemas/com.example.shopping.functional_discovery.json#/$defs/dev.ucp.shopping.catalog.lookup/$defs/lookup_response"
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
}
