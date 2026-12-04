"use client";
// Bot Worker — parallel sandbox ของ /tickets (state แยกผ่าน test_status_conversation[botworker]):
//   - ซ้าย: ChatList (เดียวกับ tickets — ดึงจาก /botworker/conversations)
//   - กลาง: BotWorkerChatPanel — แสดงแชท 4 สี (user/zaapi/admin/bot) + composer
//   - ขวา: ข้อมูล + ประวัติแชท (เหมือน tickets)
//
// ความแตกต่างจาก /tickets:
//   - รับเรื่อง/โยนงาน/ปิด/เปิด เขียน test store; reply เก็บ botworker_messages
//   - ส่ง Shopee ได้เฉพาะเมื่อ switch เฉพาะ Tickets/BotWorker เปิด
//   - แสดง 4 สี: user (เทา) + zaapi (เขียว) + admin (สี profile) + bot เรา (ฟ้า)
//   - ข้อความ bot มาจาก shadow_replies (ไม่ใช่ messages_shp)
import { SelectField } from "@/components/ui/SelectField";
import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { ArrowLeft, Info, X, PanelRightClose, PanelRightOpen, Bot, AlertCircle, Headset, RotateCcw, Lock, UserCog, ChevronDown } from "lucide-react";
import { ChatList, type InboxListFilters } from "@/components/chat/ChatList";
import { useConversationTags } from "@/lib/useConversationTags";
import { useInboxPins } from "@/lib/useInboxPins";
import { InfoTab } from "@/components/chat/InfoTab";
import { ChatLogTab } from "@/components/chat/ChatLogTab";
import { ProductsTab } from "@/components/chat/ProductsTab";
import { CloseChatModal } from "@/components/chat/CloseChatModal";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToastError } from "@/components/ui/Toast";
import { Avatar } from "@/components/ui/Avatar";
import { PlatformIcon } from "@/components/ui/PlatformIcon";
import { MessageContent } from "@/components/chat/MessageContent";
import { renderTablePng } from "@/lib/tablePng";
import { isMarkdownTableOnly } from "@/lib/markdownTableBlocks";
import { DateBanner, dayKey } from "@/components/shadow/DateBanner";
import { splitAnswerSegments } from "@/lib/answerSegments";
import { mergeBubbleResult } from "@/lib/reviewUi";
import { chatService, newChatRequestId, postOutboundChat } from "@/lib/services";
import { api } from "@/lib/apiClient";
import { usePolling } from "@/lib/usePolling";
import { useAuth } from "@/lib/authStore";
import { useChatAcceptingSync } from "@/lib/useChatAcceptingSync";
import { adminBubbleColor, adminBubbleTextColor, ZAAPI_COLOR, BOT_COLOR } from "@/lib/bubbleColors";
import { BOTWORKER_REVIEW_REASON_CATEGORIES, type Conversation, type ChatMessage, type ChatSendInput, type CloseHistoryRecord, type AdminUser, type ProblemCategory } from "@/lib/types";
import { ShopeeChatComposer } from "@/components/chat/ShopeeChatComposer";
import { useShopeeSendStatus } from "@/lib/useShopeeSendStatus";

type MobileView = "list" | "chat" | "info";

// ⚡ review — per-bubble contract (ตรง reviewService.ts)
interface ReviewBubble {
  bubble_id: string;
  ordinal: number;
  original_text: string;
  delivery_kind?: "text" | "table_image";
  edited_text?: string;
  decision: "pending" | "approved" | "edited_approved" | "rejected";
  decided_by?: string;
  decided_by_name?: string;
  decided_at?: string;
  approved_text?: string;
  rejection_category?: string;
  rejection_reason?: string;
  edit_history?: { before_text: string; after_text: string; reason_category?: string; reason_text?: string; actor: string; actor_name: string; at: string }[];
  delivery: { state: "not_requested" | "not_sent_switch_off" | "mock_sent" | "mock_failed" | "live_sending" | "live_sent" | "live_failed" | "live_unknown"; request_id?: string; receipt?: { provider: string; delivered: boolean; request_id?: string }; error?: string };
  card?: { item_id: string; delivery: { state: string; error?: string } };
}

interface HandoffReviewState {
  status: "pending" | "approving" | "approved" | "rejected";
  reason?: string;
  explanation?: string;
  reviewed_by_name?: string;
  reviewed_at?: string;
  rejection_category?: string;
  rejection_reason?: string;
  selected_admin_id?: string;
  selected_admin_name?: string;
  assignment_reason?: string;
  assignment_operation_id?: string;
  last_error?: string;
}

// ⚡ Phase 2T — unified message ที่ merge จาก messages_shp + shadow_replies
interface UnifiedMessage {
  id: string;
  conversation_id?: string;
  inbound_message_id?: string;
  role: "user" | "zaapi" | "bot" | "admin" | "system";
  text: string;
  timestamp: string;
  source: string;  // ⚡ ค่าจาก COLLECTIONS (ไม่ hardcode)
  admin_id?: string;
  admin_name?: string;
  products?: { item_id: string; name: string; price: number; image?: string }[];
  bot_source?: string;
  bot_model?: string;
  bot_elapsed_ms?: number;
  trigger_id?: string;
  mode?: string;
  origin?: string;
  image_desc?: string;
  bubble_color?: string; // ⚡ สี bubble ที่ admin เลือก (จาก botworker_messages)
  bot_products?: { item_id?: string; itemid?: string; name?: string; price?: number; image?: string; shop?: string; shop_id?: string; shopid?: string }[]; // ⚡ review — card attach
  review_bubbles?: ReviewBubble[]; // ⚡ review — frozen per-bubble state (absent = legacy draft)
  bot_handoff_required?: boolean;
  bot_handoff_reason?: string;
  bot_handoff_category?: string;
  bot_handoff_explanation?: string;
  bot_handoff_context?: { case_category?: string; troubleshooting_attempts?: string[]; product_name?: string };
  handoff_review?: HandoffReviewState;
  // ⚡ rich media (parsed from raw_payload) — เหมือน /tickets
  message_type?: string;
  media?: { type: string; url?: string; thumb_url?: string; thumb_width?: number; thumb_height?: number; duration_seconds?: number };
  delivery_status?: "internal" | "sent" | "failed" | "unknown";
  provider_message_id?: string;
  order_sn?: string;
  notification_text?: string;
  table?: { headers: string[]; rows: string[][] };
  bundle?: UnifiedMessage[];
}

