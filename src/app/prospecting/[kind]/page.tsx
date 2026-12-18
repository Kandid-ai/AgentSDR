import { and, desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { PageContainer } from "@/components/page/PageHeader";
import { Prospecting } from "@/components/prospecting/Prospecting";
import { SavedSearches } from "@/components/prospecting/SavedSearches";
import { RequiresPlatform } from "@/components/settings/RequiresPlatform";
import { requirePageOrgContext } from "@/lib/auth/context";
import { db } from "@/lib/db";
import { isUuid } from "@/lib/grid/validate";
import { prospectSearches as searches } from "@/lib/prospecting/schema";
import { inOrg, runInOrganization } from "@/lib/tenancy/scope";

export const dynamic = "force-dynamic";
export const metadata = { title: "Prospecting" };

export default async function ProspectingPage({ params, searchParams }: {
  params: Promise<{ kind: string }>;
  searchParams: Promise<{ saved?: string; domains?: string }>;
}) {
  const ctx = await requirePageOrgContext();
  const { kind } = await params;
  const { saved, domains } = await searchParams;
  if (kind !== "people" && kind !== "companies" && kind !== "saved") notFound();
  const content = await runInOrganization(ctx.organizationId, async () => {
    if (kind === "saved") {
      const rows = await db.select({ id: searches.id, kind: searches.kind, name: searches.name })
        .from(searches).where(inOrg(searches)).orderBy(desc(searches.createdAt));
      return <PageContainer><SavedSearches searches={rows} /></PageContainer>;
    }
    if (saved && !isUuid(saved)) notFound();
    const [initial] = saved ? await db.select().from(searches)
      .where(and(inOrg(searches), eq(searches.kind, kind), eq(searches.id, saved))) : [];
    if (saved && !initial) notFound();
    const scope = kind === "people" && typeof domains === "string" ? domains.slice(0, 6500) : undefined;
    return (
      <RequiresPlatform platform="treg" className="px-4 py-5 sm:p-6 lg:px-8">
        <Prospecting key={[ctx.organizationId, kind, saved, scope].join("/")} kind={kind} initial={initial} domains={scope} />
      </RequiresPlatform>
    );
  });
  return <main className="h-full w-full overflow-y-auto bg-bg-white-0">{content}</main>;
}
