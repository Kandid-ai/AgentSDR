import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { INTEGRATIONS } from "../catalog";
import { buildRequest, enrichRow } from "./actions";
import { tregBalance, tregRequest, verifyTreg } from "./client";

const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });

describe("Treg", () => {
  test("checks the key and reads the team's balance without a data call", async () => {
    const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ org_id: 42 }))
      .mockResolvedValueOnce(Response.json({ balance_micro: 900000 }))
      .mockResolvedValueOnce(Response.json({ email: "identity@example.test" }));
    expect(await tregBalance("fixture")).toBe(900000);
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual(["https://treg.to/auth/me", "https://treg.to/orgs/42/balance?limit=1"]);
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ "X-Treg-Token": "fixture" });
    await expect(verifyTreg("fixture")).rejects.toThrow("team");
    fetch.mockRestore();
  });

  test("no retries, no raw upstream error or credential leakage", async () => {
    const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ message: "SECRET" }, { status: 402 }))
      .mockResolvedValueOnce(Response.json({ error_code: "NO_RESULTS" }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ message: "SECRET" }, { status: 500 }));
    await expect(tregRequest("SECRET", "/auth/me")).rejects.toThrow("Insufficient Treg balance.");
    expect((await tregRequest("fixture", "/call/prospeo.people.search")).empty).toBe(true);
    await expect(tregRequest("SECRET", "/auth/me")).rejects.toThrow("Treg could not complete the request.");
    expect(fetch).toHaveBeenCalledTimes(3);
    fetch.mockRestore();
  });

  test("catalog keys bind to provider endpoints and unique inputs and outputs", () => {
    const keys = new Set<string>();
    for (const provider of INTEGRATIONS) {
      for (const action of provider.actions) {
        const key = provider.key + "/" + action.key;
        expect(keys.has(key)).toBe(false);
        keys.add(key);
        expect(action.endpoint.startsWith(provider.key + ".")).toBe(true);
        expect(action.endpoint).toMatch(/^[a-z0-9.]+$/);
        expect(action.price).toBeGreaterThan(0);
        for (const fields of [action.inputs, action.outputs]) {
          expect(fields.length).toBeGreaterThan(0);
          expect(new Set(fields.map(f => f.key)).size).toBe(fields.length);
        }
        const request = buildRequest(action, Object.fromEntries(action.inputs.map(i => [i.key, "test"])));
        expect(request.body ?? request.query).toBeDefined();
      }
    }
  });

  test("a Prospecting lookup uses the imported person and skips missing or edited matches", async () => {
    const fetch = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ found: false }));
    const config = {
      integrationKey: "prospeo", actionKey: "people.email.person_id",
      inputs: { person_id: { source: "column", columnKey: "name" } }, outputs: { email: "email" },
    } as const;
    const meta = { name: { status: "idle", prospect: { kind: "people", id: "test-person", value: "Robin Test" } } } as const;
    await expect(enrichRow(config, { name: "Robin Test" }, "fixture")).rejects.toThrow("Full name");
    await expect(enrichRow(config, { name: "Other" }, "fixture", undefined, meta)).rejects.toThrow("Full name");
    expect(fetch).not.toHaveBeenCalled();
    const result = await enrichRow(config, { name: "Robin Test" }, "fixture", undefined, meta);
    expect(result.provider).toBe("Prospeo");
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body)).data).toEqual({ person_id: "test-person" });
    fetch.mockRestore();
  });

  test("an enrichment normalizes the domain, maps fields and accounts for actual spend", async () => {
    const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ company: { name: "Example" } },
      { headers: { "X-Treg-Cost-Micro": "24500" } }));
    const result = await enrichRow({
      integrationKey: "prospeo", actionKey: "companies.enrich",
      inputs: { company_website: { source: "column", columnKey: "website" } }, outputs: { company: "companyName" },
    }, { website: "https://www.example.test/products" }, "fixture");
    expect(result).toMatchObject({ outputs: { companyName: "Example" }, outcome: "hit", costCents: 2.45 });
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({ data: { company_website: "example.test" } });
    expect(JSON.stringify(result)).not.toContain("fixture");
    fetch.mockRestore();
  });
});
