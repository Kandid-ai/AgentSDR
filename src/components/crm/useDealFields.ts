"use client";

import { useEffect, useState } from "react";
import type { DealField, DealFieldsResponse } from "@/lib/crm/dealFields";

const NO_FIELDS: DealField[] = [];
/** Shown at once from the cache, and read again on the next mount after this long. */
const FRESH_MS = 60_000;

let cached: DealField[] | null = null;
let cachedAt = 0;
let inflight: Promise<DealField[]> | null = null;

function loadDealFields(): Promise<DealField[]> {
  inflight ??= fetch("/api/crm/fields", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() as Promise<DealFieldsResponse> : { fields: NO_FIELDS }))
    .then((body) => { cached = Array.isArray(body.fields) ? body.fields : NO_FIELDS; cachedAt = Date.now(); return cached; })
    .catch(() => cached ?? NO_FIELDS)
    .finally(() => { inflight = null; });
  return inflight;
}

/** After Settings → Deal fields changes a field: the next mount reads them again. */
export function invalidateDealFields(): void {
  cachedAt = 0;
}

/** The organization's active deal fields, fetched once and shared (re-read after a minute); empty on failure. */
export function useDealFields(): { fields: DealField[]; loading: boolean } {
  const [state, setState] = useState<{ fields: DealField[]; loading: boolean }>(() => cached ? { fields: cached, loading: false } : { fields: NO_FIELDS, loading: true });
  useEffect(() => {
    if (cached && Date.now() - cachedAt < FRESH_MS) return;
    let live = true;
    void loadDealFields().then((fields) => { if (live) setState({ fields, loading: false }); });
    return () => { live = false; };
  }, []);
  return state;
}