export default function BotWorkerPage() {
  const { user } = useAuth();
  const { catchError } = useToastError();
  const { enabled: liveSendEnabled, refresh: refreshSendMode } = useShopeeSendStatus();
  const productRequestIdsRef = useRef<Map<string, string>>(new Map());
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  // ⚡ pagination — head (200 newest, poll 3s) + tail (load more on scroll)
  const [tail, setTail] = useState<Conversation[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // ⚡ server-side search — ส่ง q ไป API ให้ค้นที่ DB ทั้งหมด
  const [searchQuery, setSearchQuery] = useState("");
  const [listFilters, setListFilters] = useState<InboxListFilters>({
    platforms: [], shops: [], chatStatus: "all", msgStatus: "all", sort: "recent", tags: [],
  });
  const listFiltersParam = JSON.stringify(listFilters);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UnifiedMessage[]>([]);
  const [assignmentTimelineMessages, setAssignmentTimelineMessages] = useState<UnifiedMessage[]>([]);
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const [botWorkerAutoEnabled, setBotWorkerAutoEnabled] = useState(false);
  const [botWorkerAutoEnabledAt, setBotWorkerAutoEnabledAt] = useState<string | null>(null);
  const [showZaapiHistory, setShowZaapiHistory] = useState(true);
  const [canReview, setCanReview] = useState(false); // ⚡ BotWorker page access (server-derived)
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [mobileView, setMobileView] = useState<MobileView>("list");
  const [closeHistory, setCloseHistory] = useState<CloseHistoryRecord[]>([]);
  const [rightTab, setRightTab] = useState<"info" | "chatlog" | "products">("info");
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [chatFilter, setChatFilter] = useState<string>("all");
  const listQueryKey = JSON.stringify([chatFilter, searchQuery, listFiltersParam]);
  const { rows: pinnedConversations, refresh: refreshPins, canPin } = useInboxPins("botworker", chatFilter, searchQuery, listFiltersParam);
  const listQueryKeyRef = useRef(listQueryKey);
  const tailRef = useRef<Conversation[]>([]);
  const headRef = useRef<Conversation[]>([]);
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  // ⚡ D1-D3 — เพิ่ม close/reopen/handoff/transfer/accept เหมือน ticket
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [closing, setClosing] = useState(false);
  const [acceptingChats, setAcceptingChats] = useState<boolean>(user?.is_accepting_chats ?? true);
  useChatAcceptingSync(user?.role === "admin" ? user.admin_id : undefined, setAcceptingChats);
  const [togglingAccept, setTogglingAccept] = useState(false);

  // โหลด admins list
  useEffect(() => {
    if (user?.role === "admin") return;
    api().get<{ users: AdminUser[]; canEdit: boolean }>("/users/list").then((r) => {
      setAdmins(r.data.users || []);
    }).catch((e) => {
      catchError(e, "โหลดรายชื่อแอดมินไม่สำเร็จ");
      setAdmins([]);
    });
  }, [user?.role]);

  useEffect(() => {
    listQueryKeyRef.current = listQueryKey;
    tailRef.current = [];
    headRef.current = [];
    setConversations([]);
    setTail([]);
    setCursor(null);
    setHasMore(false);
  }, [listQueryKey]);

  // โหลด conversations (head — 200 ล่าสุด, poll 3 วิ)
  const loadConversations = useCallback(async () => {
    setLoadingConversations(true);
    try {
      const r = await api().get<{ rows: Conversation[]; total_count: number; has_more?: boolean; cursor?: string | null; bot_worker_enabled?: boolean; bot_worker_enabled_at?: string | null }>(
        "/botworker/conversations",
        { params: { limit: "200", include_count: "true", assigned_to: chatFilter, filters: listFiltersParam, ...(searchQuery ? { q: searchQuery } : {}) }, timeout: 45000 }
      );
      if (listQueryKeyRef.current !== listQueryKey) return;
      setBotWorkerAutoEnabled(r.data.bot_worker_enabled === true);
      setBotWorkerAutoEnabledAt(typeof r.data.bot_worker_enabled_at === "string" ? r.data.bot_worker_enabled_at : null);
      const rows = r.data.rows || [];
      const total = r.data.total_count ?? rows.length;
      const seen = new Set<string>();
      const deduped = rows.filter((c) => {
        if (seen.has(c.id)) return false;
        seen.add(c.id);
        return true;
      });
      const previousHead = headRef.current;
      headRef.current = deduped;
      setConversations(deduped);
      setTotalCount(total);
      const headIds = new Set(deduped.map((c) => c.id));
      const tailIds = new Set<string>();
      const candidates = tailRef.current.length ? [...previousHead, ...tailRef.current] : [];
      const retainedTail = candidates.filter((c) => {
        if (headIds.has(c.id) || tailIds.has(c.id)) return false;
        tailIds.add(c.id);
        return true;
      });
      tailRef.current = retainedTail;
      setTail(retainedTail);
      if (retainedTail.length === 0) {
        setHasMore(r.data.has_more ?? false);
        setCursor(r.data.cursor ?? null);
      }
    } catch (err) {
      console.error("load conversations failed", err);
      // ⚡ G-fix — ไม่ clear conversations เดิมเวลา poll ล้มเหลว (กันหน้าว่าง)
    } finally {
      setLoadingConversations(false);
    }
  }, [searchQuery, chatFilter, listFiltersParam, listQueryKey]);

  const chatTagManager = useConversationTags("botworker", canPin, () => {
    void loadConversations();
    void refreshPins();
  });

  // ⚡ loadMore — โหลด page ถัดไป (tail) ตอน scroll ใกล้ล่าง
  const loadMore = useCallback(async () => {
    if (!cursor || !hasMore || loadingMore) return;
    setLoadingMore(true);
    try {
      const r = await api().get<{ rows: Conversation[]; has_more?: boolean; cursor?: string | null }>(
        "/botworker/conversations",
        { params: { limit: "200", cursor, assigned_to: chatFilter, filters: listFiltersParam, ...(searchQuery ? { q: searchQuery } : {}) }, timeout: 45000 }
      );
      if (listQueryKeyRef.current !== listQueryKey) return;
      const rows = r.data.rows || [];
      const existingIds = new Set([...conversations.map((c) => c.id), ...tailRef.current.map((c) => c.id)]);
      const newRows = rows.filter((c) => {
        if (existingIds.has(c.id)) return false;
        existingIds.add(c.id);
        return true;
      });
      tailRef.current = [...tailRef.current, ...newRows];
      setTail(tailRef.current);
      setHasMore(r.data.has_more ?? false);
      setCursor(r.data.cursor ?? null);
    } catch (err) {
      console.error("load more failed", err);
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, hasMore, loadingMore, conversations, searchQuery, chatFilter, listFiltersParam, listQueryKey]);

  // ⚡ combined conversations = head + tail (deduped)
  const allConversations = useMemo(() => {
    const seen = new Set<string>();
    const result: Conversation[] = [];
    for (const c of [...pinnedConversations, ...conversations, ...tail]) {
      if (!seen.has(c.id)) {
        seen.add(c.id);
        result.push(c);
      }
    }
    return result;
  }, [pinnedConversations, conversations, tail]);
  const selected = conversations.find((c) => c.id === selectedId)
    ?? allConversations.find((c) => c.id === selectedId)
    ?? null;

  // ⚡ poll เดียวทำ initial load + refresh — immediate ยิงตอน mount/restart
  //   restartKey=loadConversations → searchQuery/chatFilter เปลี่ยน = effect เดิม refire
  //   (กัน overlap ระหว่าง initial fetch กับ poll tick — เหลือ mechanism เดียว)
  usePolling(loadConversations, 3000, { immediate: true, restartKey: loadConversations });

  // ⚡ Phase 2T — messages: clear ตอนเลือก/ยกเลิก conv (non-fetch effect)
  //   fetch เดียวอยู่ใน usePolling — immediate+restartKey=selectedId
  useEffect(() => {
    setMessages([]);
    setAssignmentTimelineMessages([]);
    setLoadingMessages(!!selectedId);
  }, [selectedId]);

  // ⚡ G-fix — message poll 3 วิ + timeout 30s กันล็อค (initial load อยู่ในนี้แล้ว)
  usePolling(
    useCallback(async () => {
      if (!selectedId) return;
      try {
        const r = await api().get<{ messages: UnifiedMessage[]; total: number; can_review?: boolean }>(
          `/botworker/conversations/${selectedId}/messages`,
          { params: { limit: "200" }, timeout: 30000 }
        );
        setCanReview(r.data.can_review === true);
        const seen = new Set<string>();
        setMessages((r.data.messages || []).filter((m) => {
          if (seen.has(m.id)) return false;
          seen.add(m.id);
          return true;
        }));
      } catch {
        // ignore — keep existing messages
      } finally {
        setLoadingMessages(false);
      }
    }, [selectedId]),
    3000,
    { enabled: !!selectedId, immediate: true, restartKey: selectedId }
  );

  usePolling(
    useCallback(async () => {
      if (!selectedId) return;
      try {
        const response = await api().get<{ timeline_events?: { id: string; text: string; timestamp: string }[] }>(
          `/botworker/conversations/${selectedId}/events`,
          { timeout: 15000 }
        );
        if (selectedIdRef.current !== selectedId) return;
        setAssignmentTimelineMessages((response.data.timeline_events || []).map((event) => ({
          id: event.id,
          role: "system",
          text: event.text,
          timestamp: event.timestamp,
          source: "system",
        })));
      } catch {
        // Keep the last assignment timeline if event polling is temporarily unavailable.
      }
    }, [selectedId]),
    5000,
    { enabled: !!selectedId, immediate: true, restartKey: selectedId }
  );

  // ⚡ Load close history จาก test store (botworker) — แยกจาก ticket จริง
  const loadBwCloseHistory = useCallback(async (id: string) => {
    try {
      const r = await api().get<{ close_history: CloseHistoryRecord[] }>(`/botworker/conversations/${id}/close-history`);
      setCloseHistory(r.data.close_history || []);
    } catch {
      setCloseHistory([]);
    }
  }, []);

  useEffect(() => {
    if (!selectedId) { setCloseHistory([]); return; }
    loadBwCloseHistory(selectedId);
  }, [selectedId, loadBwCloseHistory]);

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
    setMobileView("chat");
  }, []);

  const handleBack = useCallback(() => {
    setMobileView("list");
    setSelectedId(null);
  }, []);

  const transcriptMessages = useMemo(() => {
    const enabledAt = botWorkerAutoEnabledAt ? Date.parse(botWorkerAutoEnabledAt) : Number.NaN;
    const visible = messages.filter((message) => {
      if (message.role !== "zaapi" || !botWorkerAutoEnabled) return true;
      const messageAt = Date.parse(message.timestamp);
      if (!Number.isFinite(enabledAt) || !Number.isFinite(messageAt)) return showZaapiHistory;
      if (messageAt >= enabledAt) return false;
      return showZaapiHistory;
    });
    return [...visible, ...assignmentTimelineMessages].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  }, [messages, assignmentTimelineMessages, botWorkerAutoEnabled, botWorkerAutoEnabledAt, showZaapiHistory]);

  // แปลง UnifiedMessage → ChatMessage สำหรับ InfoTab/ChatLogTab/ProductsTab
  const chatMessagesForTabs: ChatMessage[] = messages.map((m) => ({
    id: m.id,
    role: m.role === "system" ? "system" : m.role === "user" ? "user" : m.role === "zaapi" || m.role === "admin" ? "admin" : "bot",
    text: m.text,
    timestamp: m.timestamp,
    source: m.source,
    admin_id: m.admin_id,
    admin_name: m.admin_name,
    delivery_status: m.delivery_status,
    provider_message_id: m.provider_message_id,
    products: m.products,
    // ⚡ rich media fields
    message_type: m.message_type as ChatMessage["message_type"],
    media: m.media as ChatMessage["media"],
    order_sn: m.order_sn,
    notification_text: m.notification_text,
    table: m.table as ChatMessage["table"],
  }));
  const chatLogMessages: ChatMessage[] = transcriptMessages.map((m) => ({
    id: m.id,
    role: m.role === "system" ? "system" : m.role === "user" ? "user" : m.role === "zaapi" || m.role === "admin" ? "admin" : "bot",
    text: m.text,
    timestamp: m.timestamp,
    source: m.source,
    admin_id: m.admin_id,
    admin_name: m.admin_name,
    delivery_status: m.delivery_status,
    provider_message_id: m.provider_message_id,
    products: m.products,
    message_type: m.message_type as ChatMessage["message_type"],
    media: m.media as ChatMessage["media"],
    order_sn: m.order_sn,
    notification_text: m.notification_text,
    table: m.table as ChatMessage["table"],
  }));

  // ⚡ D1-D3 — handlers เหมือน ticket (close/reopen/handoff/transfer/accept)
  const handleResolve = useCallback(() => {
    if (!selectedId) return;
    setShowCloseModal(true);
  }, [selectedId]);

  // ⚡ ปิดแชทใน sandbox — เขียน test_status_conversation เท่านั้น ไม่แตะ ticket จริง
  const handleClose = useCallback(
    async (data: { reason: string; category: ProblemCategory; resolution: string; note?: string }) => {
      if (!selectedId) return;
      setClosing(true);
      try {
        await api().post(`/botworker/conversations/${selectedId}/close`, data);
        setConversations((prev) =>
          prev.map((c) => (c.id === selectedId ? { ...c, status: "closed" as never } : c))
        );
        setShowCloseModal(false);
        await loadBwCloseHistory(selectedId);
      } catch (e) {
        catchError(e, "ปิดแชทไม่สำเร็จ");
      } finally {
        setClosing(false);
      }
    },
    [selectedId, loadBwCloseHistory]
  );

  // ⚡ เปิดแชทใหม่ใน sandbox — เขียน test store เท่านั้น
  const handleReopen = useCallback(async () => {
    if (!selectedId) return;
    try {
      const r = await api().post<{ status?: string }>(`/botworker/conversations/${selectedId}/reopen`, {
        reason: "แอดมินเปิดแชทใหม่ (botworker)",
      });
      setConversations((prev) =>
        prev.map((c) => (c.id === selectedId ? { ...c, status: (r.data.status || "open") as never } : c))
      );
      await loadBwCloseHistory(selectedId);
    } catch (e) {
      catchError(e, "เปิดแชทใหม่ไม่สำเร็จ");
    }
  }, [selectedId, loadBwCloseHistory]);

  // ⚡ "รับเรื่อง" = self-assign ใน sandbox — เขียน test store, worker จะ skip แชทนี้
  const handleHandoff = useCallback(async () => {
    if (!selectedId) return;
    try {
      const r = await api().post<{ status?: string; assigned_to?: string; assigned_to_name?: string }>(
        `/botworker/conversations/${selectedId}/accept`,
        {}
      );
      setConversations((prev) =>
        prev.map((c) =>
          c.id === selectedId
            ? { ...c, status: (r.data.status || "open") as never, assigned_to: r.data.assigned_to, assigned_to_name: r.data.assigned_to_name }
            : c
        )
      );
    } catch (e) {
      catchError(e, "รับเรื่องไม่สำเร็จ — อาจมีแอดมินคนอื่นรับไปแล้ว");
    }
  }, [selectedId]);

  // ⚡ โยนแชทให้ admin อื่นใน sandbox — เขียน test store เท่านั้น
  const handleTransfer = useCallback(async (newAdminId: string) => {
    if (!selectedId) return;
    try {
      const r = await api().post<{ status?: string; assigned_to?: string; assigned_to_name?: string }>(
        `/botworker/conversations/${selectedId}/transfer`,
        { admin_id: newAdminId }
      );
      setConversations((prev) =>
        prev.map((c) =>
          c.id === selectedId
            ? { ...c, assigned_to: r.data.assigned_to, assigned_to_name: r.data.assigned_to_name, status: (r.data.status || "open") as never }
            : c
        )
      );
    } catch (e) {
      catchError(e, "โยนแชทไม่สำเร็จ");
    }
  }, [selectedId]);

  // ⚡ admin reply — OFF: sandbox only; ON+Shopee: send through the provider and mirror botworker_messages
  const handleSend = useCallback(async (payload: ChatSendInput, modeOverride?: boolean) => {
    if (!selectedId || (payload.type === "text" && !payload.text.trim())) return false;
    try {
      const r = await postOutboundChat(`/botworker/conversations/${selectedId}/send`, payload, false, modeOverride ?? liveSendEnabled) as { message?: UnifiedMessage; conflict?: boolean; assigned_to?: string };
      if (r.message) {
        setMessages((prev) => (prev.some((m) => m.id === r.message!.id) ? prev : [...prev, r.message!]));
      }
      setConversations((prev) => prev.map((c) => (c.id === selectedId && c.status === "closed" ? { ...c, status: "open" as never } : c)));
      return true;
    } catch (e) {
      const body = (e as { response?: { data?: { conflict?: boolean; assigned_to?: string } } })?.response?.data;
      const failure = body?.conflict
        ? new Error(`แชทนี้มอบหมายให้ ${body.assigned_to || "แอดมินคนอื่น"} อยู่ — ยังไม่มีการส่งข้อความ`)
        : e;
      throw failure;
    }
  }, [selectedId, liveSendEnabled]);

  // ⚡ review action — POST /review; server คืน bubble ใหม่ → patch message state
  // ⚡ op id reuse ต่อ (bubble,action,payload) — retry เจตนาเดิมได้ replay guarantee จาก server
  const opIdsRef = useRef<Map<string, string>>(new Map());
  const handleReviewAction = useCallback(async (msgId: string, bubbleId: string, action: string, extra: Record<string, unknown> = {}) => {
    if (!selectedId) return;
    const opKey = `${msgId}:${bubbleId}:${action}:${JSON.stringify(extra)}`;
    let opId = opIdsRef.current.get(opKey);
    if (!opId) {
      opId = `ui_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      opIdsRef.current.set(opKey, opId);
    }
    try {
      const imageFile = extra.table_image instanceof File ? extra.table_image : null;
      const { table_image: _tableImage, ...fields } = extra;
      const payload = imageFile ? new FormData() : { reply_id: msgId, bubble_id: bubbleId, action, operation_id: opId, ...fields };
      if (payload instanceof FormData) {
        payload.set("payload", JSON.stringify({ reply_id: msgId, bubble_id: bubbleId, action, operation_id: opId, ...fields }));
        payload.set("table_image", imageFile!);
      }
      const r = await api().post<{ ok: boolean; message?: string; bubble?: ReviewBubble }>(
        `/botworker/conversations/${selectedId}/review`,
        payload,
        { headers: selected?.platform === "shopee" ? { "x-shopee-send-mode": liveSendEnabled ? "on" : "off" } : undefined }
      );
      const data = r.data as { ok?: boolean; message?: string; bubble?: ReviewBubble; detail?: string };
      if (!data.ok && !data.bubble) throw new Error(data.message || data.detail || "review action failed");
      if (data.bubble) {
        setMessages((prev) => mergeBubbleResult(prev, msgId, data.bubble!));
      }
      if (!data.ok) throw new Error(data.message || "review action failed");
      opIdsRef.current.delete(opKey);
    } catch (e) {
      const failedBubble = (e as { response?: { data?: { bubble?: ReviewBubble } } })?.response?.data?.bubble;
      if (failedBubble) setMessages((prev) => mergeBubbleResult(prev, msgId, failedBubble));
      // network/transport error → เก็บ op id ไว้ retry เจตนาเดิม; app-level 409/422 เปลี่ยนเจตนาแล้ว → ล้าง
      if (e instanceof Error && !/failed|conflict|invalid/i.test(e.message)) throw e;
      opIdsRef.current.delete(opKey);
      throw e;
    }
  }, [selectedId, selected?.platform, liveSendEnabled]);

  const handleToggleAccepting = useCallback(async () => {
    setTogglingAccept(true);
    try {
      const r = await chatService.setAcceptingChats(!acceptingChats);
      setAcceptingChats(r.is_accepting_chats);
    } catch (err) {
      console.error("toggle accepting failed", err);
    } finally {
      setTogglingAccept(false);
    }
  }, [acceptingChats]);

  return (
    <div className="relative h-full min-w-0 flex overflow-hidden">
      {/* ── Panel ซ้าย: ChatList (เหมือน tickets) ── */}
      <div className={`${mobileView === "list" ? "flex" : "hidden"} 2xl:flex h-full min-w-0 flex-col w-full 2xl:w-80 shrink-0 border-r border-border`}>
        <ChatList
          conversations={allConversations}
          selectedId={selectedId}
          onSelect={handleSelect}
          admins={admins}
          chatFilter={chatFilter}
          onChatFilterChange={setChatFilter}
          acceptingChats={acceptingChats}
          onToggleAccepting={handleToggleAccepting}
          togglingAccept={togglingAccept}
          totalCount={totalCount}
          assignmentCountScope="botworker"
          tagManager={chatTagManager}
          currentAdminId={user?.admin_id}
          onSearchChange={setSearchQuery}
          onListFiltersChange={setListFilters}
          onPinChanged={canPin ? refreshPins : undefined}
          loading={loadingConversations}
          loadMore={loadMore}
          hasMore={hasMore}
          loadingMore={loadingMore}
        />
      </div>

      {/* ── Panel กลาง: BotWorkerChatPanel (3 สี ไม่มี composer) ── */}
      <div className={`${mobileView === "chat" ? "flex" : "hidden"} 2xl:flex flex-1 h-full min-w-0 relative scoped-mobile-chat-panel`}>
        <BotWorkerChatPanel
          conversation={selected}
          messages={transcriptMessages}
          botWorkerAutoEnabled={botWorkerAutoEnabled}
          showZaapiHistory={showZaapiHistory}
          onShowZaapiHistoryChange={setShowZaapiHistory}
          loading={loadingMessages}
          onHandoff={handleHandoff}
          onResolve={handleResolve}
          onReopen={handleReopen}
          onTransfer={handleTransfer}
          onSend={handleSend}
          onRefreshSendMode={refreshSendMode}
          liveSendEnabled={liveSendEnabled}
          platform={selected?.platform}
          admins={admins}
          canReview={canReview}
          onReviewAction={handleReviewAction}
          onBack={handleBack}
          onInfo={selected ? () => setMobileView("info") : undefined}
        />
      </div>

      {/* ── Panel ขวา: ข้อมูล / ประวัติแชท / สินค้า (เหมือน tickets) ── */}
      {selected && (
        <>
          <div
            className={`${mobileView === "info" ? "flex" : "hidden"} ${rightCollapsed ? "2xl:hidden" : "2xl:flex"} h-full w-full 2xl:w-auto transition-[width] duration-200 ease-in-out`}
          >
            <div className="relative h-full flex flex-col w-full 2xl:w-[340px] border-l border-border bg-surface">
              <button
                onClick={() => setMobileView("chat")}
                className="2xl:hidden absolute top-3 left-3 z-10 w-11 h-11 rounded-lg bg-surface border border-border flex items-center justify-center shadow-sm"
                title="กลับ"
                aria-label="กลับ"
              >
                <ArrowLeft size={16} className="text-text" />
              </button>

              {/* Tab switcher */}
              <div className="flex border-b border-border shrink-0">
                <button
                  onClick={() => setRightTab("info")}
                  className={`min-h-11 2xl:min-h-0 flex-1 px-3 py-2.5 text-xs font-medium transition-colors ${rightTab === "info" ? "text-brand border-b-2 border-brand" : "text-text-muted hover:text-text"}`}
                >
                  ข้อมูล
                </button>
                <button
                  onClick={() => setRightTab("chatlog")}
                  className={`min-h-11 2xl:min-h-0 flex-1 px-3 py-2.5 text-xs font-medium transition-colors ${rightTab === "chatlog" ? "text-brand border-b-2 border-brand" : "text-text-muted hover:text-text"}`}
                >
                  ประวัติแชท
                </button>
                <button
                  onClick={() => setRightTab("products")}
                  className={`min-h-11 2xl:min-h-0 flex-1 px-3 py-2.5 text-xs font-medium transition-colors ${rightTab === "products" ? "text-brand border-b-2 border-brand" : "text-text-muted hover:text-text"}`}
                >
                  สินค้า
                </button>
                <button
                  onClick={() => setRightCollapsed(true)}
                  className="hidden 2xl:block px-2 text-text-muted hover:text-text transition-colors shrink-0"
                  title="ซ่อน panel"
                  aria-label="ซ่อน panel"
                >
                  <PanelRightClose size={16} />
                </button>
              </div>

              <div className="flex-1 overflow-hidden">
                {rightTab === "info" && (
                  <InfoTab
                    conversation={selected}
                    messages={chatMessagesForTabs}
                    closeHistory={closeHistory}
                    chatTagManager={chatTagManager}
                    onSuggestProduct={() => {}}
                    onCreateTicket={() => {}}
                    onSendCode={() => {}}
                  />
                )}
                {rightTab === "chatlog" && (
                  <ChatLogTab messages={chatLogMessages} />
                )}
                {rightTab === "products" && (
                  <ProductsTab
                    conversation={selected}
                    sendDisabled={selected.platform === "shopee" && !liveSendEnabled}
                    onSendProduct={(product) => {
                      if (selected.platform !== "shopee") return;
                      const itemId = String(product.itemid || product.item_id || product.id || "");
                      if (!itemId) return;
                      const key = `${selected.id}:${itemId}`;
                      const requestId = productRequestIdsRef.current.get(key) || newChatRequestId();
                      productRequestIdsRef.current.set(key, requestId);
                      void handleSend({ type: "item", item_id: itemId, request_id: requestId }).then((sent) => {
                        if (sent) productRequestIdsRef.current.delete(key);
                      }).catch(() => {});
                    }}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Expand button เมื่อ collapsed */}
          {rightCollapsed && (
            <button
              onClick={() => setRightCollapsed(false)}
              className="hidden 2xl:flex absolute right-0 top-1/2 -translate-y-1/2 z-10 w-6 h-12 bg-surface border border-border rounded-l-lg items-center justify-center hover:bg-surface-2 transition-colors"
              title="แสดง panel"
              aria-label="แสดง panel"
            >
              <PanelRightOpen size={16} className="text-text-muted" />
            </button>
          )}
        </>
      )}

      {/* ⚡ D1-D3 — Close Chat Modal (เหมือน ticket) */}
      {showCloseModal && selected && (
        <CloseChatModal
          conversation={selected}
          onClose={() => setShowCloseModal(false)}
          onSubmit={handleClose}
          loading={closing}
        />
      )}
    </div>
  );
}

// ─── BotWorkerChatPanel — แชท 3 สี ไม่มี composer ──────────────

interface BotWorkerChatPanelProps {
  conversation: Conversation | null;
  messages: UnifiedMessage[];
  botWorkerAutoEnabled: boolean;
  showZaapiHistory: boolean;
  onShowZaapiHistoryChange: (show: boolean) => void;
  loading: boolean;
  // ⚡ D1-D3 — action buttons เหมือน ticket
  onHandoff?: () => void;
  onResolve?: () => void;
  onReopen?: () => void;
  onTransfer?: (newAdminId: string) => void;
  onSend?: (payload: ChatSendInput, modeOverride?: boolean) => Promise<unknown>;
  onRefreshSendMode?: () => Promise<boolean>;
  liveSendEnabled: boolean;
  platform?: string;
  admins?: AdminUser[];
  canReview?: boolean;
  onReviewAction?: (msgId: string, bubbleId: string, action: string, extra?: Record<string, unknown>) => Promise<void>;
  // ⚡ mobile nav — back/info เข้า header แทนปุ่มลอย (เดิมทับ avatar/ปุ่มปิดสนทนา)
  onBack?: () => void;
  onInfo?: () => void;
}

function BotWorkerChatPanel({ conversation, messages, botWorkerAutoEnabled, showZaapiHistory, onShowZaapiHistoryChange, loading, onHandoff, onResolve, onReopen, onTransfer, onSend, onRefreshSendMode, liveSendEnabled, platform, admins = [], canReview, onReviewAction, onBack, onInfo }: BotWorkerChatPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [sending, setSending] = useState(false);
  // ⚡ track ว่า user อยู่ใกล้ล่างไหม — ถ้าไม่ใช่ (กำลังเลื่อนขึ้นอ่าน) จะไม่ auto-scroll
  const wasNearBottomRef = useRef(true);
  const prevConvIdRef = useRef<string | null>(null);

  // ⚡ track scroll position จาก onScroll handler จริง (ไม่ใช่ effect หลัง re-render)
  function handleScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    wasNearBottomRef.current = distFromBottom < 80;
  }

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const convId = conversation?.id ?? null;
    const isConvChange = convId !== prevConvIdRef.current;
    if (isConvChange) {
      prevConvIdRef.current = convId;
      wasNearBottomRef.current = true;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        });
      });
      return;
    }
    // ไม่ใช่ conversation change — scroll ลงล่างเฉพาะเมื่อ user อยู่ใกล้ล่างอยู่แล้ว
    if (wasNearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, conversation?.id]);

  if (!conversation) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center px-6 relative">
        {onBack && (
          <button
            onClick={onBack}
            title="กลับ"
            aria-label="กลับ"
            className="2xl:hidden absolute top-3 left-3 w-11 h-11 rounded-lg border border-border bg-surface flex items-center justify-center text-text hover:bg-surface-2 transition-colors"
          >
            <ArrowLeft size={17} />
          </button>
        )}
        <Bot size={48} className="text-text-subtle mb-3" />
        <p className="text-sm text-text-muted">เลือกแชทจากรายการด้านซ้าย</p>
        <p className="text-[11px] text-text-subtle mt-1">
          จะแสดงแชท 4 สี — user (เทา) · zaapi (เขียว) · admin (แดง) · bot เรา (น้ำเงิน)
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col h-full min-w-0">
      {/* ── Header (topbar) — มือถือแยก 2 แถว (nav+identity / actions) desktop แถวเดียว ── */}
      <div className="px-3 2xl:px-4 py-2.5 border-b border-border bg-surface shrink-0">
        <div className="flex flex-wrap 2xl:flex-nowrap items-center gap-x-2 2xl:gap-x-3 gap-y-2">
          {/* Mobile back — เข้า flow header ไม่ทับ avatar */}
          {onBack && (
            <button
              onClick={onBack}
              title="กลับ"
              aria-label="กลับ"
              className="2xl:hidden -ml-1 w-11 h-11 rounded-lg border border-border bg-surface flex items-center justify-center shrink-0 text-text hover:bg-surface-2 transition-colors"
            >
              <ArrowLeft size={17} />
            </button>
          )}
          <Avatar name={conversation.customer_name} src={conversation.customer_avatar} size={34} className="shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-text truncate">{conversation.customer_name || conversation.id}</span>
              <PlatformIcon platform={conversation.platform} size={16} />
            </div>
            <div className="text-[11px] text-text-muted truncate">{conversation.shop_name}</div>
          </div>

          {/* Mobile info — เข้า flow header ไม่ทับปุ่ม action */}
          {onInfo && (
            <button
              onClick={onInfo}
              title="รายละเอียด"
              aria-label="รายละเอียด"
              className="2xl:hidden w-11 h-11 rounded-lg border border-border bg-surface flex items-center justify-center shrink-0 text-text-muted hover:bg-surface-2 transition-colors"
            >
              <Info size={17} />
            </button>
          )}

          {/* Controls — มือถือขึ้นแถวใหม่เต็มกว้าง (basis-full) / desktop ต่อท้ายแถวเดียว */}
          <div className="flex items-center gap-2 2xl:gap-3 basis-full 2xl:basis-auto shrink-0">
            {/* Admin responsible — แสดงว่าใครรับผิดชอบ (หรือ "บอท") */}
            <div className="flex items-center gap-1.5 text-xs text-text-muted shrink-0">
              <Headset size={12} />
              <span>
                {conversation.status === "bot"
                  ? "บอทตอบ"
                  : conversation.assigned_to
                    ? (conversation.assigned_to_name || conversation.assigned_to.slice(0, 8))
                    : "—"}
              </span>
            </div>

            {/* Transfer dropdown — โยนแชทให้ admin คนอื่น */}
            {onTransfer && conversation.status !== "bot" && (
              <BotWorkerTransferDropdown currentAdminId={conversation.assigned_to} onSelect={onTransfer} />
            )}

            {conversation.status === "bot" && onHandoff && (
              <Button size="sm" variant="outline" onClick={onHandoff} className="shrink-0 ml-auto 2xl:ml-0">
                <Headset size={14} /> รับเรื่อง
              </Button>
            )}
            {conversation.status === "closed" ? (
              onReopen && (
                <Button size="sm" variant="outline" onClick={onReopen} className="shrink-0 ml-auto 2xl:ml-0">
                  <RotateCcw size={14} /> เปิดแชทใหม่
                </Button>
              )
            ) : (
              onResolve && (
                <Button size="sm" onClick={onResolve} className="shrink-0 ml-auto 2xl:ml-0">
                  <Lock size={14} /> ปิดสนทนา
                </Button>
              )
            )}
          </div>
        </div>
      </div>

      {botWorkerAutoEnabled && (
        <div className="flex items-center justify-end gap-2 px-4 py-2 border-b border-border bg-surface shrink-0">
          <span className="text-xs text-text-muted">แสดงข้อความ Zaapi ก่อนเปิด BotWorker ล่าสุด</span>
          <button
            type="button"
            role="switch"
            aria-label="แสดงข้อความ Zaapi ก่อนเปิด BotWorker ล่าสุด"
            aria-checked={showZaapiHistory}
            onClick={() => onShowZaapiHistoryChange(!showZaapiHistory)}
            className={`relative w-10 h-5 shrink-0 rounded-full transition-colors ${showZaapiHistory ? "bg-brand" : "bg-surface-2"}`}
          >
            <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${showZaapiHistory ? "translate-x-5" : "translate-x-0"}`} />
          </button>
        </div>
      )}

      {/* Messages */}
      <div ref={scrollRef} onScroll={handleScroll} className="flex-1 overflow-y-auto p-4 space-y-3">
        {loading ? (
          <div className="flex items-center justify-center py-12 text-text-muted text-sm">
            กำลังโหลด...
          </div>
        ) : messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <Bot size={32} className="text-text-subtle mb-2" />
            <p className="text-xs text-text-muted">ยังไม่มีข้อความใน conversation นี้</p>
          </div>
        ) : (
          <>
            {messages.map((msg, i) => {
              // ⚡ Date separator — แทรก DateBanner เมื่อวันเปลี่ยน (เหมือน LINE)
              const dk = dayKey(msg.timestamp);
              const showDate = i === 0 || dk !== dayKey(messages[i - 1].timestamp);
              return (
                <React.Fragment key={msg.id}>
                  {showDate && <DateBanner timestamp={msg.timestamp} />}
                  <UnifiedBubble msg={msg} customerName={conversation?.customer_name} customerAvatar={conversation?.customer_avatar} canReview={canReview} onReviewAction={onReviewAction} liveSendEnabled={liveSendEnabled} platform={platform} />
                </React.Fragment>
              );
            })}

            {/* Safety notice */}
            <div className="flex items-start gap-2 rounded-lg bg-success/5 border border-success/15 p-3 mt-4">
              <AlertCircle size={14} className="text-success-dark flex-shrink-0 mt-0.5" />
              <div className="text-[11px] text-text-muted leading-relaxed">
                <span className="text-success-dark font-medium">สถานะ:</span> คำตอบ bot (ฟ้า) ถูกเก็บใน shadow_replies ก่อนเสมอ
                {liveSendEnabled && conversation?.platform === "shopee"
                  ? " — การส่งถึงลูกค้าจะเกิดหลังแอดมินกดอนุมัติเท่านั้น"
                  : " — ขณะนี้เก็บใน sandbox และไม่ส่งถึงลูกค้า"}
                {" · zaapi (เขียว) คือข้อความจาก sellcenter"}
              </div>
            </div>
          </>
        )}
      </div>

      {/* ── Composer — admin reply, sandbox unless the scoped Shopee switch is on ── */}
      {onSend && (
        <div className="shrink-0">
          <ShopeeChatComposer
            key={conversation.id}
            platform={conversation.platform}
            liveSendEnabled={liveSendEnabled}
            onSend={async (payload, modeOverride) => {
              setSending(true);
              try { return await onSend(payload, modeOverride); } finally { setSending(false); }
            }}
            onRefreshSendMode={onRefreshSendMode}
            disabled={sending}
            placeholder="ตอบแชทใน BotWorker..."
          />
          {conversation.status === "bot" && (
            <div className="px-3 pb-2 text-[10px] text-text-subtle">
              การตอบจะ assign แชทนี้ให้คุณใน sandbox — บอทจะหยุดตอบจนกว่าจะปิด/เปิดแชทใหม่
            </div>
          )}
          {conversation.status === "closed" && (
            <div className="px-3 pb-2 text-[10px] text-text-subtle">
              แชทนี้ปิดอยู่ — การส่งข้อความจะเปิดแชทใหม่และ assign ให้คุณ บอทจะหยุดตอบจนกว่าจะปิดแชทอีกครั้ง
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── UnifiedBubble — message bubble 3 สี ───────────────────────

import { User, Zap, Bot as BotIcon } from "lucide-react";

function UnifiedBubble({ msg, customerName, customerAvatar, canReview, onReviewAction, liveSendEnabled, platform }: { msg: UnifiedMessage; customerName?: string; customerAvatar?: string; canReview?: boolean; onReviewAction?: (msgId: string, bubbleId: string, action: string, extra?: Record<string, unknown>) => Promise<void>; liveSendEnabled: boolean; platform?: string }) {
  if (msg.role === "system") {
    return (
      <p className="my-3 px-4 text-center text-[11px] leading-5 text-text-subtle">{msg.text}</p>
    );
  }
  const isUser = msg.role === "user";
  const isZaapi = msg.role === "zaapi";
  const isBot = msg.role === "bot";
  const isAdmin = msg.role === "admin";
  // ⚡ สี admin — ใช้ bubble_color ที่บันทึกตอนส่ง (botworker_messages) ก่อน แล้ว fallback สี profile ปัจจุบัน
  const myAdminId = useAuth((s) => s.user?.admin_id);
  const myBubbleColor = useAuth((s) => s.user?.bubble_color);
  const adminColor = msg.bubble_color || adminBubbleColor(msg.admin_id, myAdminId, myBubbleColor);

  // Multi-bubble support (bot แบ่งคำตอบด้วย |||)
  const segments = !isUser ? splitAnswerSegments(msg.text) : [msg.text];
  const hasMulti = segments.length > 1;

  const segmentMsgs = hasMulti
    ? segments.map((seg, i) => ({
        ...msg,
        text: seg,
        products: i === segments.length - 1 ? msg.products : undefined,
      }))
    : [msg];

  // สี
  let bubbleClass = "";
  let avatarClass = "";
  let icon = null;
  let label = "";

  if (isUser) {
    bubbleClass = "bg-surface border border-border text-text rounded-tl-sm";
    avatarClass = "";
    icon = <User size={16} className="text-text-muted" />;
    label = "user";
  } else if (isZaapi) {
    // ⚡ zaapi: #11302e (เขียวเข้มมาก), ขาว text
    bubbleClass = "text-white rounded-tr-sm";
    avatarClass = "";
    icon = <Zap size={16} className="text-white" />;
    label = "zaapi";
  } else if (isAdmin) {
    // ⚡ admin: สีที่ตั้งใน profile (default #560C0E แดงเข้ม), ขาว text
    bubbleClass = "text-white rounded-tr-sm";
    avatarClass = "";
    icon = <Headset size={16} className="text-white" />;
    label = msg.admin_name || "admin";
  } else if (isBot) {
    // ⚡ bot: #0b2340 (sidebar navy), ขาว text
    bubbleClass = "text-white rounded-tr-sm";
    avatarClass = "";
    icon = <BotIcon size={16} className="text-white" />;
    label = "bot";
  }

  // สร้าง ChatMessage สำหรับ MessageContent
  const toChatMsg = (m: UnifiedMessage): ChatMessage => ({
    id: m.id,
    role: m.role === "system" ? "system" : m.role === "user" ? "user" : m.role === "admin" || m.role === "zaapi" ? "admin" : "bot",
    text: m.text,
    timestamp: m.timestamp,
    admin_id: m.admin_id,
    admin_name: m.admin_name,
    products: m.products,
    delivery_status: m.delivery_status,
    provider_message_id: m.provider_message_id,
    // ⚡ ส่ง rich media fields ไป MessageContent ให้แสดงรูป/สติกเกอร์/การ์ดสินค้าได้
    message_type: m.message_type as ChatMessage["message_type"],
    media: m.media as ChatMessage["media"],
    order_sn: m.order_sn,
    notification_text: m.notification_text,
    table: m.table as ChatMessage["table"],
    // ⚡ bundle_message — ส่ง sub-messages ไป MessageContent ให้แสดง bundle ได้
    bundle: m.bundle as ChatMessage["bundle"],
  });

  return (
    <div className={`flex gap-2.5 ${isUser ? "justify-start" : "justify-end"} animate-fade-in`}>
      {isUser && <Avatar name={customerName || "User"} src={customerAvatar} size={32} className="mt-1 shrink-0" />}
      <div className={`${isUser ? "max-w-[70%]" : isBot && (msg.review_bubbles || msg.bot_handoff_required) ? "w-full max-w-[min(84vw,58rem)]" : "max-w-[70%]"} ${isUser ? "" : "flex flex-col items-end gap-1"}`}>
        {/* Label */}
        {(isZaapi || isBot || isAdmin) && (
          <div className="text-[10px] text-text-muted mb-0.5 pr-1 flex items-center gap-1">
            {icon}
            <span>{label}</span>
            {isBot && msg.bot_model && <span className="opacity-60">· {msg.bot_model}</span>}
            {isBot && msg.trigger_id && <Badge tone="neutral" className="text-[8px]">trigger</Badge>}
          </div>
        )}
        {isBot && Array.isArray(msg.review_bubbles) ? (
          // ⚡ review mode — 1 persisted bubble = 1 UI bubble + controls ตาม decision
          <ReviewBubbleList msg={msg} canReview={!!canReview} onAction={onReviewAction} toChatMsg={toChatMsg} bubbleClass={bubbleClass} liveSendEnabled={liveSendEnabled && platform === "shopee"} />
        ) : (
          segmentMsgs.map((segMsg, i) => (
            <div key={i} className={`rounded-2xl px-3.5 py-2 text-sm ${bubbleClass} ${isAdmin ? "admin-bubble-contrast" : ""}`} style={isZaapi ? { backgroundColor: ZAAPI_COLOR } : isBot ? { backgroundColor: BOT_COLOR } : isAdmin ? { backgroundColor: adminColor, color: adminBubbleTextColor(adminColor) } : undefined}>
              <MessageContent msg={toChatMsg(segMsg)} variant={isUser ? "user" : "out"} />
            </div>
          ))
        )}
        {isBot && msg.bot_handoff_required && <HandoffReviewPanel msg={msg} canReview={!!canReview} />}
        {/* Timestamp + metadata */}
        <div className="flex items-center gap-1.5 mt-1 text-[10px] text-text-subtle">
          {isBot && <BotIcon size={10} />}
          {isZaapi && <Zap size={10} />}
          {isAdmin && <Headset size={10} />}
          <span>{new Date(msg.timestamp).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })}</span>
          {isBot && msg.bot_elapsed_ms != null && (
            <span className="opacity-60">
              · {msg.bot_elapsed_ms < 1000 ? `${msg.bot_elapsed_ms}ms` : `${(msg.bot_elapsed_ms / 1000).toFixed(1)}s`}
            </span>
          )}
          {isBot && msg.bot_source && <span className="opacity-60">· {msg.bot_source}</span>}
          {isZaapi && <span className="opacity-60">· sellcenter</span>}
          {msg.delivery_status === "sent" && <span className="text-green-700">· Shopee ส่งแล้ว</span>}
          {msg.delivery_status === "internal" && <span>· บันทึก sandbox</span>}
          {msg.delivery_status === "unknown" && <span className="text-warning">· ผลส่งไม่ชัดเจน</span>}
          {msg.delivery_status === "failed" && <span className="text-vibrant-coral">· ส่งไม่สำเร็จ</span>}
        </div>
      </div>
      {!isUser && (
        <div className={`mt-1 w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${avatarClass} ${isAdmin ? "admin-bubble-contrast" : ""}`} style={isZaapi ? { backgroundColor: ZAAPI_COLOR } : isBot ? { backgroundColor: BOT_COLOR } : isAdmin ? { backgroundColor: adminColor, color: adminBubbleTextColor(adminColor) } : undefined}>
          {isZaapi ? <Zap size={16} className="text-white" /> : isAdmin ? <Headset size={16} className="text-white" /> : <BotIcon size={16} className="text-white" />}
        </div>
      )}
    </div>
  );
}

function HandoffReviewPanel({ msg, canReview }: { msg: UnifiedMessage; canReview: boolean }) {
  const [review, setReview] = useState<HandoffReviewState>(msg.handoff_review || { status: "pending" });
  const [candidates, setCandidates] = useState<{ admin_id: string; name: string; suggested: boolean; suggestion_reason?: "previous_admin" | "round_robin" }[]>([]);
  const [selectedAdminId, setSelectedAdminId] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [rejectionCategory, setRejectionCategory] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const operationIdsRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    if (msg.handoff_review) setReview(msg.handoff_review);
  }, [msg.handoff_review?.status, msg.handoff_review?.selected_admin_id, msg.handoff_review?.assignment_operation_id, msg.handoff_review?.rejection_category, msg.handoff_review?.rejection_reason]);

  useEffect(() => {
    let current = true;
    if (!canReview || (review.status !== "pending" && review.status !== "approving")) return;
    api().get<{ handoff_review?: HandoffReviewState; candidates: { admin_id: string; name: string; suggested: boolean; suggestion_reason?: "previous_admin" | "round_robin" }[] }>(
      `/botworker/conversations/${msg.conversation_id || ""}/handoff-review`, { params: { reply_id: msg.id, message_id: msg.inbound_message_id } }
    ).then((r) => {
      if (!current) return;
      const currentReview = r.data.handoff_review || review;
      setReview(currentReview);
      const rows = r.data.candidates || [];
      setCandidates(rows);
      setSelectedAdminId(currentReview.status === "approving" && currentReview.selected_admin_id
        ? currentReview.selected_admin_id
        : rows.find((candidate) => candidate.suggested)?.admin_id || rows[0]?.admin_id || "");
    }).catch((e) => { if (current) setMessage(e instanceof Error ? e.message : "โหลดรายชื่อผู้รับไม่สำเร็จ"); });
    return () => { current = false; };
  }, [canReview, review.status, msg.conversation_id, msg.id, msg.inbound_message_id]);

  async function decide(action: "approve" | "reject") {
    if (action === "approve" && !selectedAdminId) return;
    if (action === "reject" && (!rejectionCategory || !reason.trim())) { setMessage("กรุณาเลือกหมวดและอธิบายเหตุผลที่ไม่อนุมัติส่งแอดมิน"); return; }
    setBusy(true); setMessage("");
    const opKey = `${action}:${selectedAdminId}:${rejectionCategory}:${reason.trim()}`;
    let operationId = operationIdsRef.current.get(opKey);
    if (!operationId && action === "approve" && review.status === "approving" &&
        review.selected_admin_id === selectedAdminId && review.assignment_operation_id) {
      operationId = review.assignment_operation_id;
      operationIdsRef.current.set(opKey, operationId);
    }
    if (!operationId) {
      operationId = newChatRequestId();
      operationIdsRef.current.set(opKey, operationId);
    }
    try {
      const response = await api().post<{ ok: boolean; message?: string; handoff_review?: HandoffReviewState }>(
        `/botworker/conversations/${msg.conversation_id || ""}/handoff-review`, {
          reply_id: msg.id,
          action,
          ...(action === "approve" ? { selected_admin_id: selectedAdminId } : { rejection_category: rejectionCategory, rejection_reason: reason }),
          operation_id: operationId,
        }
      );
      if (!response.data.ok || !response.data.handoff_review) throw new Error(response.data.message || "บันทึกผล handoff ไม่สำเร็จ");
      setReview(response.data.handoff_review);
      operationIdsRef.current.delete(opKey);
      setRejecting(false);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "บันทึกผล handoff ไม่สำเร็จ");
      if (action === "approve") {
        try {
          const refreshed = await api().get<{ handoff_review?: HandoffReviewState; candidates: { admin_id: string; name: string; suggested: boolean; suggestion_reason?: "previous_admin" | "round_robin" }[] }>(
            `/botworker/conversations/${msg.conversation_id || ""}/handoff-review`, { params: { reply_id: msg.id, message_id: msg.inbound_message_id } }
          );
          const currentReview = refreshed.data.handoff_review;
          if (currentReview) setReview(currentReview);
          const rows = refreshed.data.candidates || [];
          setCandidates(rows);
          setSelectedAdminId(currentReview?.status === "approving" && currentReview.selected_admin_id
            ? currentReview.selected_admin_id
            : rows.find((candidate) => candidate.suggested)?.admin_id || rows[0]?.admin_id || "");
        } catch { /* keep the last visible review state when refresh is unavailable */ }
      }
    } finally { setBusy(false); }
  }

  return (
    <div className="w-full rounded-xl border border-amber-300/30 bg-[#152a42] p-3 text-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2"><span className="rounded-full bg-amber-300/15 px-2 py-1 text-[10px] font-semibold text-amber-100">HANDOFF FLAG</span><span className="text-xs font-semibold">{review.status === "pending" ? "รอผู้ตรวจตัดสินใจ" : review.status === "approving" ? "กำลังบันทึกการจ่ายงาน" : review.status === "approved" ? "อนุมัติ handoff แล้ว" : "ไม่อนุมัติ handoff"}</span></div>
        <span className="text-[10px] text-white/60">handoff จะจ่ายแชทให้ผู้รับที่เลือก · การส่งข้อความถึงลูกค้าอยู่ที่ร่างด้านบน</span>
      </div>
      <p className="mt-2 text-[11px] leading-5 text-white/75">ตรวจข้อความร่างด้านบนได้จากบับเบิลบอท: ส่งข้อความเดิมได้ทันที หรือแก้ข้อความแล้วส่งได้ ปุ่ม handoff นี้ใช้อนุมัติ/ปฏิเสธการจ่ายแชทให้แอดมิน</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg bg-white/5 p-2.5"><div className="text-[10px] text-white/60">รหัสเหตุผลจาก engine</div><div className="mt-1 break-words text-xs font-medium">{msg.bot_handoff_reason || msg.bot_handoff_category || "ไม่ระบุ"}</div></div>
        <div className="rounded-lg bg-white/5 p-2.5"><div className="text-[10px] text-white/60">คำอธิบายสำหรับผู้ตรวจ</div><div className="mt-1 whitespace-pre-wrap break-words text-xs">{msg.bot_handoff_explanation || "ไม่มีคำอธิบายจาก engine"}</div></div>
        {!!msg.bot_handoff_context?.troubleshooting_attempts?.length && (
          <div className="rounded-lg bg-white/5 p-2.5 sm:col-span-2"><div className="text-[10px] text-white/60">วิธีแก้ที่ลูกค้าลองแล้วแต่ยังไม่หาย{msg.bot_handoff_context.product_name ? ` · ${msg.bot_handoff_context.product_name}` : ""}</div><ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">{msg.bot_handoff_context.troubleshooting_attempts.map((a, i) => <li key={i} className="break-words">{a}</li>)}</ul></div>
        )}
      </div>
      {(review.status === "pending" || review.status === "approving") && canReview && (
        <div className="mt-3 space-y-2">
          <label className="block text-[10px] text-white/70">เลือกผู้รับที่ออนไลน์ใน pool ปัจจุบัน</label>
          <select value={selectedAdminId} onChange={(e) => setSelectedAdminId(e.target.value)} disabled={busy || review.status === "approving" || candidates.length === 0}
            className="h-10 w-full rounded-lg border border-white/15 bg-[#203954] px-3 text-sm text-white disabled:opacity-50">
            {candidates.length === 0 && <option value="">ไม่มีแอดมินออนไลน์ที่รับงานนี้ได้</option>}
            {review.status === "approving" && review.selected_admin_id && !candidates.some((candidate) => candidate.admin_id === review.selected_admin_id) &&
              <option value={review.selected_admin_id}>{review.selected_admin_name || review.selected_admin_id} · ตรวจสอบรายการเดิม</option>}
            {candidates.map((candidate) => <option key={candidate.admin_id} value={candidate.admin_id}>
              {candidate.name}{candidate.suggested ? candidate.suggestion_reason === "previous_admin" ? " · แนะนำแอดมินคนเดิม" : " · แนะนำตามคิว" : ""}
            </option>)}
          </select>
          {review.status === "approving" && <p className="text-[10px] text-amber-100/80">กำลังกู้ผลการอนุมัติเดิม · กดต่อเพื่อให้ระบบตรวจและบันทึกการจ่ายงานซ้ำอย่างปลอดภัย{review.last_error ? ` · ${review.last_error}` : ""}</p>}
          {rejecting && <div className="space-y-2">
            <label className="block text-[10px] text-white/70">หมวดเหตุผลที่ไม่อนุมัติส่งแอดมิน</label>
            <SelectField value={rejectionCategory} onChange={(e) => setRejectionCategory(e.target.value)} disabled={busy}
              className="h-10 w-full rounded-lg border border-white/15 bg-[#203954] px-3 text-sm text-white disabled:opacity-50">
              <option value="">เลือกเหตุผล</option>
              {BOTWORKER_REVIEW_REASON_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
            </SelectField>
            <label className="block text-[10px] text-white/70">อธิบายเพิ่มเติม</label>
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={3}
              placeholder="อธิบายว่าทำไมจึงไม่อนุมัติส่งแอดมิน" className="min-h-20 w-full resize-y rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-white/45 focus:border-amber-200 focus:outline-none" />
          </div>}
          <div className="flex flex-wrap gap-2">
            <button onClick={() => void decide("approve")} disabled={busy || !selectedAdminId} className="min-h-10 rounded-lg bg-emerald-500/80 px-3 py-2 text-xs font-semibold hover:bg-emerald-500 disabled:opacity-40">{busy ? "กำลังบันทึก…" : review.status === "approving" ? "ดำเนินการ handoff เดิมต่อ" : "อนุมัติ handoff ให้ผู้รับที่เลือก"}</button>
            {review.status === "pending" && (!rejecting ? <button onClick={() => setRejecting(true)} disabled={busy} className="min-h-10 rounded-lg bg-rose-500/25 px-3 py-2 text-xs font-semibold text-rose-100 hover:bg-rose-500/40 disabled:opacity-40">ไม่อนุมัติส่งแอดมิน</button> : <>
              <button onClick={() => void decide("reject")} disabled={busy || !rejectionCategory || !reason.trim()} className="min-h-10 rounded-lg bg-rose-500/70 px-3 py-2 text-xs font-semibold hover:bg-rose-500 disabled:opacity-40">บันทึกการไม่อนุมัติ</button>
              <button onClick={() => { setRejecting(false); setRejectionCategory(""); setReason(""); }} disabled={busy} className="min-h-10 rounded-lg bg-white/10 px-3 py-2 text-xs hover:bg-white/15">ยกเลิก</button>
            </>)}
          </div>
        </div>
      )}
      {review.status === "pending" && !canReview && <div className="mt-3 text-xs text-white/60">รอแอดมินตรวจ</div>}
      {review.status === "approved" && <div className="mt-3 rounded-lg bg-emerald-500/10 p-2.5 text-xs">ผู้ตรวจ {review.reviewed_by_name || "ไม่ระบุ"} · ผู้รับงาน {review.selected_admin_name || review.selected_admin_id || "ไม่ระบุ"} · {review.reviewed_at ? new Date(review.reviewed_at).toLocaleString("th-TH") : ""}</div>}
      {review.status === "rejected" && <div className="mt-3 rounded-lg bg-rose-500/10 p-2.5 text-xs">ผู้ตรวจ {review.reviewed_by_name || "ไม่ระบุ"} · เหตุผล: {review.rejection_category || "ไม่ระบุหมวด"} · {review.rejection_reason || "ไม่มีคำอธิบาย"}</div>}
      {message && <div role="alert" className="mt-2 text-xs text-rose-200">{message}</div>}
    </div>
  );
}

