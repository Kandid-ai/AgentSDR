import type { CallingStation, StationLauncher, StationPurpose } from "@/lib/calls/stationContract";

/**
 * How Settings → WhatsApp → Numbers talks about a number. Pure, so the words
 * are tested; the code still calls these "stations".
 */

/** The organization's rules (Settings → WhatsApp → Sending rules) the numbers follow. */
export type WhatsappNumberRules = { warmupHours: number; newChatsPerDay: number; secondsBetweenSends: number };

export const PURPOSE_LABEL: Record<StationPurpose, string> = {
  outreach: "Outreach — calls and messages",
  customer: "Customers — WhatsApp groups only",
};

export const LAUNCHER_LABEL: Record<StationLauncher, string> = {
  gologin_sdk: "GoLogin",
  gologin_cloud: "GoLogin Cloud",
  cloak: "CloakBrowser",
  local: "Local Chromium",
};

export type NumberStatusTone = "green" | "blue" | "orange" | "red" | "gray";
export type NumberStatus = { label: string; tone: NumberStatusTone; /** One line on what to do, when something is. */ hint: string | null };

type StatusInput = Pick<CallingStation, "status" | "link" | "openOn" | "phone" | "linkedPhone">;

/** The one status a number shows, most pressing first. */
export function numberStatus(station: StatusInput): NumberStatus {
  if (station.status === "banned") return { label: "Banned", tone: "red", hint: "WhatsApp banned this number. It can't call or message." };
  if (station.link) {
    if (station.link.qr) return { label: station.link.screenshot ? "Linking — scan the QR code" : "Linking — opening WhatsApp", tone: "blue", hint: null };
    return station.link.code
      ? { label: "Linking — type the code", tone: "blue", hint: null }
      : { label: "Linking — waiting for the code", tone: "blue", hint: null };
  }
  if (station.status === "paused") return { label: "Paused", tone: "orange", hint: null };
  if (station.status === "onboarding") return { label: "Needs linking", tone: "orange", hint: "Link it to WhatsApp from the phone that has this number." };
  if (station.status === "logged_out") return { label: "Logged out", tone: "red", hint: "WhatsApp logged it out. Link it again from the phone." };
  if (station.linkedPhone && station.linkedPhone !== station.phone) {
    return { label: "Linked to another number", tone: "red", hint: `WhatsApp is logged in as ${station.linkedPhone}, so this number won't call.` };
  }
  if (station.openOn) return { label: "Online on the worker", tone: "green", hint: null };
  return { label: "Linked — worker offline", tone: "gray", hint: "No call worker has it open right now. It comes online when one starts." };
}

/** Browser choices when adding a number ("Advanced"). */
export const ADD_BROWSER_CHOICES = ["gologin_auto", "gologin_existing", "cloak", "local"] as const;
export type AddBrowserChoice = (typeof ADD_BROWSER_CHOICES)[number];

export const ADD_BROWSER_LABEL: Record<AddBrowserChoice, string> = {
  gologin_auto: "GoLogin — created automatically",
  gologin_existing: "An existing GoLogin profile",
  cloak: "CloakBrowser",
  local: "Local Chromium (testing)",
};

/** What the create request carries for a browser choice. */
export function launcherForChoice(choice: AddBrowserChoice, profileId: string): { launcher: StationLauncher; gologinProfileId: string | null } {
  if (choice === "gologin_auto") return { launcher: "gologin_sdk", gologinProfileId: null };
  if (choice === "gologin_existing") return { launcher: "gologin_sdk", gologinProfileId: profileId.trim() || null };
  return { launcher: choice, gologinProfileId: null };
}
