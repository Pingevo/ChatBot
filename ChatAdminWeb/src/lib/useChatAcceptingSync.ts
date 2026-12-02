"use client";

import { api } from "./apiClient";
import { usePolling } from "./usePolling";

export function useChatAcceptingSync(adminId: string | undefined, setAcceptingChats: (accepting: boolean) => void): void {
  usePolling(async () => {
    if (!adminId) return;
    try {
      const response = await api().get<{ rows: { admin_id: string; current_state: string }[] }>("/team/chat-status");
      const state = response.data.rows.find((row) => row.admin_id === adminId)?.current_state;
      if (state === "accepting") setAcceptingChats(true);
      if (state === "paused") setAcceptingChats(false);
    } catch {
      // Preserve the last known state while the status endpoint is unavailable.
    }
  }, 60_000, { enabled: !!adminId, immediate: true, restartKey: adminId });
}