/* ---------- TransferDropdown — เหมือน /tickets ---------- */

interface AdminRow {
  admin_id: string;
  name?: string;
  username?: string;
  role: string;
  active: boolean;
  is_accepting_chats?: boolean; // ⚡ eligibility — พักรับแชทไม่ให้โยน
}

function BotWorkerTransferDropdown({
  currentAdminId,
  onSelect,
}: {
  currentAdminId?: string;
  onSelect: (adminId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [admins, setAdmins] = useState<AdminRow[]>([]);
  const [loading, setLoading] = useState(false);

  async function loadAdmins() {
    setLoading(true);
    try {
      const r = await fetch("/api/users/list");
      const data = await r.json();
      // กรองเฉพาะ role=admin + active + เปิดรับแชทอยู่ (พักรับแชทไม่แสดง)
      const list = (data.users || []).filter(
        (u: AdminRow) => u.role === "admin" && u.active && u.is_accepting_chats !== false
      );
      setAdmins(list);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }

  function handleClick() {
    if (!open) loadAdmins();
    setOpen(!open);
  }

  const current = admins.find((a) => a.admin_id === currentAdminId);

  return (
    <div className="relative shrink-0">
      <button
        onClick={handleClick}
        className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md border border-border bg-surface text-text-muted hover:bg-surface-2 hover:text-text transition-colors"
        title="โยนแชทให้แอดมินคนอื่น"
      >
        <UserCog size={12} />
        <span className="hidden sm:inline">{current ? current.name || current.username : "โยนแชท"}</span>
        <ChevronDown size={10} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="absolute top-full right-0 mt-1 w-56 bg-surface border border-border rounded-lg shadow-lg z-40 max-h-64 overflow-y-auto">
            <div className="px-3 py-2 text-[11px] font-semibold uppercase text-text-muted border-b border-border">
              {loading ? "กำลังโหลด..." : "เลือกแอดมิน"}
            </div>
            {admins.map((a) => (
              <button
                key={a.admin_id}
                onClick={() => {
                  onSelect(a.admin_id);
                  setOpen(false);
                }}
                disabled={a.admin_id === currentAdminId}
                className={`w-full text-left px-3 py-2 text-sm hover:bg-surface-2 transition-colors flex items-center justify-between gap-2 ${
                  a.admin_id === currentAdminId ? "opacity-50 cursor-not-allowed" : "text-text"
                }`}
              >
                <span>{a.name || a.username}</span>
                {a.admin_id === currentAdminId && <span className="text-[10px] text-text-muted">ปัจจุบัน</span>}
              </button>
            ))}
            {admins.length === 0 && !loading && (
              <div className="px-3 py-3 text-xs text-text-muted text-center">ไม่มีแอดมินที่เปิดรับแชท</div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ─── ReviewBubbleList — per-bubble human send controls ───
// ⚡ pending: อนุมัติส่ง / แก้ไข / ไม่อนุมัติส่ง (+ card attach)
//    editing: บันทึก / บันทึกและส่ง / ยกเลิก (inline ใน bubble นั้น)
//    decided: read-only — แสดง original/saved edit/decision/actor/delivery outcome
//    live_sent แปลว่า Shopee ยืนยันการส่งแล้ว
function ReviewBubbleList({
  msg, canReview, onAction, toChatMsg, bubbleClass, liveSendEnabled,
}: {
  msg: UnifiedMessage;
  canReview: boolean;
  onAction?: (msgId: string, bubbleId: string, action: string, extra?: Record<string, unknown>) => Promise<void>;
  toChatMsg: (m: UnifiedMessage) => ChatMessage;
  bubbleClass: string;
  liveSendEnabled: boolean;
}) {
  const bubbles = msg.review_bubbles || [];
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [editReasonCategory, setEditReasonCategory] = useState("");
  const [editReasonText, setEditReasonText] = useState("");
  const [editReasonCategories, setEditReasonCategories] = useState<string[]>([...BOTWORKER_REVIEW_REASON_CATEGORIES]);
  const [editReasonCategoriesLoading, setEditReasonCategoriesLoading] = useState(false);
  const [showAddEditReasonCategory, setShowAddEditReasonCategory] = useState(false);
  const [newEditReasonCategory, setNewEditReasonCategory] = useState("");
  const [addingEditReasonCategory, setAddingEditReasonCategory] = useState(false);
  const [editReasonCategoryError, setEditReasonCategoryError] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ bubbleId: string; message: string } | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectCategory, setRejectCategory] = useState("");
  const [rejectReason, setRejectReason] = useState("");

  const settled = (b: ReviewBubble) => b.decision === "rejected" || b.delivery.state === "mock_sent" || b.delivery.state === "live_sent" || b.delivery.state === "not_sent_switch_off";
  const gateOk = (i: number) => bubbles.slice(0, i).every(settled);

  async function act(bubbleId: string, action: string, extra?: Record<string, unknown>): Promise<boolean> {
    if (!onAction) return false;
    setBusy(true); setErr(null);
    try {
      const bubble = bubbles.find((item) => item.bubble_id === bubbleId);
      const payload = { ...extra };
      const answerText = String(payload.edited_text ?? bubble?.approved_text ?? bubble?.edited_text ?? bubble?.original_text ?? "");
      if (liveSendEnabled && (action === "approve" || action === "save_and_approve") && isMarkdownTableOnly(answerText)) {
        payload.table_image = await renderTablePng(answerText);
      }
      await onAction(msg.id, bubbleId, action, payload);
      return true;
    }
    catch (e) { setErr({ bubbleId, message: e instanceof Error ? e.message : "action failed" }); return false; }
    finally { setBusy(false); }
  }

  async function sendSequence(startIndex: number) {
    if (!onAction) return;
    setBusy(true); setErr(null);
    let activeBubbleId = bubbles[startIndex]?.bubble_id ?? "";
    try {
      for (const bubble of bubbles.slice(startIndex)) {
        if (bubble.decision === "rejected" || bubble.delivery.state === "live_sent" || bubble.delivery.state === "mock_sent") continue;
        activeBubbleId = bubble.bubble_id;
        if (bubble.delivery.state === "live_unknown" || bubble.delivery.state === "live_sending") throw new Error("ผลส่งไม่ชัดเจน กรุณาตรวจแชท Shopee ก่อน");
        const extra: Record<string, unknown> = {};
        if (isMarkdownTableOnly(bubble.approved_text ?? bubble.edited_text ?? bubble.original_text) && liveSendEnabled) {
          extra.table_image = await renderTablePng(bubble.approved_text ?? bubble.edited_text ?? bubble.original_text);
        }
        await onAction(msg.id, bubble.bubble_id, "approve", extra);
      }
    } catch (error) {
      setErr({ bubbleId: activeBubbleId, message: error instanceof Error ? error.message : "ส่งไม่สำเร็จ" });
    } finally { setBusy(false); }
  }

  useEffect(() => {
    if (!editingId) return;
    let current = true;
    setEditReasonCategoriesLoading(true);
    setEditReasonCategoryError("");
    api().get<{ categories: string[] }>("/botworker/review-reasons")
      .then((r) => { if (current) setEditReasonCategories(r.data.categories || [...BOTWORKER_REVIEW_REASON_CATEGORIES]); })
      .catch(() => { if (current) setEditReasonCategoryError("โหลดหัวข้อเหตุผลไม่สำเร็จ"); })
      .finally(() => { if (current) setEditReasonCategoriesLoading(false); });
    return () => { current = false; };
  }, [editingId]);

  async function addEditReasonCategory() {
    const category = newEditReasonCategory.trim();
    if (!category || editReasonCategoriesLoading || addingEditReasonCategory) return;
    setAddingEditReasonCategory(true);
    setEditReasonCategoryError("");
    try {
      const r = await api().post<{ category: string; categories: string[] }>("/botworker/review-reasons", { category });
      setEditReasonCategories(r.data.categories);
      setEditReasonCategory(r.data.category);
      setNewEditReasonCategory("");
      setShowAddEditReasonCategory(false);
    } catch (e) {
      setEditReasonCategoryError(e instanceof Error ? e.message : "บันทึกหัวข้อไม่สำเร็จ");
    } finally {
      setAddingEditReasonCategory(false);
    }
  }

  const products = (msg.bot_products || []).map((p, i) => ({
    key: String(p.item_id ?? p.itemid ?? `no-id-${i}`),
    item_id: String(p.item_id ?? p.itemid ?? ""),
    name: p.name || "(ไม่มีชื่อ)",
    verifiable: !!p.item_id && !!(p.shop || p.shop_id || p.shopid), // server verify จริง — UI แค่ hint
  })).filter((p) => p.item_id);

  return (
    <>
      {canReview && bubbles.some((bubble) => bubble.delivery_kind === "table_image") && bubbles.some((bubble) => bubble.decision === "pending") && !bubbles.some((bubble) => ["mock_failed", "live_failed", "live_unknown", "live_sending"].includes(bubble.delivery.state)) && (
        <button type="button" disabled={busy} onClick={() => void sendSequence(0)} className="w-full rounded-lg bg-emerald-500/30 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500/40 disabled:opacity-40">
          {liveSendEnabled ? "อนุมัติและส่งข้อความกับภาพตารางตามลำดับ" : "อนุมัติทุกส่วน (ยังไม่ส่งจริง)"}
        </button>
      )}
      {msg.bot_handoff_required && <div className="w-full rounded-md border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-[11px] text-text">ข้อความในบับเบิลนี้คือร่างที่ลูกค้าจะได้รับ · ส่งข้อความเดิมได้ หรือแก้ไขพร้อมระบุเหตุผลแล้วส่ง · การจ่ายแชทให้แอดมินตัดสินแยกในแผง handoff ด้านล่าง</div>}
      {bubbles.map((b, i) => {
        const decided = b.decision !== "pending";
        const sendable = canReview && !decided && gateOk(i);
        const editing = editingId === b.bubble_id;
        const latestEdit = b.edit_history?.[b.edit_history.length - 1];
        return (
          <div key={b.bubble_id} className={`w-full min-w-0 rounded-2xl px-4 py-3 text-sm ${bubbleClass}`} style={{ backgroundColor: BOT_COLOR }}>
            {/* original vs saved edit */}
            {b.edited_text && b.edited_text !== b.original_text && (
              <div className="text-[10px] opacity-70 border-b border-white/20 pb-1 mb-1">
                <span className="line-through">{b.original_text}</span>
              </div>
            )}
            {editing ? (
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={6}
                className="min-h-36 w-full resize-y rounded-lg border border-white/30 bg-white/10 px-3 py-2 text-sm leading-6 text-white placeholder:text-white/50 focus:border-white/60 focus:outline-none"
              />
            ) : (
              <MessageContent msg={toChatMsg({ ...msg, text: b.edited_text ?? b.original_text })} variant="out" />
            )}

            {/* status line */}
            <div className="flex items-center gap-1.5 mt-1 text-[10px] text-white/70">
              {b.delivery_kind === "table_image" && <span className="rounded bg-white/15 px-1.5 py-0.5">ภาพตาราง PNG</span>}
              <span>
                {b.decision === "pending" && "รอตรวจ"}
                {b.decision === "approved" && "อนุมัติแล้ว"}
                {b.decision === "edited_approved" && "อนุมัติ (แก้ไขแล้ว)"}
                {b.decision === "rejected" && "ไม่อนุมัติ"}
              </span>
              {b.decided_by_name && <span>· ผู้ตรวจ {b.decided_by_name}</span>}
              {!b.decided_by_name && b.decided_by && <span>· ผู้ตรวจ {b.decided_by}</span>}
              {b.decided_at && <span>· {new Date(b.decided_at).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })}</span>}
              {b.delivery.state === "mock_sent" && (
                <span className="ml-1 rounded bg-white/15 px-1.5 py-0.5 font-medium text-yellow-200">
                  จำลองส่งเท่านั้น — ลูกค้ายังไม่ได้รับ
                </span>
              )}
              {b.delivery.state === "mock_failed" && (
                <span className="ml-1 rounded bg-red-500/30 px-1.5 py-0.5">จำลองส่งล้มเหลว</span>
              )}
              {b.delivery.state === "not_sent_switch_off" && (
                <span className="ml-1 rounded bg-amber-400/20 px-1.5 py-0.5 font-medium text-amber-100">อนุมัติแล้ว แต่ switch ปิด — ไม่ได้เรียก sender และยังไม่ส่งถึงลูกค้า</span>
              )}
              {b.delivery.state === "live_sent" && (
                <span className="ml-1 rounded bg-green-500/30 px-1.5 py-0.5 font-medium">Shopee ยืนยันส่งถึงลูกค้าแล้ว</span>
              )}
              {b.delivery.state === "live_failed" && (
                <span className="ml-1 rounded bg-red-500/30 px-1.5 py-0.5">Shopee ปฏิเสธการส่ง</span>
              )}
              {b.delivery.state === "live_unknown" && (
                <span className="ml-1 rounded bg-yellow-500/30 px-1.5 py-0.5">ผลส่งยังไม่ชัดเจน — ตรวจสอบแชทก่อนทำซ้ำ</span>
              )}
              {b.card && (
                <span className="ml-1 rounded bg-white/15 px-1.5 py-0.5">
                  card:{b.card.item_id} {b.card.delivery.state === "mock_sent" ? "(จำลอง)" : b.card.delivery.state === "live_sent" ? "(ส่งแล้ว)" : b.card.delivery.state === "live_unknown" ? "(ผลไม่ชัดเจน)" : b.card.delivery.state === "live_sending" ? "(กำลังส่ง)" : "(ล้มเหลว)"}
                </span>
              )}
            </div>
            {latestEdit && <div className="mt-1 rounded-md bg-white/10 px-2 py-1.5 text-[10px] text-white/80">
              เหตุผลที่แก้ล่าสุด: {latestEdit.reason_category || "ไม่ระบุหมวด"} · {latestEdit.reason_text || "ไม่มีคำอธิบาย"}
            </div>}
            {b.decision === "rejected" && b.rejection_reason && <div className="mt-1 rounded-md bg-red-500/20 px-2 py-1.5 text-[10px] text-red-50">
              เหตุผลไม่อนุมัติ: {b.rejection_category || "ไม่ระบุหมวด"} · {b.rejection_reason}
            </div>}

            {/* controls */}
            {canReview && !decided && !editing && rejectingId !== b.bubble_id && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <button
                  disabled={!sendable || busy}
                  onClick={() => act(b.bubble_id, "approve")}
                  className="rounded-md bg-white/20 hover:bg-white/30 disabled:opacity-40 px-2 py-1 text-[11px] font-medium"
                  title={!gateOk(i) ? "ต้องตัดสินบับเบิ้ลก่อนหน้าก่อน" : ""}
                >{liveSendEnabled ? "อนุมัติและส่งจริง" : "อนุมัติ (switch ปิด ไม่ส่งจริง)"}</button>
                <button
                  disabled={busy}
                  onClick={() => { setEditingId(b.bubble_id); setDraft(b.edited_text ?? b.original_text); setEditReasonCategory(""); setEditReasonText(""); setShowAddEditReasonCategory(false); setNewEditReasonCategory(""); setEditReasonCategoryError(""); }}
                  className="rounded-md bg-white/15 hover:bg-white/25 disabled:opacity-40 px-2 py-1 text-[11px]"
                >แก้ไข</button>
                {!msg.bot_handoff_required && <button
                  disabled={busy}
                  onClick={() => { setRejectingId(b.bubble_id); setRejectCategory(""); setRejectReason(""); }}
                  className="rounded-md bg-red-500/40 hover:bg-red-500/60 disabled:opacity-40 px-2 py-1 text-[11px]"
                >ไม่อนุมัติส่ง</button>}
                {b.delivery.state === "mock_failed" && (
                  <button
                    disabled={!sendable || busy}
                    onClick={() => act(b.bubble_id, "approve")}
                    className="rounded-md bg-yellow-500/40 hover:bg-yellow-500/60 disabled:opacity-40 px-2 py-1 text-[11px]"
                  >ลองส่งใหม่</button>
                )}
                {products.length > 0 && (
                  <SelectField
                    disabled={!sendable || busy}
                    defaultValue=""
                    onChange={(e) => { if (e.target.value) act(b.bubble_id, "send_card", { card_item_id: e.target.value }); e.target.value = ""; }}
                    className="rounded-md bg-white/15 px-1.5 py-1 text-[11px] text-white disabled:opacity-40"
                  >
                    <option value="" disabled>+ การ์ดสินค้า</option>
                    {products.map((p) => (
                      <option key={p.key} value={p.item_id} disabled={!p.verifiable} className="text-black">
                        {p.name} ({p.item_id}){p.verifiable ? "" : " — ยืนยัน shop ไม่ได้"}
                      </option>
                    ))}
                  </SelectField>
                )}
              </div>
            )}
            {canReview && !msg.bot_handoff_required && !decided && rejectingId === b.bubble_id && (
              <div className="mt-3 space-y-2 rounded-lg border border-white/15 bg-black/10 p-3">
                <label className="block text-[11px] font-medium text-white/80">หมวดเหตุผลที่ไม่อนุมัติส่ง</label>
                <SelectField value={rejectCategory} onChange={(e) => setRejectCategory(e.target.value)} disabled={busy}
                  className="h-10 w-full rounded-lg border border-white/25 bg-[#203954] px-3 text-sm text-white disabled:opacity-50">
                  <option value="">เลือกเหตุผล</option>
                  {BOTWORKER_REVIEW_REASON_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
                </SelectField>
                <label className="block text-[11px] font-medium text-white/80">อธิบายเพิ่มเติม</label>
                <textarea value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} maxLength={1000} rows={3}
                  className="min-h-20 w-full resize-y rounded-lg border border-white/25 bg-white/10 px-3 py-2 text-sm text-white placeholder:text-white/45 focus:outline-none" placeholder="อธิบายว่าทำไมจึงไม่อนุมัติส่ง" />
                <div className="flex flex-wrap gap-2">
                  <button disabled={busy || !rejectCategory || !rejectReason.trim()} onClick={async () => { if (await act(b.bubble_id, "reject", { rejection_category: rejectCategory, rejection_reason: rejectReason })) { setRejectingId(null); setRejectCategory(""); setRejectReason(""); } }} className="min-h-9 rounded-md bg-red-500/60 px-3 py-1.5 text-xs font-medium disabled:opacity-40">บันทึกการไม่อนุมัติ</button>
                  <button disabled={busy} onClick={() => { setRejectingId(null); setRejectCategory(""); setRejectReason(""); }} className="min-h-9 rounded-md bg-white/15 px-3 py-1.5 text-xs">ยกเลิก</button>
                </div>
              </div>
            )}
            {canReview && editing && (
              <div className="mt-3 space-y-2 border-t border-white/15 pt-3">
                <label className="block text-[11px] font-medium text-white/80">หมวดเหตุผลที่แก้คำตอบ</label>
                <SelectField value={editReasonCategory} onChange={(e) => setEditReasonCategory(e.target.value)} disabled={busy || editReasonCategoriesLoading || addingEditReasonCategory}
                  className="h-10 w-full rounded-lg border border-white/25 bg-[#203954] px-3 text-sm text-white disabled:opacity-50">
                  <option value="">{editReasonCategoriesLoading ? "กำลังโหลดหัวข้อ..." : "เลือกเหตุผล"}</option>
                  {editReasonCategories.map((category) => <option key={category} value={category}>{category}</option>)}
                </SelectField>
                <button type="button" disabled={busy || editReasonCategoriesLoading || addingEditReasonCategory}
                  onClick={() => { setShowAddEditReasonCategory((show) => !show); setNewEditReasonCategory(""); setEditReasonCategoryError(""); }}
                  className="rounded-md border border-white/20 bg-white/10 px-2 py-1 text-[11px] text-white/85 hover:bg-white/15 disabled:opacity-40">
                  {showAddEditReasonCategory ? "ยกเลิกเพิ่มหัวข้อ" : "+ เพิ่มหัวข้ออื่น ๆ"}
                </button>
                {showAddEditReasonCategory && (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-white/15 bg-black/10 p-2">
                    <input value={newEditReasonCategory} onChange={(e) => setNewEditReasonCategory(e.target.value)}
                      maxLength={60} disabled={addingEditReasonCategory} placeholder="พิมพ์หัวข้อใหม่ (ไม่เกิน 60 ตัวอักษร)"
                      className="min-w-48 flex-1 rounded-md border border-white/20 bg-white/10 px-2 py-1.5 text-xs text-white placeholder:text-white/45" />
                    <button type="button" onClick={() => void addEditReasonCategory()}
                      disabled={!newEditReasonCategory.trim() || editReasonCategoriesLoading || addingEditReasonCategory}
                      className="rounded-md bg-green-500/40 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-green-500/55 disabled:opacity-40">
                      {addingEditReasonCategory ? "กำลังบันทึก..." : "เพิ่มหัวข้อ"}
                    </button>
                  </div>
                )}
                {editReasonCategoryError && <p role="alert" className="text-[11px] text-red-300">{editReasonCategoryError}</p>}
                <label className="block text-[11px] font-medium text-white/80">อธิบายว่าทำไมจึงแก้</label>
                <textarea value={editReasonText} onChange={(e) => setEditReasonText(e.target.value)} maxLength={1000} rows={2}
                  className="min-h-16 w-full resize-y rounded-lg border border-white/25 bg-white/10 px-3 py-2 text-sm text-white placeholder:text-white/45 focus:outline-none" placeholder="ระบุรายละเอียดประกอบการแก้คำตอบ" />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    disabled={busy || showAddEditReasonCategory || addingEditReasonCategory || !draft.trim() || !editReasonCategory || !editReasonText.trim()}
                    onClick={async () => { if (await act(b.bubble_id, "save", { edited_text: draft, reason_category: editReasonCategory, reason_text: editReasonText })) { setEditingId(null); setEditReasonCategory(""); setEditReasonText(""); setShowAddEditReasonCategory(false); setNewEditReasonCategory(""); } }}
                    className="rounded-md bg-white/20 hover:bg-white/30 disabled:opacity-40 px-2 py-1 text-[11px] font-medium"
                  >บันทึก</button>
                  <button
                    disabled={!sendable || busy || showAddEditReasonCategory || addingEditReasonCategory || !draft.trim() || !editReasonCategory || !editReasonText.trim()}
                    onClick={async () => { if (await act(b.bubble_id, "save_and_approve", { edited_text: draft, reason_category: editReasonCategory, reason_text: editReasonText })) { setEditingId(null); setEditReasonCategory(""); setEditReasonText(""); setShowAddEditReasonCategory(false); setNewEditReasonCategory(""); } }}
                    className="rounded-md bg-green-500/40 hover:bg-green-500/60 disabled:opacity-40 px-2 py-1 text-[11px] font-medium"
                    title={!gateOk(i) ? "ต้องตัดสินบับเบิ้ลก่อนหน้าก่อน" : ""}
                  >{liveSendEnabled ? "บันทึกและส่งจริง" : "บันทึกและอนุมัติ (switch ปิด ไม่ส่งจริง)"}</button>
                  <button
                    disabled={busy}
                    onClick={() => { setEditingId(null); setDraft(b.edited_text ?? b.original_text); setEditReasonCategory(""); setEditReasonText(""); setShowAddEditReasonCategory(false); setNewEditReasonCategory(""); setEditReasonCategoryError(""); }}
                    className="rounded-md bg-white/15 hover:bg-white/25 disabled:opacity-40 px-2 py-1 text-[11px]"
                  >ยกเลิก</button>
                </div>
              </div>
            )}
            {/* decided + mock_failed → ปุ่มลองส่งใหม่ (อยู่นอก pending block — bubble ตัดสินแล้ว) */}
            {canReview && decided && (b.delivery.state === "mock_failed" || b.delivery.state === "live_failed" || (b.delivery.state === "not_sent_switch_off" && liveSendEnabled)) && (
              <div className="flex items-center gap-1.5 mt-2">
                <button
                  disabled={!gateOk(i) || busy}
                  onClick={() => void sendSequence(i)}
                  className="rounded-md bg-yellow-500/40 hover:bg-yellow-500/60 disabled:opacity-40 px-2 py-1 text-[11px]"
                  title={!gateOk(i) ? "ต้องตัดสินบับเบิ้ลก่อนหน้าก่อน" : ""}
                >{b.delivery.state === "not_sent_switch_off" ? "ส่งจริงตามการอนุมัติเดิม" : "ลองส่งใหม่"}</button>
              </div>
            )}
            {err && err.bubbleId === b.bubble_id && <div className="text-[10px] text-red-200 mt-1">{err.message}</div>}
          </div>
        );
      })}
    </>
  );
}
