import "server-only";
import { Resolver } from "node:dns/promises";
import { db } from "@/lib/db";
import { DEMO_DOMAIN_RECORDS, isDemoMode } from "@/lib/demo/mode";
import { inOrg } from "@/lib/tenancy/scope";
import { mailboxes } from "./schema";
import { evaluateDomain, GOOGLE_DKIM_SELECTOR, sendingDomains, type DomainCheckResult, type DomainDnsRecords } from "./domainCheck";

/**
 * A lookup's answer: the records, or why there are none. ENODATA means the
 * name exists without that record type; ENOTFOUND means the name does not
 * exist, which for _dmarc.<domain> or a DKIM selector is the normal way to
 * say "no record". Anything else (timeouts, refused) is a failed lookup.
 */
type Answer<T> = { records: T[] } | { none: "ENODATA" | "ENOTFOUND" } | { failed: true };

async function lookup<T>(fn: () => Promise<T[]>): Promise<Answer<T>> {
  try {
    return { records: await fn() };
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "ENODATA") return { none: "ENODATA" };
    if (code === "ENOTFOUND" || code === "NXDOMAIN") return { none: "ENOTFOUND" };
    return { failed: true };
  }
}

function recordsOf<T>(answer: Answer<T>): T[] | null {
  if ("records" in answer) return answer.records;
  return "none" in answer ? [] : null;
}

export async function readDomainRecords(domain: string): Promise<DomainDnsRecords> {
  const dns = new Resolver({ timeout: 4_000, tries: 2 });
  const txt = (name: string) => lookup(async () => (await dns.resolveTxt(name)).map((chunks) => chunks.join("")));
  const [mx, rootTxt, dkimGoogle, dmarc] = await Promise.all([
    lookup(async () => (await dns.resolveMx(domain)).sort((a, b) => a.priority - b.priority).map((record) => record.exchange)),
    txt(domain),
    txt(`${GOOGLE_DKIM_SELECTOR}._domainkey.${domain}`),
    txt(`_dmarc.${domain}`),
  ]);
  // A domain that mailboxes send from exists. If the resolver says it does
  // not, the resolver is what is wrong (or unreachable): report every check
  // as not checked rather than as missing.
  const domainMissing = "none" in mx && mx.none === "ENOTFOUND" && "none" in rootTxt && rootTxt.none === "ENOTFOUND";
  if (domainMissing) return { mx: null, txt: null, dkimGoogle: null, dmarc: null };
  return { mx: recordsOf(mx), txt: recordsOf(rootTxt), dkimGoogle: recordsOf(dkimGoogle), dmarc: recordsOf(dmarc) };
}

/**
 * DNS answers are public, so one cache serves every organization. A page load
 * reuses an answer for CACHE_MS; "Check again" (`fresh`) looks again, but not
 * more than once per FRESH_MIN_MS for a domain, so the button cannot be used
 * to fire lookups in a loop. An answer with a failed lookup is kept only
 * briefly, so a resolver hiccup does not stick.
 */
const CACHE_MS = 10 * 60 * 1000;
const FAILED_CACHE_MS = 60 * 1000;
const FRESH_MIN_MS = 30 * 1000;
const MAX_CACHED_DOMAINS = 1_000;
const cache = new Map<string, { at: number; records: Promise<DomainDnsRecords> }>();

function hasFailedLookup(records: DomainDnsRecords): boolean {
  return records.mx === null || records.txt === null || records.dkimGoogle === null || records.dmarc === null;
}

export async function cachedDomainRecords(
  domain: string,
  options: { fresh?: boolean; now?: number; read?: (domain: string) => Promise<DomainDnsRecords> } = {},
): Promise<DomainDnsRecords> {
  const now = options.now ?? Date.now();
  const hit = cache.get(domain);
  if (hit) {
    const age = now - hit.at;
    const records = await hit.records.catch(() => null);
    const ttl = records && !hasFailedLookup(records) ? CACHE_MS : FAILED_CACHE_MS;
    if (records && age < (options.fresh ? FRESH_MIN_MS : ttl)) return records;
  }
  // Concurrent requests for the same domain share one lookup.
  const records = (options.read ?? readDomainRecords)(domain);
  if (cache.size >= MAX_CACHED_DOMAINS && !cache.has(domain)) cache.delete(cache.keys().next().value as string);
  cache.set(domain, { at: now, records });
  return records;
}

/** Checks every domain the organization's mailboxes send from. `fresh`: "Check again", not a page load. */
export async function checkSendingDomains(options: { fresh?: boolean } = {}): Promise<DomainCheckResult[]> {
  const rows = await db.select({ emailAddress: mailboxes.emailAddress }).from(mailboxes).where(inOrg(mailboxes));
  return Promise.all(
    sendingDomains(rows.map((row) => row.emailAddress)).map(async ({ domain, mailboxes: addresses }) =>
      evaluateDomain(
        domain,
        // The demo's domains are fictional, so DNS knows nothing about them.
        isDemoMode() ? DEMO_DOMAIN_RECORDS : await cachedDomainRecords(domain, { fresh: options.fresh }),
        addresses,
      )),
  );
}
