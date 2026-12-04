import DealFieldSettings from "@/components/crm/DealFieldSettings";
import { SettingsPage } from "@/components/settings/SettingsPage";
import { requirePageOrgContext } from "@/lib/auth/context";

export const metadata = { title: "Deal fields" };
export const dynamic = "force-dynamic";

/** Deal fields settings: the fields on a deal, loaded client-side from /api/crm/fields. */
export default async function DealFieldSettingsPage() {
  await requirePageOrgContext();

  return (
    <SettingsPage
      title="Deal fields"
      description="Fields on a deal, e.g. Store URL, Plan, Monthly value — shown on the record's Deal card and as Funnel list columns."
    >
      <DealFieldSettings />
    </SettingsPage>
  );
}
