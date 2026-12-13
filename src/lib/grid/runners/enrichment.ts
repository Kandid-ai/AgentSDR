import { getIntegrationAction } from "@/lib/integrations/catalog";
import { enrichRow } from "@/lib/integrations/treg/actions";
import { getPlatformCredentials } from "@/lib/platform/credentials";
import type { EnrichmentConfig } from "../types";
import { PermanentRunError, type ColumnRunner } from "./types";

export const enrichmentRunner: ColumnRunner<EnrichmentConfig> = {
  type: "enrichment",
  resolveDeps(config) {
    return [...new Set(Object.values(config.inputs).map((binding) => binding.columnKey))];
  },
  async run(config, row, ctx) {
    const credentials = await getPlatformCredentials("treg");
    if (!credentials) throw new PermanentRunError("Connect Treg in Settings → Data → Connection.");
    try {
      return await enrichRow(config, row, credentials.apiKey, ctx.signal ?? AbortSignal.timeout(ctx.timeoutMs), ctx.cellMeta);
    } catch (error) {
      // A timed-out request may already have been billed. Never retry paid calls automatically.
      throw new PermanentRunError(error instanceof Error ? error.message : "Enrichment failed.");
    }
  },
  estimateCost(config) {
    return (getIntegrationAction(config.integrationKey, config.actionKey)?.price ?? 0) * 100;
  },
};
