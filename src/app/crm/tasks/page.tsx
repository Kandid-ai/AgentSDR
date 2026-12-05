import { redirect } from "next/navigation";

/**
 * Tasks used to be their own page. A step due on a lead is in Action required
 * (group `task`, Mark done on its Next step), so the old link goes there.
 */
export default function CrmTasksPage() {
  redirect("/crm/actions");
}
