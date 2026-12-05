import "server-only";
import { getProfile } from "@/services/unipile.service";
import { linkedinProfileUrl, type InboundMention } from "./inboundText";

const LOOKUP_TIMEOUT_MS = 8_000;

/**
 * Each @mentioned person's public LinkedIn profile, looked up through the
 * receiving account (`GET /users/{provider id}`). A lookup that fails or times
 * out falls back to the provider-id link: it still opens the profile for a
 * person, and referralRules never takes it for a public identity. Never throws,
 * so a slow or failing Unipile cannot lose the reply.
 */
export async function resolveMentionLinks(
  mentions: InboundMention[],
  unipileAccountId: string,
  log: (message: string) => void = () => {},
): Promise<Array<{ name: string; url: string }>> {
  return Promise.all(mentions.map(async (mention) => {
    try {
      const profile = await Promise.race([
        getProfile(mention.providerId, unipileAccountId),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), LOOKUP_TIMEOUT_MS)),
      ]);
      if (profile.publicIdentifier) return { name: mention.name, url: linkedinProfileUrl(profile.publicIdentifier) };
      log(`Mention ${mention.name}: no public profile — keeping the provider-id link`);
    } catch (error) {
      log(`Mention ${mention.name}: profile lookup failed (${error instanceof Error ? error.message : String(error)}) — keeping the provider-id link`);
    }
    return { name: mention.name, url: linkedinProfileUrl(mention.providerId) };
  }));
}
