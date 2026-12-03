"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/apiClient";
import type { Conversation } from "@/lib/types";

export interface ChatTag {
  tag_id: string;
  name: string;
  color: string;
}

export interface ConversationTagManager {
  tags: ChatTag[];
  canEdit: boolean;
  busy: boolean;
  error: string;
  tagIdsOf: (conversation: Conversation) => string[];
  toggleTag: (conversation: Conversation, tagId: string, on: boolean) => Promise<void>;
  clearTags: (conversation: Conversation) => Promise<void>;
  reload: () => Promise<void>;
}

export function useConversationTags(
  scope: "tickets" | "botworker",
  canEdit: boolean,
  onChanged?: () => void | Promise<void>,
): ConversationTagManager {
  const [tags, setTags] = useState<ChatTag[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [overrides, setOverrides] = useState<Record<string, { base: string; ids: string[] }>>({});

  const reload = useCallback(async () => {
    try {
      const response = await api().get<{ rows: ChatTag[] }>("/chat-tags");
      setTags(response.data.rows || []);
      setError("");
    } catch {
      setTags([]);
      setError("โหลดรายการแท็กไม่สำเร็จ กรุณาลองอีกครั้ง");
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const tagIdsOf = useCallback((conversation: Conversation) => {
    const current = conversation.tag_ids || [];
    const override = overrides[conversation.id];
    return override && override.base === current.join(",") ? override.ids : current;
  }, [overrides]);

  const toggleTag = useCallback(async (conversation: Conversation, tagId: string, on: boolean) => {
    if (!canEdit || busy) return;
    setBusy(true);
    setError("");
    try {
      await api().patch("/conversation-tags", {
        scope, conversation_id: conversation.id, tag_id: tagId, on,
      });
      const current = tagIdsOf(conversation);
      const ids = on
        ? (current.includes(tagId) ? current : [...current, tagId])
        : current.filter((id) => id !== tagId);
      setOverrides((previous) => ({
        ...previous,
        [conversation.id]: { base: (conversation.tag_ids || []).join(","), ids },
      }));
      void Promise.resolve(onChanged?.()).catch(() => {});
    } catch {
      setError("บันทึกแท็กไม่สำเร็จ กรุณาลองอีกครั้ง");
    } finally {
      setBusy(false);
    }
  }, [busy, canEdit, onChanged, scope, tagIdsOf]);

  const clearTags = useCallback(async (conversation: Conversation) => {
    if (!canEdit || busy) return;
    setBusy(true);
    setError("");
    try {
      await api().patch("/conversation-tags", { scope, conversation_id: conversation.id, clear: true });
      setOverrides((previous) => ({
        ...previous,
        [conversation.id]: { base: (conversation.tag_ids || []).join(","), ids: [] },
      }));
      void Promise.resolve(onChanged?.()).catch(() => {});
    } catch {
      setError("ถอดแท็กไม่สำเร็จ กรุณาลองอีกครั้ง");
    } finally {
      setBusy(false);
    }
  }, [busy, canEdit, onChanged, scope]);

  return { tags, canEdit, busy, error, tagIdsOf, toggleTag, clearTags, reload };
}
