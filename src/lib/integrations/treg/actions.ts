import "server-only";
import type { IntegrationActionDefinition } from "../types";
import { normalizeDomain, mapConfiguredOutputs, outputValue, truncate } from "../server/helpers";
import { prospectPersonId } from "@/lib/grid/value-types";
import type { CellMetaMap, CellValues, EnrichmentConfig, CellResult } from "@/lib/grid/types";
import { getIntegration, getIntegrationAction } from "../catalog";
import { tregRequest, type TregRequest } from "./client";

export function prospeoInput(endpoint: string, data: Record<string, string>) {
  if (endpoint === "prospeo.companies.enrich") return { data };
  const mobile = endpoint === "prospeo.people.phone.find";
  return {
    data,
    only_verified_email: endpoint === "prospeo.people.email.find",
    only_verified_mobile: mobile,
    enrich_mobile: mobile,
  };
}

export function buildRequest(action: IntegrationActionDefinition, values: Record<string, string>): TregRequest {
  switch (action.format) {
    case "query": return { query: values };
    case "postQuery": return { method: "POST", query: values };
    case "domains": return { body: { domains: [values.domain] } };
    case "companies": return { body: { companies: [values] } };
    case "markdown": return { body: { url: values.url, formats: ["markdown"], maxAge: 0, parsers: [] } };
    case "prospeo": return { body: prospeoInput(action.endpoint, values) };
    case "body": return { body: values };
  }
}

export async function enrichRow(
  config: EnrichmentConfig, cells: CellValues, apiKey: string, signal?: AbortSignal, meta?: CellMetaMap,
): Promise<CellResult> {
  const action = getIntegrationAction(config.integrationKey, config.actionKey);
  if (!action) throw new Error("Unknown enrichment");
  const values: Record<string, string> = {};
  for (const input of action.inputs) {
    const key = config.inputs[input.key]?.columnKey;
    const value = input.valueType === "prospect" ? prospectPersonId(cells, meta, key)
      : key && Object.hasOwn(cells, key) ? cells[key] : null;
    if (typeof value !== "string" || !value.trim()) throw new Error(`Check ${input.name}.`);
    const text = value.trim();
    if (input.valueType === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) throw new Error("Check the email address.");
    if (input.valueType === "url" && !/^https?:\/\/[^\s/]+/i.test(text)) throw new Error("Check the URL.");
    if (input.valueType === "domain") {
      const domain = normalizeDomain(text);
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) throw new Error("Check the company domain.");
      values[input.key] = domain;
    } else values[input.key] = text;
  }
  const started = Date.now();
  const { data, empty, costCents } = await tregRequest(apiKey, "/call/" + action.endpoint, buildRequest(action, values), signal);
  const results = Object.fromEntries(action.outputs.map((o) => {
    return [o.key, empty ? null : outputValue(o, data, values.domain) ?? null];
  }));
  const found = Object.values(results).some((v) => v != null && v !== "");
  return {
    value: found ? "Found" : "Not found",
    outputs: mapConfiguredOutputs(config, results, data),
    provider: getIntegration(config.integrationKey)?.name, outcome: found ? "hit" : "miss", costCents,
    request: { endpoint: action.endpoint, inputs: values }, response: truncate(data), latencyMs: Date.now() - started,
  };
}
