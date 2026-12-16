/**
 * The `{{case_study_link}}` merge field of CRM messages: a draft (AI or a
 * person's) writes the token, and the send puts the organization's case study
 * page in its place with the record's own code as `?c=<code>`
 * (src/lib/crm/caseStudyLink.ts). The page reads `c` and passes it into every
 * Cal.com booking link as `metadata[c]`, so a booking made from it names the
 * record through the existing Cal.com webhook matching (meetings.ts). The code
 * is the record's booking code, the same one `{{booking_link}}` carries.
 *
 * Also the case study page setting's validation, shared by the settings route
 * and its form. Pure and import-free, so client components may use it.
 */

/** The token as it is written: what the draft prompt tells the model to use. */
export const CASE_STUDY_LINK_TOKEN = "{{case_study_link}}";

export const CASE_STUDY_URL_MAX_LENGTH = 500;

/** The page's query parameter that carries the record's code. */
const CODE_PARAM = "c";

/** `{{case_study_link}}`, in any case, with spaces allowed inside the braces. */
const TOKEN_SOURCE = String.raw`\{\{\s*case_study_link\s*\}\}`;
const tokenPattern = () => new RegExp(TOKEN_SOURCE, "gi");
/** The token where an attribute value is expected (`href="{{case_study_link}}"`): the bare URL goes there, not a link. */
const attributePattern = () => new RegExp(String.raw`(=\s*["']?)` + TOKEN_SOURCE, "gi");

export function hasCaseStudyLinkToken(...texts: readonly (string | null | undefined)[]): boolean {
  return texts.some((text) => !!text && tokenPattern().test(text));
}

/** Every `{{case_study_link}}` in a plain-text body becomes the link. */
export function replaceCaseStudyLinkToken(text: string, link: string): string {
  return text.replace(tokenPattern(), () => link);
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/**
 * Every `{{case_study_link}}` in an HTML body becomes a link to it — or,
 * inside an attribute (`<a href="{{case_study_link}}">`), just the URL.
 */
export function replaceCaseStudyLinkTokenInHtml(html: string, link: string): string {
  const escaped = escapeHtml(link);
  return html
    .replace(attributePattern(), (_, prefix: string) => `${prefix}${escaped}`)
    .replace(tokenPattern(), () => `<a href="${escaped}">${escaped}</a>`);
}

// --- The page's link with a code ------------------------------------------------

/** A URL in a message body; trailing sentence punctuation is not part of it. */
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}*_]+$/;

function parseUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

const bareHost = (url: URL) => url.hostname.toLowerCase().replace(/^www\./, "");
const barePath = (url: URL) => url.pathname.replace(/\/+$/, "").toLowerCase();

/** The page's URL with `c=<code>` set; other parameters and the hash stay. Null if the page is not an http(s) URL. */
export function caseStudyLinkFor(pageUrl: string, code: string): string | null {
  const url = parseUrl(pageUrl.trim());
  if (!url) return null;
  url.searchParams.set(CODE_PARAM, code);
  return url.toString();
}

/** A link to the case study page itself: same host (ignoring www.) and same path (a trailing slash does not matter). */
export function isOurCaseStudyUrl(candidate: string, pageUrl: string): boolean {
  const link = parseUrl(candidate);
  const page = parseUrl(pageUrl);
  return !!link && !!page && bareHost(link) === bareHost(page) && barePath(link) === barePath(page);
}

function eachPlainCaseStudyLink(text: string, pageUrl: string, replace: (url: string) => string): string {
  return text.replace(URL_PATTERN, (match) => {
    const trailing = match.match(TRAILING_PUNCTUATION)?.[0] ?? "";
    const url = trailing ? match.slice(0, -trailing.length) : match;
    // HTML-escaped query text we must not re-encode.
    if (url.includes("&amp;")) return match;
    const parsed = parseUrl(url);
    // Already coded (ours or someone's): left alone.
    if (!parsed || parsed.searchParams.has(CODE_PARAM)) return match;
    if (!isOurCaseStudyUrl(url, pageUrl)) return match;
    return replace(url) + trailing;
  });
}

/** True when the body links to the case study page without a code (a pasted link, not `{{case_study_link}}`). */
export function hasPlainCaseStudyLink(text: string | null | undefined, pageUrl: string): boolean {
  if (!text) return false;
  let found = false;
  eachPlainCaseStudyLink(text, pageUrl, (url) => {
    found = true;
    return url;
  });
  return found;
}

/**
 * Every uncoded link to the case study page gets the record's code, so a link
 * pasted by hand (or written by the AI despite the prompt) is tracked like
 * `{{case_study_link}}`. Works on plain text and on HTML (href values and
 * visible text alike).
 */
export function codePlainCaseStudyLinks(text: string, pageUrl: string, code: string): string {
  return eachPlainCaseStudyLink(text, pageUrl, (url) => caseStudyLinkFor(url, code) ?? url);
}

/** True when the body links to the case study page with exactly this record's code: what the send counts. */
export function bodyHasCodedCaseStudyLink(text: string | null | undefined, pageUrl: string, code: string): boolean {
  if (!text || !code) return false;
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = match[0].replace(TRAILING_PUNCTUATION, "");
    const parsed = parseUrl(url);
    if (parsed && parsed.searchParams.get(CODE_PARAM) === code && isOurCaseStudyUrl(url, pageUrl)) return true;
  }
  return false;
}

export type CaseStudyUrlParse = { ok: true; value: string | null } | { ok: false; error: string };

/** The CRM case study page setting: an http(s) URL, or empty for none. */
export function parseCaseStudyUrl(value: unknown): CaseStudyUrlParse {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: "The case study link must be text" };
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > CASE_STUDY_URL_MAX_LENGTH) {
    return { ok: false, error: `The case study link must be at most ${CASE_STUDY_URL_MAX_LENGTH} characters` };
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, error: "The case study link must be a full URL, like https://kandid.ai/dynamic-storefront" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, error: "The case study link must start with https:// or http://" };
  }
  return { ok: true, value: trimmed };
}
