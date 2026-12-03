"use client";
import { useState, useEffect, useCallback, useRef } from "react";
import { ArrowLeft, Info, X, PanelRightClose, PanelRightOpen } from "lucide-react";
import { ChatList, type InboxListFilters } from "@/components/chat/ChatList";
import { TicketChatPanel } from "@/components/chat/TicketChatPanel";
import { InfoTab } from "@/components/chat/InfoTab";
import { ChatLogTab } from "@/components/chat/ChatLogTab";
import { ProductsTab } from "@/components/chat/ProductsTab";
import { CloseChatModal } from "@/components/chat/CloseChatModal";
import { ModalLayer } from "@/components/ui/ModalLayer";
import { chatService, newChatRequestId } from "@/lib/services";
import { api } from "@/lib/apiClient";
import { usePolling } from "@/lib/usePolling";
import { useAuth } from "@/lib/authStore";
import { useChatAcceptingSync } from "@/lib/useChatAcceptingSync";
import { useSharedConversations, invalidateSharedConversations } from "@/lib/useSharedConversations";
import { useInboxPins } from "@/lib/useInboxPins";
import { useConversationTags } from "@/lib/useConversationTags";
import { useToastError } from "@/components/ui/Toast";
import type { Conversation, ChatMessage, ChatSendInput, CloseHistoryRecord, ProblemCategory, AdminUser } from "@/lib/types";
import { useShopeeSendStatus } from "@/lib/useShopeeSendStatus";

// Phase 7.4 — mock data ลบแล้ว โหลดจาก chatbot DB ผ่าน /api/admin/conversations
// Phase 7.9 — รองรับ tab "แชทของฉัน" / "ทั้งหมด" / filter admin + popup เตือนตอบทับ

type MobileView = "list" | "chat" | "info";
type ChatFilter = "me" | "all" | string;

function conflictPreview(payload: ChatSendInput): string {
  if (payload.type === "text") return payload.text.slice(0, 60);
  if (payload.type === "image" || payload.type === "video") return `${payload.type}: ${payload.file.name}`;
  if (payload.type === "sticker") return `sticker ${payload.sticker_id}`;
  return payload.type === "item" ? `item ${payload.item_id}` : "";
}

