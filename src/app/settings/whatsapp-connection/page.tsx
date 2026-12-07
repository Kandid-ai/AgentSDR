import { ConnectionSettingsPage } from "@/components/settings/ChannelSettingsPages";
import { RecorderExtensionCard } from "@/components/settings/RecorderExtensionCard";

export const metadata = { title: "WhatsApp integrations" };
export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <ConnectionSettingsPage
      platforms={[
        { platform: "gologin", note: "What WhatsApp needs: every number runs in a GoLogin browser profile that AgentSDR creates when you add the number (Settings → WhatsApp → Numbers)." },
        { platform: "r2" },
        { platform: "calcom", note: "Only needed for AI calling campaigns that book meetings: tells them when a lead books.", webhookUrl: true },
        { platform: "unipile", note: "Not needed for WhatsApp any more: it stays connected for LinkedIn, and for any WhatsApp number still linked through it. Changing it here changes it for LinkedIn too." },
      ]}
      title="WhatsApp integrations"
      description="GoLogin runs your WhatsApp numbers: AgentSDR opens each number's WhatsApp Web in its own browser profile on the call worker. Calls are recorded and stored in your Cloudflare R2 bucket, along with contact photos. Transcription uses the model chosen in AI provider."
    >
      <RecorderExtensionCard />
    </ConnectionSettingsPage>
  );
}
