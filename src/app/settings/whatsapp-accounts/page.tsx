import { WhatsappNumbersSettings } from "@/components/settings/whatsappNumbers/WhatsappNumbersSettings";
import { requirePageOrgContext } from "@/lib/auth/context";
import { channelRules } from "@/lib/channels/rules.server";
import { isPlatformConnected } from "@/lib/platform/credentials";
import { runInOrganization } from "@/lib/tenancy/scope";

export const dynamic = "force-dynamic";

export const metadata = { title: "WhatsApp numbers" };

/**
 * Every WhatsApp number: the ones AgentSDR runs itself on the call worker
 * (calling stations, outreach or customer), and below them any still
 * connected through Unipile.
 */
export default async function WhatsappNumbersPage() {
  const ctx = await requirePageOrgContext();
  const { rules, gologinConnected } = await runInOrganization(ctx.organizationId, async () => ({
    rules: await channelRules("whatsapp"),
    gologinConnected: await isPlatformConnected("gologin"),
  }));
  return (
    <WhatsappNumbersSettings
      rules={{ warmupHours: rules.warmupHours, newChatsPerDay: rules.newChatsPerDay, secondsBetweenSends: rules.secondsBetweenSends }}
      gologinConnected={gologinConnected}
    />
  );
}
