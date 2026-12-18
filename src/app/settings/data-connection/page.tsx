import { PlatformConnection } from "@/components/settings/PlatformConnection";
import { SettingsPage } from "@/components/settings/SettingsPage";
import { can, requirePageOrgContext } from "@/lib/auth/context";
import { isDemoMode } from "@/lib/demo/mode";
import { tregBalance } from "@/lib/integrations/treg/client";
import { getPlatformCredentials, listPlatformStatus } from "@/lib/platform/credentials";
import { runInOrganization } from "@/lib/tenancy/scope";

export const dynamic = "force-dynamic";
export const metadata = { title: "Data connection" };

export default async function DataConnectionPage() {
  const ctx = await requirePageOrgContext();
  const canManage = !isDemoMode() && can(ctx, { integrations: ["manage"] });
  const status = await runInOrganization(ctx.organizationId, async () => {
    const current = (await listPlatformStatus()).find((s) => s.key === "treg")!;
    if (canManage && current.connected) {
      const key = await getPlatformCredentials("treg").catch(() => null);
      if (key) current.balanceMicro = await tregBalance(key.apiKey).catch(() => undefined);
    }
    return current;
  });
  return (
    <SettingsPage title="Data connection" description="" width="narrow">
      <PlatformConnection platformKey="treg" status={status} canManage={canManage} />
    </SettingsPage>
  );
}
