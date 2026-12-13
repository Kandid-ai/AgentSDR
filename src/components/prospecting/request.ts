import type { ProspectRequest } from "@/lib/prospecting/types";

export async function request<T>(body: ProspectRequest, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/prospecting", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || "Could not complete the request.");
  return result;
}
