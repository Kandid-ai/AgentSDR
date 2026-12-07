import { redirect } from "next/navigation";

/** Calling numbers became Settings → WhatsApp → Numbers (one list of every WhatsApp number); this keeps old links working. */
export default function Page() {
  redirect("/settings/whatsapp-accounts");
}
