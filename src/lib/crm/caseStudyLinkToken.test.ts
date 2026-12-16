import { describe, expect, test } from "bun:test";
import {
  bodyHasCodedCaseStudyLink,
  caseStudyLinkFor,
  codePlainCaseStudyLinks,
  hasCaseStudyLinkToken,
  hasPlainCaseStudyLink,
  isOurCaseStudyUrl,
  parseCaseStudyUrl,
  replaceCaseStudyLinkToken,
  replaceCaseStudyLinkTokenInHtml,
} from "./caseStudyLinkToken";

const PAGE = "https://kandid.ai/dynamic-storefront";
const LINK = `${PAGE}?c=abcde`;

describe("the {{case_study_link}} token", () => {
  test("is found in any case, with spaces, in any body", () => {
    expect(hasCaseStudyLinkToken("See {{case_study_link}}")).toBe(true);
    expect(hasCaseStudyLinkToken(null, "<p>{{ CASE_STUDY_LINK }}</p>")).toBe(true);
    expect(hasCaseStudyLinkToken("{{booking_link}}", null, "")).toBe(false);
  });

  test("every occurrence in text becomes the link", () => {
    expect(replaceCaseStudyLinkToken("A {{case_study_link}} B {{ case_study_link }}.", LINK)).toBe(`A ${LINK} B ${LINK}.`);
    expect(replaceCaseStudyLinkToken("{{case_study_link}}", "https://x.test/$1&$&")).toBe("https://x.test/$1&$&");
  });

  test("in HTML it becomes a link, or the URL inside an attribute", () => {
    const withQuery = `${PAGE}?a=1&c=abcde`;
    expect(replaceCaseStudyLinkTokenInHtml("<p>{{case_study_link}}</p>", withQuery)).toBe(
      `<p><a href="${PAGE}?a=1&amp;c=abcde">${PAGE}?a=1&amp;c=abcde</a></p>`,
    );
    expect(replaceCaseStudyLinkTokenInHtml('<a href="{{case_study_link}}">Proof</a>', LINK)).toBe(`<a href="${LINK}">Proof</a>`);
    expect(replaceCaseStudyLinkTokenInHtml("<a href='{{ case_study_link }}'>x</a> {{case_study_link}}", LINK)).toBe(
      `<a href='${LINK}'>x</a> <a href="${LINK}">${LINK}</a>`,
    );
  });
});

describe("caseStudyLinkFor", () => {
  test("sets c and keeps other parameters and the hash", () => {
    expect(caseStudyLinkFor(PAGE, "abcde")).toBe(LINK);
    expect(caseStudyLinkFor(`${PAGE}?utm=x#proof`, "abcde")).toBe(`${PAGE}?utm=x&c=abcde#proof`);
    expect(caseStudyLinkFor(`${PAGE}?c=old&utm=x`, "abcde")).toBe(`${PAGE}?c=abcde&utm=x`);
  });
  test("is null for a URL that is not http(s)", () => {
    expect(caseStudyLinkFor("nonsense", "abcde")).toBeNull();
    expect(caseStudyLinkFor("ftp://kandid.ai/x", "abcde")).toBeNull();
  });
});

describe("isOurCaseStudyUrl", () => {
  test("same host ignoring www and same path ignoring a trailing slash", () => {
    expect(isOurCaseStudyUrl("https://www.kandid.ai/dynamic-storefront/", PAGE)).toBe(true);
    expect(isOurCaseStudyUrl("http://kandid.ai/dynamic-storefront?x=1", PAGE)).toBe(true);
    expect(isOurCaseStudyUrl("https://kandid.ai/other", PAGE)).toBe(false);
    expect(isOurCaseStudyUrl("https://kandid.ai/", PAGE)).toBe(false);
    expect(isOurCaseStudyUrl("https://example.com/dynamic-storefront", PAGE)).toBe(false);
  });
});

describe("plain links to the page", () => {
  test("uncoded links get the code (www, trailing slash, trailing punctuation)", () => {
    expect(codePlainCaseStudyLinks("See https://www.kandid.ai/dynamic-storefront/.", PAGE, "abcde")).toBe(
      "See https://www.kandid.ai/dynamic-storefront/?c=abcde.",
    );
    expect(codePlainCaseStudyLinks(`Look (${PAGE}), then reply`, PAGE, "abcde")).toBe(`Look (${LINK}), then reply`);
  });
  test("coded links and other pages are untouched", () => {
    const text = `Done ${PAGE}?c=zzzzz and https://kandid.ai/pricing and ${PAGE}?a=1&amp;b=2`;
    expect(codePlainCaseStudyLinks(text, PAGE, "abcde")).toBe(text);
    expect(hasPlainCaseStudyLink(text, PAGE)).toBe(false);
  });
  test("HTML href and visible text are both coded", () => {
    expect(codePlainCaseStudyLinks(`<a href="${PAGE}">${PAGE}</a>`, PAGE, "abcde")).toBe(`<a href="${LINK}">${LINK}</a>`);
  });
  test("hasPlainCaseStudyLink", () => {
    expect(hasPlainCaseStudyLink(`Hi ${PAGE}`, PAGE)).toBe(true);
    expect(hasPlainCaseStudyLink(null, PAGE)).toBe(false);
  });
});

describe("bodyHasCodedCaseStudyLink", () => {
  test("only with this record's code on the page", () => {
    expect(bodyHasCodedCaseStudyLink(`See ${LINK}.`, PAGE, "abcde")).toBe(true);
    expect(bodyHasCodedCaseStudyLink(`See ${PAGE}?c=other`, PAGE, "abcde")).toBe(false);
    expect(bodyHasCodedCaseStudyLink(`See https://kandid.ai/pricing?c=abcde`, PAGE, "abcde")).toBe(false);
    expect(bodyHasCodedCaseStudyLink(null, PAGE, "abcde")).toBe(false);
  });
});

describe("parseCaseStudyUrl", () => {
  test("accepts a URL, trims it, and treats empty as none", () => {
    expect(parseCaseStudyUrl(`  ${PAGE} `)).toEqual({ ok: true, value: PAGE });
    expect(parseCaseStudyUrl("  ")).toEqual({ ok: true, value: null });
    expect(parseCaseStudyUrl(null)).toEqual({ ok: true, value: null });
  });
  test("rejects text that is not an http(s) URL", () => {
    expect(parseCaseStudyUrl(5)).toEqual({ ok: false, error: "The case study link must be text" });
    expect(parseCaseStudyUrl("kandid.ai/x")).toMatchObject({ ok: false });
    expect(parseCaseStudyUrl("ftp://kandid.ai/x")).toEqual({ ok: false, error: "The case study link must start with https:// or http://" });
    expect(parseCaseStudyUrl(`https://kandid.ai/${"a".repeat(500)}`)).toMatchObject({ ok: false });
  });
});
