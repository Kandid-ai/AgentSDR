import "server-only";

export class TregError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
  }
}

type Params = Record<string, unknown>;
export type TregRequest = { query?: Record<string, string>; body?: Params; method?: "POST" | "GET" };

export async function tregRequest(key: string, path: string, options: TregRequest = {}, signal?: AbortSignal) {
  if (!key || /\s/.test(key)) throw new TregError("Enter a valid Treg API key.", 400);
  const url = new URL("https://treg.to");
  url.pathname = path;
  url.search = new URLSearchParams(options.query).toString();
  const timeout = AbortSignal.timeout(30_000);
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(url, {
      method: options.method ?? (options.body ? "POST" : "GET"),
      headers: { "X-Treg-Token": key, "Content-Type": "application/json" },
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: "no-store",
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    payload = await response.json().catch(() => null);
  } catch {
    throw new TregError("Could not reach Treg. Try again.");
  }

  const data: Params = payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Params : {};
  const micro = Number(response.headers.get("X-Treg-Cost-Micro"));
  const costCents = Number.isSafeInteger(micro) && micro > 0 ? micro / 10000 : 0;
  // Never surface an upstream response, request URL or credentials in an error.
  if (data.error_code === "PLAN_REQUIRED") throw new TregError("Try a different filter.", 400);
  if (response.status === 401 || response.status === 403) throw new TregError("Check the Treg connection.", 403);
  if (response.status === 402) throw new TregError("Insufficient Treg balance.", 402);
  if (response.status === 429) throw new TregError("Too many requests. Try again later.", 429);
  if (response.status < 500 && (response.headers.get("X-Treg-Result-State") === "empty" ||
      data.error_code === "NO_RESULTS" || data.error_code === "NO_MATCH")) {
    return { data: {}, empty: true, costCents };
  }
  if (response.status === 400 || response.status === 422) throw new TregError("Check the selected fields and values.", 400);
  if (!response.ok || !Object.keys(data).length || data.error === true || data.success === false ||
      response.headers.get("X-Treg-Upstream-Failed") === "1") {
    throw new TregError("Treg could not complete the request.");
  }
  return { data, empty: data.found === false, costCents };
}

export async function verifyTreg(apiKey: string) {
  const { data } = await tregRequest(apiKey, "/auth/me");
  const id = Number(data.org_id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new TregError("Use a Treg team API key.", 400);
  return id;
}

export async function tregBalance(apiKey: string) {
  const id = await verifyTreg(apiKey);
  const { data } = await tregRequest(apiKey, `/orgs/${id}/balance`, { query: { limit: "1" } });
  if (typeof data.balance_micro !== "number" || !Number.isSafeInteger(data.balance_micro)) {
    throw new TregError("Could not read the Treg balance.");
  }
  return data.balance_micro;
}
