import type { ActionInputDefinition, IntegrationActionDefinition, IntegrationDefinition } from "./types";

const input = (key: string, name: string, valueType: ActionInputDefinition["valueType"] = "text"): ActionInputDefinition => ({
  key, name, valueType, required: true,
  acceptedColumnTypes: [valueType === "domain" ? "url" : valueType === "prospect" ? "text" : valueType],
});
const domain = input("domain", "Company domain", "domain");
const profile = (key: string) => input(key, "LinkedIn URL", "url");
const email = input("email", "Email", "email");
const fullName = input("full_name", "Full name");

const fields = {
  name: "Full name", email: "Work email", phone: "Phone", linkedin: "LinkedIn URL",
  title: "Job title", status: "Status", score: "Score", company: "Company", domain: "Domain",
  industry: "Industry", size: "Employees", description: "Description", content: "Content",
  location: "Location", website: "Website", firstName: "First name", lastName: "Last name",
};

type Action = IntegrationActionDefinition;
function action(
  key: string, name: string, price: number, inputs: ActionInputDefinition[],
  paths: Partial<Record<keyof typeof fields, string>>, format: Action["format"] = "body",
  endpoint = key,
): Action {
  return {
    key, name, price, inputs, format, endpoint, docsUrl: "",
    category: key.startsWith("companies.") ? "enrich-company-info" : key.startsWith("web.") ? "extract" : "enrich-person-info",
    outputs: Object.entries(paths).map(([key, path]) => ({
      key, name: fields[key as keyof typeof fields], path,
      columnType: key === "email" ? "email" : ["linkedin", "website", "domain"].includes(key) ? "url" : key === "score" ? "number" : "text",
    })),
  };
}

function provider(key: string, name: string, domain: string, actions: Action[]): IntegrationDefinition {
  return {
    key, name, iconText: name.slice(0, 2), websiteUrl: "https://" + domain, iconBackground: "#fff",
    actions: actions.map((a) => ({ ...a, endpoint: key + "." + a.endpoint, docsUrl: "https://treg.to/tools/" + key })),
  };
}
const verify = "Verify email";
const find = "Find work email";
const phone = "Find phone number";
const company = "Enrich company";
const person = "Enrich person";
const prospeoCompany = { company: "/company/name", domain: "/company/domain", industry: "/company/industry" };
const prospeoContact = { name: "/person/full_name", linkedin: "/person/linkedin_url", email: "/person/email/email", title: "/person/current_job_title" };
const prospeoActions = [input("person_id", "Full name", "prospect"), profile("linkedin_url")].flatMap((source) => {
  const suffix = source.valueType === "prospect" ? " from Prospecting" : " by LinkedIn";
  return [
    action("people.email." + source.key, find + suffix, 0.0245, [source], prospeoContact, "prospeo", "people.email.find"),
    action("people.phone." + source.key, phone + suffix, 0.245, [source], { phone: "/person/mobile/mobile", ...prospeoContact }, "prospeo", "people.phone.find"),
  ];
});

