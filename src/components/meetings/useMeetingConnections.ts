"use client";

import { useEffect, useState } from "react";

export type MeetingConnectionsState = {
  loaded: boolean;
  /** Someone in the organization has an active Google Calendar connection. */
  googleConnected: boolean;
  /** Someone in the organization has an active Fathom connection. */
  fathomConnected: boolean;
};

/**
 * Which meeting integrations the team has connected (GET /api/meetings/connections),
 * for the "(no recording)" label and the empty states. A failure reads as
 * nothing connected; the screens still work. `enabled` false skips the
 * request (the answer is then "not loaded").
 */
export function useMeetingConnections(enabled = true): MeetingConnectionsState {
  const [state, setState] = useState<MeetingConnectionsState>({ loaded: false, googleConnected: false, fathomConnected: false });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    fetch("/api/meetings/connections")
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        if (!live) return;
        const list = body && typeof body === "object" && Array.isArray((body as { connections?: unknown }).connections)
          ? (body as { connections: Array<{ provider?: unknown; status?: unknown }> }).connections
          : [];
        const active = (provider: string) => list.some((item) => item.provider === provider && item.status === "active");
        setState({ loaded: true, googleConnected: active("google_calendar"), fathomConnected: active("fathom") });
      })
      .catch(() => { if (live) setState({ loaded: true, googleConnected: false, fathomConnected: false }); });
    return () => { live = false; };
  }, [enabled]);
  return state;
}