export default function TicketsPage() {
  const { user } = useAuth();
  const { catchError } = useToastError();
  const me = user?.admin_id ?? "";
  const [chatFilter, setChatFilter] = useState<ChatFilter>("all");
  // ⚡ server-side search — ส่ง q ไป API ให้ค้นที่ DB ทั้งหมด (ไม่จำกัดแค่ 2000 ล่าสุด)
  const [searchQuery, setSearchQuery] = useState("");
  const [listFilters, setListFilters] = useState<InboxListFilters>({
    platforms: [], shops: [], chatStatus: "all", msgStatus: "all", sort: "recent", tags: [],
  });
  const listFiltersParam = JSON.stringify(listFilters);
  // ⚡ G-share — ใช้ shared conversation store (แชร์กับ shadow-inbox)
  //   ⚡ Phase 1 — pagination: head (50 newest, poll 3s) + tail (load more on scroll)
  const { conversations: sharedConversations, totalCount, loading: sharedLoading, refresh: refreshConversations, loadMore, hasMore, loadingMore } = useSharedConversations({
    assigned_to: chatFilter === "me" ? "me" : chatFilter === "all" ? "all" : chatFilter,
    q: searchQuery || undefined,
    filters: listFiltersParam,
    pageSize: 200,
  });
  const { rows: pinnedConversations, refresh: refreshPins, canPin } = useInboxPins("tickets", chatFilter, searchQuery, listFiltersParam);
  const chatTagManager = useConversationTags("tickets", canPin, refreshConversations);
  const pinnedIds = new Set(pinnedConversations.map((conversation) => conversation.id));
  const listedConversations = [...pinnedConversations, ...sharedConversations.filter((conversation) => !pinnedIds.has(conversation.id))];
  // ⚡ local override สำหรับ optimistic update (close/reopen/handoff/assign)
  //   ใช้ map id → partial patch ที่ทับข้อมูลจาก shared store
  const [localOverrides, setLocalOverrides] = useState<Record<string, Partial<Conversation>>>({});
  const conversations = listedConversations.map((c) =>
    localOverrides[c.id] ? { ...c, ...localOverrides[c.id] } : c
  );
  const setConversations = useCallback((updater: (prev: Conversation[]) => Conversation[]) => {
    // ใช้ conversations ปัจจุบัน (รวม override) เป็น prev — กันทับ optimistic update ก่อนหน้า
    const current = sharedConversations.map((c) =>
      localOverrides[c.id] ? { ...c, ...localOverrides[c.id] } : c
    );
    const next = updater(current);
    const overrides: Record<string, Partial<Conversation>> = {};
    for (const c of next) {
      const orig = sharedConversations.find((o) => o.id === c.id);
      if (orig && (c.status !== orig.status || c.assigned_to !== orig.assigned_to)) {
        overrides[c.id] = { status: c.status, assigned_to: c.assigned_to };
      }
    }
    if (Object.keys(overrides).length > 0) {
      setLocalOverrides((prev) => ({ ...prev, ...overrides }));
    }
  }, [sharedConversations, localOverrides]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [mobileView, setMobileView] = useState<MobileView>("list");
  // Phase 5 — close/reopen + history + right panel
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeHistory, setCloseHistory] = useState<CloseHistoryRecord[]>([]);
  const [rightTab, setRightTab] = useState<"info" | "chatlog" | "products">("info");
  const [rightCollapsed, setRightCollapsed] = useState(false);
  // Phase 7.9 — filter + admins list + accept state (status/sort ย้ายไป ChatList แล้ว)
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [acceptingChats, setAcceptingChats] = useState<boolean>(user?.is_accepting_chats ?? true);
  useChatAcceptingSync(user?.role === "admin" ? user.admin_id : undefined, setAcceptingChats);
  const [togglingAccept, setTogglingAccept] = useState(false);
  // Phase 7.9 — popup เตือนตอบทับ
  const [conflictPopup, setConflictPopup] = useState<{ assignedTo: string; payload: ChatSendInput } | null>(null);
  const productRequestIdsRef = useRef<Map<string, string>>(new Map());
  const { enabled: liveSendEnabled, refresh: refreshSendMode } = useShopeeSendStatus();

  const selected = conversations.find((c) => c.id === selectedId) ?? null;

  // Phase 7.9 — โหลด admins list สำหรับ filter dropdown (ถ้า role ไม่ใช่ admin)
  useEffect(() => {
    if (user?.role === "admin") return; // admin role ไม่มีสิทธิ์ /users/list
    api().get<{ users: AdminUser[]; canEdit: boolean }>("/users/list").then((r) => {
      setAdmins(r.data.users || []);
    }).catch((e) => {
      catchError(e, "โหลดรายชื่อแอดมินไม่สำเร็จ");
      setAdmins([]);
    });
  }, [user?.role]);

  // ⚡ G-share — conversations มาจาก shared store แล้ว (poll ร่วมกับ shadow-inbox)
  //   ไม่ต้อง loadConversations/usePolling แยกอีก — store ดึงทุก 5 วิให้เอง
  //   เคลียร์ localOverrides เมื่อ shared store อัปเดต (ค่าจริงมาแล้ว)
  //   ⚡ ใช้ ref เก็บ reference เดิม — กัน infinite loop ตอน filterKey เปลี่ยน (sharedConversations เป็น [] ใหม่ทุก render)
  const prevSharedRef = useRef<Conversation[] | null>(null);
  useEffect(() => {
    if (prevSharedRef.current !== sharedConversations) {
      prevSharedRef.current = sharedConversations;
      setLocalOverrides({});
    }
  }, [sharedConversations]);

  // Load messages when conversation changes — โหลดทั้งหมด (เหมือนเดิม)
  // ⚡ dedupe by id กัน duplicate key warning (DB อาจมี message ซ้ำ)
  useEffect(() => {
    if (!selectedId) { setMessages([]); return; }
    setLoadingMessages(true);
    chatService
      .messages(selectedId)
      .then((rows) => {
        const seen = new Set<string>();
        setMessages(rows.filter((m) => {
          if (seen.has(m.id)) return false;
          seen.add(m.id);
          return true;
        }));
      })
      .catch((err) => {
        console.error("load messages failed", err);
        setMessages([]);
      })
      .finally(() => setLoadingMessages(false));
  }, [selectedId]);

  // Phase 7.5 — poll messages เฉพาะข้อความใหม่ (after cursor) — เร็วและเบา
  // ⚠️ merge แทนทับ — กัน product card / temp message ที่เพิ่งส่งหาย
  usePolling(
    useCallback(async () => {
      if (!selectedId) return;
      try {
        // หา timestamp ล่าสุดจาก messages ปัจจุบัน
        const newest = messages.length > 0
          ? messages[messages.length - 1].timestamp
          : undefined;
        if (!newest) return; // ยังไม่มี messages ให้ข้าม (รอ initial load)
        // โหลดเฉพาะข้อความที่ใหม่กว่า newest
        const data = await chatService.messagesPage(selectedId, { limit: 100, after: newest });
        if (data.messages.length === 0) return; // ไม่มีข้อความใหม่
        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const newOnly = data.messages.filter((m) => !existingIds.has(m.id));
          if (newOnly.length === 0) return prev;
          const merged = [...prev, ...newOnly].sort(
            (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
          );
          return merged;
        });
      } catch (err) {
        console.error("poll messages failed", err);
      }
    }, [selectedId, messages]),
    2000,
    { enabled: !!selectedId }
  );

  // Load close history when conversation changes
  useEffect(() => {
    if (!selectedId) { setCloseHistory([]); return; }
    chatService
      .closeHistory(selectedId)
      .then((d) => setCloseHistory(d.history || []))
      .catch(() => setCloseHistory([]));
  }, [selectedId]);

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
    setMobileView("chat");
  }, []);

  const handleBack = useCallback(() => {
    setMobileView("list");
    setSelectedId(null);
  }, []);

  // Phase 7.9 — send พร้อมเช็ค conflict (assigned_to ไม่ใช่ตัวเอง)
  const sendInternal = useCallback(
    async (payload: ChatSendInput, force: boolean, modeOverride?: boolean) => {
      if (!selectedId) return;
      const res = await chatService.sendPart(selectedId, payload, force, modeOverride ?? liveSendEnabled);
      if (res.conflict) {
        // backend บอกว่า assigned ให้คนอื่น → เปิด popup
        setConflictPopup({ assignedTo: res.assigned_to || "?", payload });
        return false;
      }
      const sentMessage = res.message;
      if (sentMessage) setMessages((prev) => [...prev, sentMessage]);
      // ⚡ G-share — invalidate shared store ให้ poll รอบถัดไปดึงใหม่ทันที
      invalidateSharedConversations();
      return true;
    },
    [selectedId, liveSendEnabled]
  );

  const handleSend = useCallback(
    async (payload: ChatSendInput, modeOverride?: boolean) => {
      if (!selectedId) return;
      setSending(true);
      // ไม่ต้องสร้าง tempMsg — sendInternal จะเพิ่ม message จริงจาก API แล้ว
      // ถ้าสร้าง tempMsg ด้วยจะซ้อนกัน 2 อัน (temp + ของจริง) เพราะ id ต่างกัน merge ไม่ออก
      try {
        return await sendInternal(payload, false, modeOverride);
      } catch (e) {
        const body = (e as { response?: { data?: { conflict?: boolean; assigned_to?: string } } })?.response?.data;
        if (body?.conflict) {
          setConflictPopup({ assignedTo: body.assigned_to || "?", payload });
          return false;
        }
        // offline — ไม่มีอะไรต้องทำ (polling จะ sync ให้เมื่อ online)
        catchError(e, "ส่งข้อความไม่สำเร็จ");
        throw e;
      } finally {
        setSending(false);
      }
    },
    [selectedId, sendInternal]
  );

  // ยืนยัน force send (หลัง popup)
  const handleForceSend = useCallback(async () => {
    if (!conflictPopup) return;
    setSending(true);
    try {
      if (await sendInternal(conflictPopup.payload, true)) setConflictPopup(null);
    } catch {
      // ignore
    } finally {
      setSending(false);
    }
  }, [conflictPopup, sendInternal]);

  // รับช่วง — assign ให้ตัวเองแล้วค่อยส่ง
  const handleTakeOver = useCallback(async () => {
    if (!selectedId || !conflictPopup) return;
    setSending(true);
    try {
      await chatService.assign(selectedId, me);
      if (await sendInternal(conflictPopup.payload, false)) setConflictPopup(null);
      // ⚡ G-share — invalidate shared store
      invalidateSharedConversations();
    } catch {
      // ignore
    } finally {
      setSending(false);
    }
  }, [selectedId, conflictPopup, me, sendInternal]);

  // ⚡ "รับเรื่อง" = self-assign ให้คนที่กด (เดิมเรียก handoff pool → ไม่เคย assign ให้คนกด)
  const handleHandoff = useCallback(async () => {
    if (!selectedId || !me) return;
    try {
      await chatService.assign(selectedId, me);
      setConversations((prev) =>
        prev.map((c) => (c.id === selectedId ? { ...c, status: "handoff", assigned_to: me } : c))
      );
      invalidateSharedConversations();
    } catch (e) {
      catchError(e, "รับเรื่องไม่สำเร็จ — อาจมีแอดมินคนอื่นรับไปแล้ว");
    }
  }, [selectedId, me]);

  // Phase 7.9 — เปิด/ปิดสถานะรับแชทของตัวเอง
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

  const handleResolve = useCallback(() => {
    if (!selectedId) return;
    // เปลี่ยนจาก resolve เดิม → เปิด close modal แทน (บังคับกรอกข้อมูล)
    setShowCloseModal(true);
  }, [selectedId]);

  // Phase 5 — ปิดแชท (กรอก reason/category/resolution/note)
  const handleClose = useCallback(
    async (data: { reason: string; category: ProblemCategory; resolution: string; note?: string }) => {
      if (!selectedId) return;
      setClosing(true);
      try {
        await chatService.close(selectedId, data);
        setConversations((prev) =>
          prev.map((c) => (c.id === selectedId ? { ...c, status: "closed" as never } : c))
        );
        setShowCloseModal(false);
        // refresh history
        const d = await chatService.closeHistory(selectedId);
        setCloseHistory(d.history || []);
      } catch {
        // ignore — keep modal open
      } finally {
        setClosing(false);
      }
    },
    [selectedId]
  );

  // Phase 5 — เปิดแชทใหม่ (手动)
  const handleReopen = useCallback(async () => {
    if (!selectedId) return;
    try {
      await chatService.reopen(selectedId, "แอดมินเปิดแชทใหม่");
      setConversations((prev) =>
        prev.map((c) => (c.id === selectedId ? { ...c, status: "handoff" as never } : c))
      );
      const d = await chatService.closeHistory(selectedId);
      setCloseHistory(d.history || []);
    } catch {
      // ignore
    }
  }, [selectedId]);

  // Transfer — โยนแชทให้ admin คนอื่น
  const handleTransfer = useCallback(async (newAdminId: string) => {
    if (!selectedId) return;
    try {
      await api().post("/assignment/reassign", {
        conversation_id: selectedId,
        new_admin_id: newAdminId,
        reason: "โยนแชทจากหน้า tickets",
      });
      setConversations((prev) =>
        prev.map((c) =>
          c.id === selectedId ? { ...c, assigned_to: newAdminId } : c
        )
      );
    } catch {
      // ignore
    }
  }, [selectedId]);

  const handleSuggestProduct = useCallback(() => {
    if (!selectedId) return;
    const suggestion: ChatMessage = {
      id: `sugg_${Date.now()}`,
      role: "admin",
      text: "แนะนำสินค้าแนะนำเพิ่มเติมค่ะ",
      timestamp: new Date().toISOString(),
      products: [{ item_id: "item_rec", name: "สินค้าแนะนำ", price: 999 }],
    };
    setMessages((prev) => [...prev, suggestion]);
  }, [selectedId]);

  // Update ticket fields inline (Zaapi-style)
  const handleTicketChange = useCallback(
    (patch: Partial<Conversation>) => {
      if (!selectedId) return;
      setConversations((prev) =>
        prev.map((c) =>
          c.id === selectedId
            ? { ...c, ...patch, ticket_updated_at: new Date().toISOString() }
            : c
        )
      );
    },
    [selectedId]
  );

  const handleSendCode = useCallback(() => {
    if (!selectedId) return;
    const code: ChatMessage = {
      id: `code_${Date.now()}`,
      role: "admin",
      text: "รหัสยืนยันของคุณคือ 123456 (หมดอายุใน 10 นาที)",
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, code]);
  }, [selectedId]);

  return (
    <div
      className="mobile-ticket-stage relative h-full min-w-0 flex"
      data-mobile-view={mobileView}
      data-info-collapsed={rightCollapsed ? "true" : "false"}
    >
      {/* ── Panel ซ้าย: Conversation list (รวม title + filter + accept ใน ChatList) ── */}
      <div className={`mobile-ticket-list-panel ${mobileView === "list" ? "flex" : "hidden"} lg:flex h-full flex-col w-full lg:w-80 shrink-0 border-r border-border`}>
        <ChatList
          conversations={conversations}
          selectedId={selectedId}
          onSelect={handleSelect}
          admins={admins}
          chatFilter={chatFilter}
          onChatFilterChange={setChatFilter}
          acceptingChats={acceptingChats}
          onToggleAccepting={handleToggleAccepting}
          togglingAccept={togglingAccept}
          totalCount={totalCount}
          assignmentCountScope="tickets"
          tagManager={chatTagManager}
          currentAdminId={user?.admin_id}
          onSearchChange={setSearchQuery}
          onListFiltersChange={setListFilters}
          onPinChanged={canPin ? refreshPins : undefined}
          loading={sharedLoading}
          loadMore={loadMore}
          hasMore={hasMore}
          loadingMore={loadingMore}
        />
      </div>

      {/* ── Panel กลาง: Ticket fields + Chat ── */}
      <div className={`mobile-ticket-chat-panel ${mobileView === "chat" ? "flex" : "hidden"} lg:flex flex-1 h-full min-w-0 relative scoped-mobile-chat-panel`}>
        <TicketChatPanel
          conversation={selected}
          messages={messages}
          onSend={handleSend}
          onRefreshSendMode={refreshSendMode}
          liveSendEnabled={liveSendEnabled}
          onHandoff={handleHandoff}
          onResolve={handleResolve}
          onReopen={handleReopen}
          onTransfer={handleTransfer}
          onSuggestProduct={handleSuggestProduct}
          onTicketChange={handleTicketChange}
          sending={sending}
          onBack={handleBack}
          onInfo={selected ? () => { setRightCollapsed(false); setMobileView("info"); } : undefined}
        />
      </div>

      {/* ── Panel ขวา: ข้อมูล / ประวัติแชท / สินค้า ── (ยืด/หด ได้) */}
      {selected && (
        <>
          {/* Panel เมื่อ expanded */}
          <div
            className={`mobile-ticket-info-panel ${mobileView === "info" ? "flex" : "hidden"} ${rightCollapsed ? "lg:hidden" : "lg:flex"} h-full w-full lg:w-auto transition-[width] duration-200 ease-in-out`}
          >
            <div className="relative h-full flex flex-col w-full lg:w-[340px] border-l border-border bg-surface">
              {/* Tab switcher — 3 tabs */}
              <div className="phone-info-tabs flex border-b border-border shrink-0">
                <button
                  onClick={() => setMobileView("chat")}
                  className="mobile-ticket-info-back min-h-11 min-w-11 px-3 flex items-center justify-center gap-1 text-text-muted"
                  title="กลับไปแชท"
                  aria-label="กลับไปแชท"
                >
                  <ArrowLeft size={16} />
                  <span className="sr-only">กลับ</span>
                </button>
                <button
                  onClick={() => setRightTab("info")}
                  aria-pressed={rightTab === "info"}
                  className={`flex-1 px-3 py-2.5 text-xs font-medium transition-colors ${rightTab === "info" ? "text-brand border-b-2 border-brand" : "text-text-muted hover:text-text"
                    }`}
                >
                  ข้อมูล
                </button>
                <button
                  onClick={() => setRightTab("chatlog")}
                  aria-pressed={rightTab === "chatlog"}
                  className={`flex-1 px-3 py-2.5 text-xs font-medium transition-colors ${rightTab === "chatlog" ? "text-brand border-b-2 border-brand" : "text-text-muted hover:text-text"
                    }`}
                >
                  ประวัติแชท
                </button>
                <button
                  onClick={() => setRightTab("products")}
                  aria-pressed={rightTab === "products"}
                  className={`flex-1 px-3 py-2.5 text-xs font-medium transition-colors ${rightTab === "products" ? "text-brand border-b-2 border-brand" : "text-text-muted hover:text-text"
                    }`}
                >
                  สินค้า
                </button>
                {/* Collapse button */}
                <button
                  onClick={() => { setRightCollapsed(true); setMobileView("chat"); }}
                  className="mobile-ticket-info-collapse hidden px-2 text-text-muted hover:text-text transition-colors shrink-0"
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
                    messages={messages}
                    closeHistory={closeHistory}
                    chatTagManager={chatTagManager}
                    onSuggestProduct={handleSuggestProduct}
                    onCreateTicket={() => { }}
                    onSendCode={handleSendCode}
                  />
                )}
                {rightTab === "chatlog" && (
                  <ChatLogTab messages={messages} />
                )}
                {rightTab === "products" && (
                  <ProductsTab
                    conversation={selected}
                    sendDisabled={selected.platform === "shopee" && !liveSendEnabled}
                    onSendProduct={(product) => {
                      // ดึงข้อมูลจาก schema ต่างๆ ของ Shopee/TikTok/Lazada
                      const itemId = String(product.itemid || product.item_id || product.id || "");
                      const name = String(product.name || product.item_name || product.title || product.product_name || "สินค้า");
                      if (selected.platform === "shopee") {
                        const key = `${selected.id}:${itemId}`;
                        const requestId = productRequestIdsRef.current.get(key) || newChatRequestId();
                        productRequestIdsRef.current.set(key, requestId);
                        void handleSend({ type: "item", item_id: itemId, request_id: requestId }).then((sent) => {
                          if (sent) productRequestIdsRef.current.delete(key);
                        }).catch(() => {});
                        return;
                      }
                      const price = Number(product.price || product.new_check_price || product.gen_price || 0);
                      // image extraction (เหมือน ProductsTab.extractImage)
                      let image: string | undefined;
                      if (Array.isArray(product.images) && product.images.length > 0) {
                        const f = String(product.images[0]);
                        image = f.startsWith("http") ? f : undefined;
                      } else if (product.images && typeof product.images === "object" && !Array.isArray(product.images)) {
                        const list = (product.images as any).image_url_list || (product.images as any).image_id_list;
                        if (Array.isArray(list) && list.length > 0) {
                          const first = String(list[0]);
                          image = first.startsWith("http") ? first : "https://cf.shopee.co.th/file/" + first;
                        }
                      } else if (Array.isArray(product.main_images) && product.main_images.length > 0) {
                        const mi = product.main_images[0];
                        if (mi?.thumb_urls?.length) image = mi.thumb_urls[0];
                        else if (mi?.url) image = mi.url;
                      } else if (typeof product.image_url === "string") {
                        image = product.image_url;
                      } else if (typeof product.image === "string") {
                        image = product.image;
                      }
                      // url extraction — เช็คว่าเป็น string จริง (กัน [object Object])
                      let url: string | undefined;
                      for (const c of [product.short_link, product.url, product.product_link]) {
                        if (typeof c === "string" && c.startsWith("http")) { url = c; break; }
                      }
                      const shop = product.shopname || selected.shop_name;
                      const msg: ChatMessage = {
                        id: `prod_${Date.now()}`,
                        role: "admin",
                        text: `แนะนำสินค้า: ${name}`,
                        timestamp: new Date().toISOString(),
                        products: [{ item_id: itemId, name, price, image, shop, url }],
                      };
                      setMessages((prev) => [...prev, msg]);
                    }}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Expand button — เมื่อ collapsed */}
          {rightCollapsed && (
            <button
              onClick={() => { setRightCollapsed(false); setMobileView("info"); }}
              className="hidden lg:flex absolute top-1/2 right-0 -translate-y-1/2 z-20 w-7 h-16 bg-surface border border-border rounded-l-lg items-center justify-center hover:bg-surface-2 transition-colors shadow-sm"
              title="แสดง panel"
              aria-label="แสดง panel"
            >
              <PanelRightOpen size={16} className="text-text-muted" />
            </button>
          )}
        </>
      )}

      {/* ── Close Chat Modal ── */}
      {showCloseModal && selected && (
        <CloseChatModal
          conversation={selected}
          onClose={() => setShowCloseModal(false)}
          onSubmit={handleClose}
          loading={closing}
        />
      )}

      {/* Phase 7.9 — Conflict popup (ตอบทับแชทที่ assign ให้คนอื่น) */}
      {conflictPopup && (
        <ModalLayer presentation="center" className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="ticket-assign-modal-title" className="mobile-confirm-dialog bg-surface rounded-xl border border-border p-5 max-w-md w-full shadow-xl">
            <div className="flex items-center gap-2 mb-3">
              <div className="w-8 h-8 rounded-full bg-warning/15 flex items-center justify-center flex-shrink-0">
                <Info size={16} className="text-warning" />
              </div>
              <h3 id="ticket-assign-modal-title" className="text-sm font-semibold text-text">แชทนี้ assign ให้แอดมินคนอื่น</h3>
            </div>
            <p className="text-xs text-text-muted mb-4">
              แชทนี้ถูกมอบหมายให้ <code className="bg-surface-2 px-1.5 py-0.5 rounded font-mono text-text">{conflictPopup.assignedTo}</code> แล้ว
              <br />
              ถ้าส่งต่อไป ข้อความจะถูกบันทึก log ไว้เป็น &quot;forced override&quot;
              <br />
              <span className="text-text-subtle">รายการที่จะส่ง: &quot;{conflictPreview(conflictPopup.payload)}&quot;</span>
            </p>
            <div className="flex items-center gap-2 justify-end">
              <button
                onClick={() => setConflictPopup(null)}
                className="px-3 py-1.5 rounded-md text-xs text-text-muted hover:bg-surface-2 transition-colors"
              >
                ยกเลิก
              </button>
              <button
                onClick={handleTakeOver}
                disabled={sending}
                className="px-3 py-1.5 rounded-md text-xs bg-brand text-white hover:bg-brand/90 transition-colors disabled:opacity-50"
              >
                {sending ? "..." : "รับช่วง + ส่ง"}
              </button>
              <button
                onClick={handleForceSend}
                disabled={sending}
                className="px-3 py-1.5 rounded-md text-xs bg-warning/15 text-warning hover:bg-warning/25 transition-colors disabled:opacity-50"
              >
                {sending ? "..." : "ส่งทับ (force)"}
              </button>
            </div>
          </div>
        </ModalLayer>
      )}
    </div>
  );
}