// The supported subset of Treg's shared-key catalog. Prices are estimates in USD.
// Receipt amounts from Treg, including free and previously paid results, prevail.
export const INTEGRATIONS: readonly IntegrationDefinition[] = [
  provider("prospeo", "Prospeo", "prospeo.io", [
    ...prospeoActions,
    action("companies.enrich", company, 0.0245, [input("company_website", "Company domain", "domain")], { ...prospeoCompany, size: "/company/employee_count", description: "/company/description" }, "prospeo"),
    action("people.enrich", person, 0.0245, [email], { ...prospeoContact, ...prospeoCompany }, "prospeo"),
  ]),
  provider("apollo", "Apollo", "apollo.io", [
    action("companies.enrich", company, 0.026, [domain], { company: "/organization/name", industry: "/organization/industry", website: "/organization/website_url", size: "/organization/estimated_num_employees", linkedin: "/organization/linkedin_url" }, "query"),
    action("people.enrich", person, 0.026, [email], { name: "/person/name", title: "/person/title", linkedin: "/person/linkedin_url", company: "/person/organization/name" }, "postQuery"),
  ]),
  provider("aiark", "AI Ark", "ai-ark.com", [
    action("people.email.find", find, 0.005267, [profile("url")], { email: "/data/email/output/0/address", status: "/data/email/output/0/status" }),
    action("people.phone.find", phone, 0.026335, [profile("linkedin")], { phone: "/data/data/0/0" }),
    action("people.enrich", person, 0.0026335, [input("search", "Email", "email")], { name: "/profile/full_name", title: "/profile/title", linkedin: "/link/linkedin", domain: "/company/link/domain" }),
  ]),
  provider("blitzapi", "BlitzAPI", "blitz-api.ai", [
    action("people.email.find", find, 0.001, [profile("person_linkedin_url")], { email: "/email" }),
    action("people.phone.find", "Find US phone number", 0.001, [profile("person_linkedin_url")], { phone: "/phone" }),
    action("people.enrich", person, 0.001, [profile("person_linkedin_url")], { name: "/person/full_name", title: "/person/headline", location: "/person/location/city" }),
    action("companies.enrich", company, 0.001, [input("company_linkedin_url", "Company LinkedIn URL", "url")], { company: "/company/name", domain: "/company/domain", industry: "/company/industry" }),
  ]),
  provider("companyenrich", "CompanyEnrich", "companyenrich.com", [
    action("companies.enrich", company, 0.0588, [domain], { company: "/name", industry: "/industry", description: "/description", website: "/website" }, "query"),
  ]),
  provider("contactout", "ContactOut", "contactout.com", [
    action("companies.enrich", company, 0.02, [domain], { company: "/companies/{domain}/name", website: "/companies/{domain}/website", description: "/companies/{domain}/description" }, "domains"),
  ]),
  provider("findymail", "Findymail", "findymail.com", [
    action("search.name", find, 0.0198, [input("name", "Full name"), domain], { email: "/contact/email", linkedin: "/contact/linkedin_url", title: "/contact/job_title" }),
    action("search.phone", phone, 0.198, [profile("linkedin_url")], { phone: "/phone" }),
    action("companies.enrich", company, 0.0198, [domain], { company: "/name", industry: "/industry", linkedin: "/linkedin_url" }, "body", "search.company"),
  ]),
  provider("firecrawl", "Firecrawl", "firecrawl.dev", [
    action("web.scrape", "Extract website content", 0.005, [input("url", "Website", "url")], { content: "/data/markdown", website: "/data/metadata/sourceURL" }, "markdown"),
  ]),
  provider("hunter", "Hunter", "hunter.io", [
    action("people.email.find", find, 0.0245, [domain, fullName], { email: "/data/email", score: "/data/score" }, "query"),
    action("people.email.verify", verify, 0.01225, [email], { status: "/data/status", score: "/data/score" }, "query"),
    action("companies.enrich", company, 0.0049, [domain], { company: "/data/name", industry: "/data/category/industry", description: "/data/description" }, "query"),
    action("people.enrich", person, 0.0049, [email], { name: "/data/name/fullName", location: "/data/location", title: "/data/employment/title" }, "query"),
  ]),
  provider("icypeas", "Icypeas", "icypeas.com", [
    action("people.phone.find", phone, 0.38, [profile("profileUrl")], { phone: "/phones/0" }),
    action("people.enrich", person, 0.0285, [profile("url")], { firstName: "/result/firstname", lastName: "/result/lastname", title: "/result/headline" }, "query"),
    action("companies.enrich", company, 0.0095, [input("url", "Company LinkedIn URL", "url")], { company: "/result/name", description: "/result/description", location: "/result/address/addressLocality" }, "query"),
  ]),
  provider("leadmagic", "LeadMagic", "leadmagic.io", [
    action("people.email.find", find, 0.025, [fullName, domain], { email: "/email", status: "/status" }),
    action("people.phone.find", phone, 0.125, [profile("profile_url")], { phone: "/mobile_number" }),
    action("people.email.verify", verify, 0.00625, [email], { status: "/email_status" }),
    action("people.enrich", person, 0.025, [profile("profile_url")], { name: "/full_name", title: "/professional_title", company: "/company_name" }),
    action("companies.enrich", company, 0.025, [input("company_domain", "Company domain", "domain")], { company: "/companyName", location: "/locations/0/country" }),
  ]),
  provider("lusha", "Lusha", "lusha.com", [
    action("companies.enrich", company, 0.2496, [domain], { company: "/results/0/name", website: "/results/0/homepageUrl", description: "/results/0/description" }, "companies"),
  ]),
  provider("millionverifier", "MillionVerifier", "millionverifier.com", [
    action("people.email.verify", verify, 0.00178, [email], { status: "/result" }, "query"),
  ]),
  provider("zerobounce", "ZeroBounce", "zerobounce.net", [
    action("people.email.verify", verify, 0.0138, [email], { status: "/status" }, "query"),
    action("people.email.find", find, 0.276, [domain, input("first_name", "First name"), input("last_name", "Last name")], { email: "/email" }, "query"),
  ]),
];

export const ACTION_CATEGORIES = [
  { key: "enrich-company-info", name: "Enrich company info" },
  { key: "enrich-person-info", name: "Enrich person info" },
  { key: "extract", name: "Extract" },
];

export function getIntegration(key: string) {
  return INTEGRATIONS.find((integration) => integration.key === key) ?? null;
}

export function getIntegrationAction(integrationKey: string, actionKey: string) {
  return getIntegration(integrationKey)?.actions.find((action) => action.key === actionKey) ?? null;
}
