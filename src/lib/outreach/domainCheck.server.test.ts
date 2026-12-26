import { describe, expect, test } from "bun:test";
import { cachedDomainRecords } from "./domainCheck.server";
import type { DomainDnsRecords } from "./domainCheck";

const good: DomainDnsRecords = { mx: ["aspmx.l.google.com"], txt: ["v=spf1 include:_spf.google.com ~all"], dkimGoogle: ["v=DKIM1; k=rsa; p=x"], dmarc: ["v=DMARC1; p=none"] };
const failed: DomainDnsRecords = { mx: null, txt: null, dkimGoogle: null, dmarc: null };

function counter(records: DomainDnsRecords) {
  const calls = { n: 0 };
  return { calls, read: async () => { calls.n += 1; return records; } };
}

describe("sending domain DNS cache", () => {
  test("a page load reuses a recent answer instead of asking DNS again", async () => {
    const { calls, read } = counter(good);
    const t = 1_000_000;
    await cachedDomainRecords("reuse.test", { now: t, read });
    await cachedDomainRecords("reuse.test", { now: t + 5 * 60_000, read });
    expect(calls.n).toBe(1);
    await cachedDomainRecords("reuse.test", { now: t + 11 * 60_000, read });
    expect(calls.n).toBe(2);
  });

  test("Check again looks again, but not more than every 30 seconds", async () => {
    const { calls, read } = counter(good);
    const t = 2_000_000;
    await cachedDomainRecords("fresh.test", { now: t, read });
    await cachedDomainRecords("fresh.test", { now: t + 10_000, fresh: true, read });
    expect(calls.n).toBe(1);
    await cachedDomainRecords("fresh.test", { now: t + 31_000, fresh: true, read });
    expect(calls.n).toBe(2);
  });

  test("a failed lookup is kept only for a minute", async () => {
    const { calls, read } = counter(failed);
    const t = 3_000_000;
    await cachedDomainRecords("hiccup.test", { now: t, read });
    await cachedDomainRecords("hiccup.test", { now: t + 30_000, read });
    expect(calls.n).toBe(1);
    await cachedDomainRecords("hiccup.test", { now: t + 61_000, read });
    expect(calls.n).toBe(2);
  });

  test("requests at the same moment share one lookup", async () => {
    const { calls, read } = counter(good);
    await Promise.all([1, 2, 3].map(() => cachedDomainRecords("together.test", { now: 4_000_000, read })));
    expect(calls.n).toBe(1);
  });
});
