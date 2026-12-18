import type { EnrichmentConfig } from "@/lib/grid/types";
import { responsePointerFromOutputKey, valueAtJsonPointer } from "@/lib/grid/json-pointer";
import type { IntegrationActionDefinition } from "../types";

type Output = IntegrationActionDefinition["outputs"][number];

/** Use the same mapping on a new run and when adding outputs to a past run. */
export function outputValue(output: Output, response: unknown, domain = "") {
  const path = output.path.replace("{domain}", domain);
  if (path === "/person/mobile/mobile" || path === "/person/email/email") {
    const parent = path.slice(0, path.lastIndexOf("/"));
    if (valueAtJsonPointer(response, parent + "/revealed") === false) return undefined;
  }
  const value = valueAtJsonPointer(response, path);
  return typeof value === "number" && output.columnType === "text" ? String(value) : value;
}

const MAX_AUDIT_BYTES = 256 * 1024;

export function mapConfiguredOutputs(
  config: EnrichmentConfig,
  logicalOutputs: Record<string, unknown>,
  response: unknown,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(config.outputs).map(([outputKey, columnKey]) => {
      const pointer = responsePointerFromOutputKey(outputKey);
      const value = pointer === null ? logicalOutputs[outputKey] : valueAtJsonPointer(response, pointer);
      return [columnKey, value ?? null];
    }),
  );
}

export function normalizeDomain(value: string): string {
  const trimmed = value.trim();
  try {
    return new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`).hostname.replace(/^www\./, "");
  } catch {
    return trimmed.replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
  }
}

export function truncate(value: unknown): unknown {
  try {
    const json = JSON.stringify(value);
    return json.length > MAX_AUDIT_BYTES
      ? { truncated: true, preview: json.slice(0, MAX_AUDIT_BYTES) }
      : value;
  } catch {
    return null;
  }
}
