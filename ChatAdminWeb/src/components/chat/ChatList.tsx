// ChatList — left column: list of conversations across 3 platforms
// filter: title + search + multi-select platform/status/shop + admin filter + accept toggle + sort
"use client";
import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { PlatformIcon } from "@/components/ui/PlatformIcon";
import { Badge } from "@/components/ui/Badge";
import { Search, ChevronDown, Check, X, ArrowDownUp, MessageSquare, Trash2, RotateCcw, Pin, Tag } from "lucide-react";
import type { Conversation, Platform, AdminUser } from "@/lib/types";
import { formatDateLabel } from "@/components/shadow/DateBanner";
import { AnnotationDot, type Annotation } from "@/components/ui/AnnotationDot";
import { ModalLayer } from "@/components/ui/ModalLayer";
import { useFocusTrap } from "@/lib/useKeyboardShortcuts";
import { PageIdentityMark } from "@/components/ui/PageIdentityMark";
import { api } from "@/lib/apiClient";
import { confirm } from "@/components/ui/ConfirmDialog";
import type { ChatTag, ConversationTagManager } from "@/lib/useConversationTags";

export interface InboxListFilters {
  platforms: Platform[];
  shops: string[];
  chatStatus: "all" | "bot" | "handoff" | "closed";
  msgStatus: "all" | "unread" | "read" | "unreplied";
  sort: "recent" | "oldest" | "name";
  tags: string[];
}

interface Props {
  onListFiltersChange?: (filters: InboxListFilters) => void;
  onPinChanged?: () => void | Promise<void>;
  conversations: Conversation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  // Phase 7.10 — admin filter + accept toggle (ย้ายมารวมใน ChatList)
  admins?: AdminUser[];
  chatFilter?: string; // "me" | "all" | admin_id
  onChatFilterChange?: (filter: string) => void;
  acceptingChats?: boolean;
  onToggleAccepting?: () => void;
  togglingAccept?: boolean;
  // ⚡ total count จริงจาก DB (ไม่จำกัดด้วย limit) — ถ้าไม่ส่ง จะใช้ filtered.length
  totalCount?: number;
  assignmentCountScope?: "tickets" | "botworker";
  tagManager?: ConversationTagManager;
  currentAdminId?: string;
  // ⚡ server-side search — เมื่อส่ง callback นี้ จะใช้ server search แทน client filter
  //   ทำให้เจอแชทที่อยู่นอก 2000 ล่าสุด (เช่น ลูกค้าคนเดียวทักหลายร้าน)
  onSearchChange?: (search: string) => void;
  // ⚡ loading state — แสดง skeleton ตอนกำลัง fetch (กันหน้าว่างกระพริบ)
  loading?: boolean;
  // ⚡ Phase 3B-1 — annotations (markup) — ถ้าส่งมาจะ render AnnotationDot ในแต่ละ row
  annotationsMap?: Map<string, Annotation>;
  annotationsScope?: "test_assignment" | "shadow_bot";
  onAnnotationsChange?: () => void;
  // ⚡ Phase 3B-5 — ปุ่มลบรายแชท (soft delete) — ถ้าส่งมาจะ render ในแต่ละ row
  //   ใช้ span role=button เพื่อกัน nested <button> (hydration error)
  onDeleteConversation?: (conversationId: string) => void;
  // ⚡ trash tab — ปุ่มกู้คืนรายแชท (restore soft-deleted) — ถ้าส่งมาจะ render ในแต่ละ row
  onRestoreConversation?: (conversationId: string) => void;
  // ⚡ Phase 1 pagination — server-side infinite scroll
  //   ถ้าส่งมา จะเรียก loadMore ตอน scroll ใกล้ล่างแทนการ slice ใน memory
  loadMore?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
}

// ⚡ แยก filter เป็น 2 ประเภท: สถานะแชท + สถานะข้อความ
type ChatStatusFilter = "all" | "bot" | "handoff" | "closed";
type MsgStatusFilter = "all" | "unread" | "read" | "unreplied";

const chatStatusOptions: { value: ChatStatusFilter; label: string }[] = [
  { value: "all", label: "ทั้งหมด" },
  { value: "bot", label: "บอทตอบ" },
  { value: "handoff", label: "ส่งต่อแอดมิน" },
  { value: "closed", label: "ปิดแล้ว" },
];

const msgStatusOptions: { value: MsgStatusFilter; label: string }[] = [
  { value: "all", label: "ทั้งหมด" },
  { value: "unread", label: "ยังไม่อ่าน" },
  { value: "read", label: "อ่านแล้ว" },
  { value: "unreplied", label: "ยังไม่ตอบ" },
];

type SortOption = "recent" | "oldest" | "name";

const sortOptions: { value: SortOption; label: string }[] = [
  { value: "recent", label: "ใหม่ล่าสุด" },
  { value: "oldest", label: "เก่าสุด" },
  { value: "name", label: "ตามตัวอักษร" },
];

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "เมื่อสักครู่";
  if (m < 60) return `${m} นาที`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} ชม.`;
  const d = Math.floor(h / 24);
  // ⚡ เกิน 7 วัน → แสดงวันที่ (เช่น "5 ก.ย. 2569") ภายใน 7 วัน → แสดงจำนวนวัน
  if (d > 7) return formatDateLabel(iso);
  return `${d} วัน`;
}

// แปลง ISO → HH:MM (24 ชม. ภาษาไทย)
function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

// รวม: "12:45 · 5 นาที" หรือ "12:45" ถ้าไม่มี timeAgo
function timeLabel(iso: string): string {
  const t = formatTime(iso);
  const a = timeAgo(iso);
  if (t && a) return `${t} · ${a}`;
  return t || a;
}

const statusTone: Record<string, "brand" | "coral" | "neutral" | "pale"> = {
  closed: "neutral",
  bot: "brand",
  handoff: "coral",
};

const statusLabel: Record<string, string> = {
  closed: "ปิด",
  bot: "บอท",
  handoff: "แอดมิน",
};

export function ChatTagSummary({ tags, tagIds, className = "" }: { tags: ChatTag[]; tagIds: string[]; className?: string }) {
  if (!tagIds.length) return null;
  const assigned = tagIds.map((id) => tags.find((tag) => tag.tag_id === id)).filter((tag): tag is ChatTag => !!tag);
  const label = `${tagIds.length} แท็ก${assigned.length ? `: ${assigned.map((tag) => tag.name).join(", ")}` : ""}`;
  return (
    <span
      role="group"
      aria-label={label}
      title={assigned.map((tag) => tag.name).join(", ") || `${tagIds.length} แท็ก`}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-surface-2 px-2 py-0.5 text-[10px] text-text-muted whitespace-nowrap ${className}`}
    >
      <span className="inline-flex items-center gap-0.5" aria-hidden="true">
        {assigned.slice(0, 3).map((tag) => (
          <span key={tag.tag_id} className="h-2 w-2 rounded-full border border-border" style={{ backgroundColor: tag.color }} />
        ))}
      </span>
      <span>{tagIds.length} แท็ก</span>
    </span>
  );
}

export function ChatTagCreateForm({
  name,
  color,
  busy,
  onNameChange,
  onColorChange,
  onCreate,
}: {
  name: string;
  color: string;
  busy: boolean;
  onNameChange: (name: string) => void;
  onColorChange: (color: string) => void;
  onCreate: (name: string, color: string) => void;
}) {
  return (
    <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (name.trim()) onCreate(name.trim(), color); }}>
      <input
        value={name}
        onChange={(event) => onNameChange(event.target.value)}
        maxLength={30}
        placeholder="สร้างแท็กใหม่"
        disabled={busy}
        className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface px-2 text-sm"
      />
      <label className="flex h-9 shrink-0 items-center rounded-lg border border-border px-2" title="สีแท็ก">
        <span className="mr-1 text-[11px] text-text-muted">สี</span>
        <input
          type="color"
          aria-label="สีแท็ก"
          value={color}
          disabled={busy}
          onChange={(event) => onColorChange(event.target.value)}
          className="h-6 w-6 cursor-pointer border-0 bg-transparent p-0"
        />
      </label>
      <button type="submit" disabled={busy || !name.trim()} className="h-9 rounded-lg bg-brand px-3 text-sm text-white disabled:opacity-40">เพิ่ม</button>
    </form>
  );
}

export function ChatList({
  conversations,
  selectedId,
  onSelect,
  admins = [],
  chatFilter = "me",
  onChatFilterChange,
  acceptingChats = true,
  onToggleAccepting,
  togglingAccept = false,
  totalCount,
  assignmentCountScope,
  tagManager,
  currentAdminId,
  onListFiltersChange,
  onPinChanged,
  onSearchChange,
  loading = false,
  annotationsMap,
  annotationsScope = "shadow_bot",
  onAnnotationsChange,
  onDeleteConversation,
  onRestoreConversation,
  loadMore,
  hasMore = false,
  loadingMore = false,
}: Props) {
  const [search, setSearch] = useState("");
  const [assignmentCounts, setAssignmentCounts] = useState<{
    total: number; pending: number; by_admin: Record<string, number>;
  } | null>(null);
  useEffect(() => {
    if (!assignmentCountScope) return;
    let active = true;
    const refresh = async () => {
      try {
        const r = await api().get<{ total: number; pending: number; by_admin: Record<string, number> }>(
          "/conversation-assignment-counts", { params: { scope: assignmentCountScope } }
        );
        if (active) setAssignmentCounts(r.data);
      } catch {
        if (active) setAssignmentCounts(null);
      }
    };
    void refresh();
    const timer = setInterval(refresh, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [assignmentCountScope]);
  // ⚡ server-side search debounce — ถ้ามี onSearchChange จะส่งไป API แทน client filter
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleSearchChange = useCallback((value: string) => {
    setSearch(value);
    if (onSearchChange) {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      searchTimerRef.current = setTimeout(() => {
        onSearchChange(value);
      }, 300);
    }
  }, [onSearchChange]);
  const [platforms, setPlatforms] = useState<Set<Platform>>(new Set());
  const [chatStatus, setChatStatus] = useState<ChatStatusFilter>("all");
  const [msgStatus, setMsgStatus] = useState<MsgStatusFilter>("all");
  const [shops, setShops] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<SortOption>("recent");
  const [showPlatformDropdown, setShowPlatformDropdown] = useState(false);
  const [showShopDropdown, setShowShopDropdown] = useState(false);
  const [showAdminDropdown, setShowAdminDropdown] = useState(false);
  const [showSortDropdown, setShowSortDropdown] = useState(false);
  const [showChatStatusDropdown, setShowChatStatusDropdown] = useState(false);
  const [showMsgStatusDropdown, setShowMsgStatusDropdown] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [tagFilter, setTagFilter] = useState<Set<string>>(new Set());
  const [showTagDropdown, setShowTagDropdown] = useState(false);
  const [pinTarget, setPinTarget] = useState<Conversation | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState("");
  const updatePin = async (visibility: "private" | "everyone", pinned: boolean) => {
    if (!pinTarget || !assignmentCountScope || pinBusy) return;
    setPinBusy(true);
    setPinError("");
    try {
      await api().patch("/conversation-pins", {
        scope: assignmentCountScope, conversation_id: pinTarget.id, visibility, pinned,
      });
      await onPinChanged?.();
      setPinTarget(null);
    } catch {
      setPinError("บันทึกหมุดไม่สำเร็จ กรุณาลองอีกครั้ง");
    } finally {
      setPinBusy(false);
    }
  };
  const tagsEnabled = !!tagManager && !!assignmentCountScope;
  const canEditTags = tagsEnabled && tagManager?.canEdit === true;
  const tags = tagManager?.tags || [];
  const [tagTarget, setTagTarget] = useState<Conversation | null>(null);
  const [tagBusy, setTagBusy] = useState(false);
  const [tagError, setTagError] = useState("");
  const [newTag, setNewTag] = useState("");
  const [newTagColor, setNewTagColor] = useState("#64748b");
  const tagIdsOf = (c: Conversation) => tagManager?.tagIdsOf(c) || c.tag_ids || [];
  const runTagAction = async (action: () => Promise<void>, failure: string) => {
    if (tagBusy) return;
    setTagBusy(true);
    setTagError("");
    try { await action(); } catch { setTagError(failure); } finally { setTagBusy(false); }
  };
  const clearTags = () => tagTarget && runTagAction(async () => {
    await tagManager?.clearTags(tagTarget);
  }, "ถอดแท็กไม่สำเร็จ กรุณาลองอีกครั้ง");
  const toggleTag = (tagId: string, on: boolean) => tagTarget && runTagAction(
    async () => { await tagManager?.toggleTag(tagTarget, tagId, on); }, "บันทึกแท็กไม่สำเร็จ กรุณาลองอีกครั้ง");
  const deleteTag = async (tag: ChatTag) => {
    const ok = await confirm.ask({
      title: `ลบแท็ก "${tag.name}"?`,
      message: "แท็กนี้จะถูกถอดออกจากทุกแชท ย้อนกลับไม่ได้",
      confirmText: "ลบแท็ก", variant: "danger",
    });
    if (!ok) return;
    await runTagAction(async () => {
      await api().delete("/chat-tags", { params: { tag_id: tag.tag_id } });
      await tagManager?.reload();
      setTagFilter((prev) => { const next = new Set(prev); next.delete(tag.tag_id); return next; });
      await onPinChanged?.();
    }, "ลบแท็กไม่สำเร็จ หรือไม่มีสิทธิ์");
  };
  const createTag = (name: string, color: string) => {
    if (!name.trim() || !tagTarget || !tagManager) return;
    void runTagAction(async () => {
      const created = (await api().post<ChatTag>("/chat-tags", { name: name.trim(), color })).data;
      await tagManager.reload();
      setNewTag("");
      await tagManager.toggleTag(tagTarget, created.tag_id, true);
    }, "สร้างแท็กไม่สำเร็จ (ชื่อซ้ำหรือไม่มีสิทธิ์)");
  };
  const [directoryShops, setDirectoryShops] = useState<{ id: string; name: string; platform: Platform }[]>([]);
  useEffect(() => {
    if (!onListFiltersChange) return;
    let active = true;
    api().get<{ rows: { shop_id: string; shopname: string; platform: Platform }[] }>("/conversation-shop-options", { params: { scope: assignmentCountScope } })
      .then((r) => {
        if (active) setDirectoryShops((r.data.rows || []).map((shop) => ({
          id: shop.shop_id, name: shop.shopname, platform: shop.platform,
        })));
      }).catch(() => { if (active) setDirectoryShops([]); });
    return () => { active = false; };
  }, [onListFiltersChange, assignmentCountScope]);
  useEffect(() => {
    onListFiltersChange?.({ platforms: [...platforms].sort(), shops: [...shops].sort(), chatStatus, msgStatus, sort, tags: [...tagFilter].sort() });
  }, [platforms, shops, chatStatus, msgStatus, sort, tagFilter, onListFiltersChange]);

  // ดึงรายชื่อร้านทั้งหมดจาก conversations (กรองตาม platform ที่เลือก)
  const availableShops = useMemo(() => {
    const source = onListFiltersChange ? directoryShops : conversations.map((c) => ({
      id: c.shop_id, name: c.shop_name?.trim() || c.shop_id, platform: c.platform,
    }));
    const groups = new Map<string, { name: string; platform: Platform; keys: string[] }>();
    for (const shop of source) {
      if (platforms.size && !platforms.has(shop.platform)) continue;
      const groupKey = `${shop.platform}|${shop.name.trim().toLocaleLowerCase("th")}`;
      const key = `${shop.id}|${shop.platform}`;
      const group = groups.get(groupKey);
      if (group) {
        if (!group.keys.includes(key)) group.keys.push(key);
      } else {
        groups.set(groupKey, { name: shop.name, platform: shop.platform, keys: [key] });
      }
    }
    return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, "th"));
  }, [conversations, platforms, directoryShops, onListFiltersChange]);
  const selectedShopOptions = availableShops.filter((shop) => shop.keys.every((key) => shops.has(key)));

  const filtered = useMemo(() => {
    if (onListFiltersChange) return conversations;
    let result = conversations;

    // Platform filter (multi-select)
    if (platforms.size > 0) {
      result = result.filter((c) => platforms.has(c.platform));
    }

    // ⚡ แยก filter: สถานะแชท + สถานะข้อความ
    // สถานะแชท: bot / handoff / closed
    if (chatStatus !== "all") {
      result = result.filter((c) => {
        if (chatStatus === "bot") return c.status === "bot";
        if (chatStatus === "handoff") return c.status === "handoff";
        if (chatStatus === "closed") return c.status === "closed";
        return true;
      });
    }
    // สถานะข้อความ: unread / read / unreplied
    if (msgStatus !== "all") {
      result = result.filter((c) => {
        if (msgStatus === "unread") return (c.unread || 0) > 0;
        if (msgStatus === "read") return (c.unread || 0) === 0;
        if (msgStatus === "unreplied") return (c.unread || 0) === 0 && c.status === "handoff";
        return true;
      });
    }

    // Shop filter (multi-select)
    if (shops.size > 0) {
      result = result.filter((c) => shops.has(`${c.shop_id}|${c.platform}`));
    }

    // Search
    // ⚡ ถ้ามี onSearchChange → server กรองให้แล้ว ไม่ต้อง filter ซ้ำใน client
    if (search && !onSearchChange) {
      const q = search.toLowerCase();
      result = result.filter(
        (c) =>
          (c.customer_name || "").toLowerCase().includes(q) ||
          (c.last_message || "").toLowerCase().includes(q) ||
          (c.shop_name || "").toLowerCase().includes(q)
      );
    }

    // Sort
    const sorted = [...result];
    switch (sort) {
      case "recent":
        sorted.sort((a, b) => new Date(b.last_timestamp).getTime() - new Date(a.last_timestamp).getTime());
        break;
      case "oldest":
        sorted.sort((a, b) => new Date(a.last_timestamp).getTime() - new Date(b.last_timestamp).getTime());
        break;
      case "name":
        sorted.sort((a, b) => a.customer_name.localeCompare(b.customer_name, "th"));
        break;
    }
    return sorted;
  }, [conversations, platforms, chatStatus, msgStatus, shops, search, sort, onListFiltersChange]);

  // ⚡ Incremental rendering — โหลดทีละ 50 รายการ เพื่อลดการหน่วง
  //    เมื่อ filter/sort เปลี่ยน รีเซ็ตเป็น 50 รายการแรก
  //    เมื่อ scroll ใกล้ล่าง โหลดเพิ่ม 50 รายการ
  //    ⚡ A1 — แยก "filter/sort เปลี่ยน" (reset renderCount) จาก "conversations poll ใหม่" (ไม่ reset)
  //      กัน scroll กระโดดกลับบนทุก 3 วิเมื่อ poll ดึง conversations ใหม่
  //    ⚡ Phase 1 — ถ้ามี loadMore (server-side pagination) → เรียก API แทน slice
  const RENDER_BATCH = 50;
  const [renderCount, setRenderCount] = useState(RENDER_BATCH);
  const listRef = useRef<HTMLDivElement>(null);
  // track filter/sort signature — ถ้าเปลี่ยน → reset renderCount
  // ถ้าแค่ conversations เปลี่ยน (poll) → ไม่ reset (กัน scroll กระโดด)
  const filterSignature = `${[...platforms].sort().join(",")}|${chatStatus}|${msgStatus}|${[...shops].sort().join(",")}|${search}|${sort}|${chatFilter}`;
  const prevFilterSigRef = useRef(filterSignature);
  useEffect(() => {
    if (prevFilterSigRef.current !== filterSignature) {
      prevFilterSigRef.current = filterSignature;
      setRenderCount(RENDER_BATCH);
      // ⚡ scroll กลับบนเฉพาะตอน filter เปลี่ยน
      if (listRef.current) listRef.current.scrollTop = 0;
    }
  }, [filterSignature]);
  // ⚡ หลัง loadMore โหลดเสร็จ (filtered.length เพิ่มขึ้น) → เพิ่ม renderCount อัตโนมัติ
  //   กันกรณีผู้ใช้อยู่ล่างสุดแล้วไม่มี scroll event ใหม่มา trigger
  const prevFilteredLenRef = useRef(filtered.length);
  useEffect(() => {
    if (filtered.length > prevFilteredLenRef.current) {
      prevFilteredLenRef.current = filtered.length;
      setRenderCount((c) => Math.min(c + RENDER_BATCH, filtered.length));
    } else if (filtered.length < prevFilteredLenRef.current) {
      // filter เปลี่ยนหรือ refresh → sync ref
      prevFilteredLenRef.current = filtered.length;
    }
  }, [filtered.length]);
  // ⚡ ใช้ incremental rendering เสมอ — slice 0..renderCount เพื่อลดจำนวน DOM
  //   ถ้ามี loadMore (server-side pagination) → เรียก API เมื่อ render ครบที่โหลดแล้ว
  //   ถ้าไม่มี loadMore → ใช้ client-side incremental rendering เดิม
  const visibleItems = filtered.slice(0, renderCount);
  const handleListScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 200) {
      // เพิ่ม renderCount ก่อน (client-side incremental)
      if (renderCount < filtered.length) {
        setRenderCount((c) => Math.min(c + RENDER_BATCH, filtered.length));
      }
      // ⚡ ถ้า render ครบที่โหลดแล้ว + มี loadMore → เรียก API โหลด page ถัดไป
      if (loadMore && hasMore && !loadingMore && renderCount >= filtered.length) {
        loadMore();
      }
    }
  }, [renderCount, filtered.length, loadMore, hasMore, loadingMore]);

  function togglePlatform(p: Platform) {
    setPlatforms((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  }

  function toggleShop(keys: string[]) {
    setShops((prev) => {
      const next = new Set(prev);
      const selected = keys.every((key) => next.has(key));
      for (const key of keys) {
        if (selected) next.delete(key);
        else next.add(key);
      }
      return next;
    });
  }

  function clearAll() {
    setPlatforms(new Set());
    setChatStatus("all");
    setMsgStatus("all");
    setShops(new Set());
    setSearch("");
    if (onSearchChange) onSearchChange("");
  }

  const activeFilterCount = platforms.size + (chatStatus !== "all" ? 1 : 0) + (msgStatus !== "all" ? 1 : 0) + selectedShopOptions.length;

  return (
    <div className="mobile-chat-list w-full bg-surface flex flex-col h-full">
      {/* Header — title + search + collapsible filters */}
      <div className="mobile-chat-list-header p-2.5 border-b border-border space-y-2">
        {/* Row 1: title + count + accept toggle */}
        <div className="mobile-chat-list-title-row flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <PageIdentityMark kind="inbox" icon={MessageSquare} className="w-7 h-7 shrink-0" />
            <h2 className="mobile-chat-list-title font-semibold text-text text-sm truncate">กล่องข้อความ</h2>
            <Badge tone="brand">{totalCount != null ? totalCount : filtered.length}</Badge>
            {activeFilterCount > 0 && (
              <button onClick={clearAll} className="text-[10px] text-text-muted hover:text-vibrant-coral transition-colors">
                ล้าง ({activeFilterCount})
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onToggleAccepting && (
              <button
                onClick={onToggleAccepting}
                disabled={togglingAccept}
                className={`flex items-center gap-1 h-6 px-2 rounded text-[11px] font-medium shrink-0 ${acceptingChats
                    ? "bg-green-500/10 text-green-600 hover:bg-green-500/20"
                    : "bg-yellow-500/10 text-yellow-600 hover:bg-yellow-500/20"
                  } ${togglingAccept ? "opacity-50 cursor-not-allowed" : ""}`}
                title={acceptingChats ? "คลิกเพื่อหยุดรับแชท" : "คลิกเพื่อรับแชท"}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${acceptingChats ? "bg-green-500" : "bg-yellow-500"}`} />
                {acceptingChats ? "รับแชท" : "พัก"}
              </button>
            )}
            {/* Filter toggle button — พับ/กางตัวกรอง */}
            <button
              onClick={() => setShowFilters(!showFilters)}
              className={`flex items-center gap-1 h-6 px-2 rounded text-[11px] font-medium transition-colors ${
                showFilters || activeFilterCount > 0
                  ? "bg-brand/10 text-brand"
                  : "bg-surface-2 text-text-muted hover:text-text"
              }`}
              title={showFilters ? "ซ่อนตัวกรอง" : "แสดงตัวกรอง"}
            >
              <ArrowDownUp size={11} />
              ตัวกรอง
              {activeFilterCount > 0 && (
                <span className="ml-0.5 px-1 rounded-full bg-brand text-white text-[9px] leading-none">
                  {activeFilterCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-subtle" />
          <input
            type="text"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="ค้นหา ชื่อ / ข้อความ / ร้าน / order_sn / conversation_id / user_id..."
              className="mobile-chat-search w-full h-8 pl-8 pr-3 rounded-lg border border-border bg-surface text-xs text-text placeholder:text-text-subtle focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand/40"
          />
        </div>

        {/* Filter row — collapsible (พับได้) */}
        {showFilters && (
        <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-border-subtle">
          {/* Admin filter (ผู้รับ) — single-select แต่ใช้ pattern เดียวกับ Dropdown */}
          {onChatFilterChange && (
            <div className="relative">
              <button
                onClick={() => { setShowAdminDropdown(!showAdminDropdown); setShowPlatformDropdown(false); setShowShopDropdown(false); setShowSortDropdown(false); setShowChatStatusDropdown(false); setShowMsgStatusDropdown(false); }}
                style={{ minWidth: "84px" }}
                className={`h-7 px-2 text-[11px] rounded-md border border-border bg-surface flex items-center gap-1 transition-colors text-text-muted hover:text-text hover:bg-surface-2 ${chatFilter !== "me" ? "border-brand/40 text-text" : ""}`}
              >
                <span className="text-text-subtle shrink-0">ผู้รับ:</span>
                <span className="font-medium truncate" style={{ minWidth: "40px", maxWidth: "70px" }}>
                  {chatFilter === "me" ? "ฉัน" : chatFilter === "all" ? "ทั้งหมด" : chatFilter === "pending_handoff" ? "รอจ่ายงาน" : (admins.find((a) => a.admin_id === chatFilter)?.name || admins.find((a) => a.admin_id === chatFilter)?.username || chatFilter)}
                </span>
                <ChevronDown size={10} className="text-text-muted shrink-0" />
              </button>
              {showAdminDropdown && (
                <FilterMenu label="ผู้รับแชท" onClose={() => setShowAdminDropdown(false)}>
                    <button onClick={() => { onChatFilterChange("me"); setShowAdminDropdown(false); }} className={`w-full flex justify-between gap-2 text-left px-2.5 py-1.5 text-[11px] hover:bg-surface-2 ${chatFilter === "me" ? "text-brand font-medium" : "text-text"}`}><span>ฉัน</span><span>{currentAdminId ? assignmentCounts?.by_admin[currentAdminId] ?? 0 : "–"}</span></button>
                    <button onClick={() => { onChatFilterChange("all"); setShowAdminDropdown(false); }} className={`w-full flex justify-between gap-2 text-left px-2.5 py-1.5 text-[11px] hover:bg-surface-2 ${chatFilter === "all" ? "text-brand font-medium" : "text-text"}`}><span>ทั้งหมด</span><span>{assignmentCounts?.total ?? "–"}</span></button>
                    {assignmentCountScope && <button onClick={() => { onChatFilterChange("pending_handoff"); setShowAdminDropdown(false); }} className={`w-full flex justify-between gap-2 text-left px-2.5 py-1.5 text-[11px] hover:bg-surface-2 ${chatFilter === "pending_handoff" ? "text-brand font-medium" : "text-text"}`}><span>รอจ่ายงาน</span><span>{assignmentCounts?.pending ?? "–"}</span></button>}
                    {admins.length > 0 && (
                      <>
                        <div className="border-t border-border my-1" />
                        {admins.map((a) => (
                          <button key={a.admin_id} onClick={() => { onChatFilterChange(a.admin_id); setShowAdminDropdown(false); }} className={`w-full flex justify-between gap-2 text-left px-2.5 py-1.5 text-[11px] hover:bg-surface-2 ${chatFilter === a.admin_id ? "text-brand font-medium" : "text-text"}`}>
                            <span>{a.name || a.username}</span><span>{assignmentCounts?.by_admin[a.admin_id] ?? 0}</span>
                          </button>
                        ))}
                      </>
                    )}
                </FilterMenu>
              )}
            </div>
          )}

          {/* Platform multi-select — displayLabel แสดงชื่อที่เลือก + minLabelWidth กันขยับ */}
          <Dropdown
            label="แพลตฟอร์ม"
            displayLabel={platforms.size === 0 ? "ทั้งหมด" : platforms.size === 1 ? Array.from(platforms)[0] : `${platforms.size} เลือก`}
            selectedCount={platforms.size}
            minLabelWidth={48}
            open={showPlatformDropdown}
            onToggle={() => { setShowPlatformDropdown(!showPlatformDropdown); setShowAdminDropdown(false); setShowShopDropdown(false); setShowSortDropdown(false); setShowChatStatusDropdown(false); setShowMsgStatusDropdown(false); }}
            onClose={() => setShowPlatformDropdown(false)}
          >
            {(["shopee", "tiktok", "lazada"] as Platform[]).map((p) => (
              <DropdownCheckItem
                key={p}
                checked={platforms.has(p)}
                onClick={() => togglePlatform(p)}
              >
                <PlatformIcon platform={p} size={14} />
                <span className="capitalize">{p}</span>
              </DropdownCheckItem>
            ))}
          </Dropdown>

          {/* ⚡ สถานะแชท dropdown — bot / handoff / closed */}
          <Dropdown
            label="แชท"
            displayLabel={chatStatusOptions.find((s) => s.value === chatStatus)?.label || "ทั้งหมด"}
            selectedCount={chatStatus !== "all" ? 1 : 0}
            minLabelWidth={40}
            open={showChatStatusDropdown}
            onToggle={() => { setShowChatStatusDropdown(!showChatStatusDropdown); setShowMsgStatusDropdown(false); setShowAdminDropdown(false); setShowPlatformDropdown(false); setShowShopDropdown(false); setShowSortDropdown(false); }}
            onClose={() => setShowChatStatusDropdown(false)}
          >
            {chatStatusOptions.map((s) => (
              <DropdownCheckItem
                key={s.value}
                checked={chatStatus === s.value}
                onClick={() => { setChatStatus(s.value); setShowChatStatusDropdown(false); }}
              >
                <span>{s.label}</span>
              </DropdownCheckItem>
            ))}
          </Dropdown>

          {/* ⚡ สถานะข้อความ dropdown — unread / read / unreplied */}
          <Dropdown
            label="ข้อความ"
            displayLabel={msgStatusOptions.find((s) => s.value === msgStatus)?.label || "ทั้งหมด"}
            selectedCount={msgStatus !== "all" ? 1 : 0}
            minLabelWidth={52}
            open={showMsgStatusDropdown}
            onToggle={() => { setShowMsgStatusDropdown(!showMsgStatusDropdown); setShowChatStatusDropdown(false); setShowAdminDropdown(false); setShowPlatformDropdown(false); setShowShopDropdown(false); setShowSortDropdown(false); }}
            onClose={() => setShowMsgStatusDropdown(false)}
          >
            {msgStatusOptions.map((s) => (
              <DropdownCheckItem
                key={s.value}
                checked={msgStatus === s.value}
                onClick={() => { setMsgStatus(s.value); setShowMsgStatusDropdown(false); }}
              >
                <span>{s.label}</span>
              </DropdownCheckItem>
            ))}
          </Dropdown>

          {/* Tag multi-select (server filter, any-of) */}
          {onListFiltersChange && tags.length > 0 && (
            <Dropdown
              label="แท็ก"
              displayLabel={tagFilter.size === 0 ? "ทั้งหมด" : tagFilter.size === 1 ? tags.find((t) => tagFilter.has(t.tag_id))?.name || "1 แท็ก" : `${tagFilter.size} แท็ก`}
              selectedCount={tagFilter.size}
              minLabelWidth={48}
              open={showTagDropdown}
              onToggle={() => setShowTagDropdown(!showTagDropdown)}
              onClose={() => setShowTagDropdown(false)}
            >
              {tags.map((t) => (
                <DropdownCheckItem
                  key={t.tag_id}
                  checked={tagFilter.has(t.tag_id)}
                  onClick={() => setTagFilter((prev) => { const next = new Set(prev); if (!next.delete(t.tag_id)) next.add(t.tag_id); return next; })}
                >
                  <span style={{ color: t.color }}>{t.name}</span>
                </DropdownCheckItem>
              ))}
            </Dropdown>
          )}

          {/* Shop multi-select */}
          <Dropdown
            label="ร้าน"
            displayLabel={selectedShopOptions.length === 0 ? "ทั้งหมด" : selectedShopOptions.length === 1 ? selectedShopOptions[0].name : `${selectedShopOptions.length} ร้าน`}
            selectedCount={selectedShopOptions.length}
            minLabelWidth={48}
            open={showShopDropdown}
            onToggle={() => { setShowShopDropdown(!showShopDropdown); setShowAdminDropdown(false); setShowPlatformDropdown(false); setShowSortDropdown(false); setShowChatStatusDropdown(false); setShowMsgStatusDropdown(false); }}
            onClose={() => setShowShopDropdown(false)}
            disabled={availableShops.length === 0}
          >
            <div className="max-h-48 overflow-y-auto">
              {availableShops.map((s) => {
                const key = `${s.platform}|${s.name}`;
                return (
                  <DropdownCheckItem
                    key={key}
                    checked={s.keys.every((shopKey) => shops.has(shopKey))}
                    onClick={() => toggleShop(s.keys)}
                  >
                    <PlatformIcon platform={s.platform} size={12} />
                    <span className="truncate">{s.name}</span>
                  </DropdownCheckItem>
                );
              })}
            </div>
          </Dropdown>

          {/* Sort dropdown — แสดง label ที่เลือก */}
          <Dropdown
            label="เรียง"
            displayLabel={sortOptions.find((s) => s.value === sort)?.label || "ใหม่ล่าสุด"}
            selectedCount={sort !== "recent" ? 1 : 0}
            minLabelWidth={52}
            open={showSortDropdown}
            onToggle={() => { setShowSortDropdown(!showSortDropdown); setShowAdminDropdown(false); setShowPlatformDropdown(false); setShowShopDropdown(false); setShowChatStatusDropdown(false); setShowMsgStatusDropdown(false); }}
            onClose={() => setShowSortDropdown(false)}
          >
            {sortOptions.map((s) => (
              <DropdownCheckItem
                key={s.value}
                checked={sort === s.value}
                onClick={() => { setSort(s.value); setShowSortDropdown(false); }}
              >
                <ArrowDownUp size={12} />
                <span>{s.label}</span>
              </DropdownCheckItem>
            ))}
          </Dropdown>
        </div>
        )}
      </div>

      {/* List */}
      <div ref={listRef} onScroll={handleListScroll} className="flex-1 overflow-y-auto pb-2">
        {filtered.length === 0 ? (
          loading ? (
            <div className="p-6 text-center text-sm text-text-muted">กำลังค้นหา...</div>
          ) : (
            <div className="p-6 text-center text-sm text-text-muted">ไม่พบแชท</div>
          )
        ) : (
          <>
          {visibleItems.map((c) => {
            const active = c.id === selectedId;
            return (
              <div
                key={c.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelect(c.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(c.id);
                  }
                }}
                className={`mobile-chat-row w-full flex items-start gap-3 p-3 border-b border-border text-left transition-colors cursor-pointer ${
                  active ? "bg-pale-sky-soft md:border-l-2 md:border-l-brand" : "hover:bg-surface-2"
                }`}
              >
                <div className="relative shrink-0">
                  <Avatar name={c.customer_name} src={c.customer_avatar} size={40} />
                  <div className="absolute -bottom-0.5 -right-0.5">
                    <PlatformIcon platform={c.platform} size={16} />
                  </div>
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="mobile-chat-customer-name text-sm font-medium text-text truncate flex-1 min-w-0">{c.customer_name}</span>
                    <span className="text-[10px] text-text-subtle shrink-0">{timeLabel(c.last_timestamp)}</span>
                    {onPinChanged && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setPinTarget(c); setPinError(""); }}
                        onKeyDown={(e) => e.stopPropagation()}
                        className={`inline-flex shrink-0 p-1 rounded hover:bg-surface-2 ${c.pin_personal || c.pin_global ? "text-brand" : "text-text-subtle"}`}
                        aria-label={`ตั้งค่าปักหมุด ${c.customer_name}`}
                        title={c.pin_personal ? "ปักหมุดเฉพาะฉัน" : c.pin_global ? "ปักหมุดทุกคน" : "ปักหมุดแชท"}
                      ><Pin size={13} fill={c.pin_personal || c.pin_global ? "currentColor" : "none"} /></button>
                    )}
                    {canEditTags && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setTagTarget(c); setTagError(""); }}
                        onKeyDown={(e) => e.stopPropagation()}
                        className={`inline-flex shrink-0 p-1 rounded hover:bg-surface-2 ${tagIdsOf(c).length ? "text-brand" : "text-text-subtle"}`}
                        aria-label={`ตั้งค่าแท็ก ${c.customer_name}`}
                        title="แท็กแชท"
                      ><Tag size={13} /></button>
                    )}
                    {annotationsMap && onAnnotationsChange && (
                      <AnnotationDot
                        scope={annotationsScope}
                        conversationId={c.id}
                        annotation={annotationsMap.get(c.id)}
                        onChange={onAnnotationsChange}
                        size={10}
                      />
                    )}
                    {onDeleteConversation && (
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(e) => { e.stopPropagation(); onDeleteConversation(c.id); }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.stopPropagation(); e.preventDefault();
                            onDeleteConversation(c.id);
                          }
                        }}
                        className="text-text-subtle hover:text-error transition-colors cursor-pointer inline-flex shrink-0"
                        title="ลบ (soft delete)"
                      >
                        <Trash2 size={11} />
                      </span>
                    )}
                    {onRestoreConversation && (
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(e) => { e.stopPropagation(); onRestoreConversation(c.id); }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.stopPropagation(); e.preventDefault();
                            onRestoreConversation(c.id);
                          }
                        }}
                        className="text-text-subtle hover:text-green-600 transition-colors cursor-pointer inline-flex shrink-0"
                        title="กู้คืน"
                      >
                        <RotateCcw size={11} />
                      </span>
                    )}
                  </div>
                  <div className="mobile-chat-shop text-[11px] text-text-muted truncate">{c.shop_name?.trim() || c.shop_id}</div>
                  <div className="mobile-chat-preview text-xs text-text-muted truncate mt-0.5">{c.last_message}</div>
                  <div className="flex items-center gap-1.5 mt-1">
                    <Badge tone={statusTone[c.status] || "neutral"}>{statusLabel[c.status] || c.status}</Badge>
                    {c.pin_personal && <span className="text-[10px] text-brand">หมุดของฉัน</span>}
                    {c.pin_global && <span className="text-[10px] text-brand">หมุดทุกคน</span>}
                    {c.replay_verdict && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-surface-2 text-text-muted truncate">
                        replay: {c.replay_verdict}
                      </span>
                    )}
                    {c.assigned_to && (
                      <span
                        className="text-[10px] px-1.5 py-0.5 rounded-full bg-brand/10 text-brand truncate max-w-[110px]"
                        title={`assigned: ${c.assigned_to}`}
                      >
                        {c.assigned_to_name || c.assigned_to.slice(0, 8)}
                      </span>
                    )}
                    <ChatTagSummary tags={tags} tagIds={tagIdsOf(c)} className={c.unread > 0 ? "" : "ml-auto"} />
                    {c.unread > 0 && (
                      <span className="ml-auto bg-vibrant-coral text-white text-[10px] font-bold rounded-full px-1.5 py-0.5 min-w-[18px] text-center">
                        {c.unread}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          {renderCount < filtered.length && (
            <div className="p-2 text-center text-[10px] text-text-subtle">
              โหลดเพิ่ม... ({renderCount}/{filtered.length})
            </div>
          )}
          {loadMore && hasMore && renderCount >= filtered.length && (
            <div className="p-2 text-center text-[10px] text-text-subtle">
              {loadingMore ? "กำลังโหลด..." : "เลื่อนลงเพื่อโหลดเพิ่ม..."}
            </div>
          )}
          </>
        )}
      </div>
      {tagTarget && (
        <ModalLayer className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4" onClick={() => { if (!tagBusy && !tagManager?.busy) setTagTarget(null); }}>
          <div role="dialog" aria-modal="true" aria-label="ตั้งค่าแท็กแชท" className="w-full max-w-sm rounded-xl bg-surface p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="font-semibold text-text">แท็กแชท</h3>
              <button type="button" onClick={() => setTagTarget(null)} disabled={tagBusy || !!tagManager?.busy} aria-label="ปิด" className="text-text-muted"><X size={18} /></button>
            </div>
            <p className="text-sm text-text-muted mb-3 truncate">{tagTarget.customer_name} · {tagTarget.shop_name}</p>
            <div className="max-h-60 overflow-y-auto mb-3">
              {tags.length === 0 && <p className="text-xs text-text-subtle">ยังไม่มีแท็ก สร้างแท็กแรกด้านล่าง</p>}
              {tags.map((t) => {
                const on = tagIdsOf(tagTarget).includes(t.tag_id);
                return (
                  <div key={t.tag_id} className="flex items-stretch gap-1.5 mb-1.5">
                    <button type="button" disabled={tagBusy || !!tagManager?.busy} onClick={() => void toggleTag(t.tag_id, !on)}
                      className="flex-1 min-w-0 flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm text-left hover:bg-surface-2">
                      <span className="truncate" style={{ color: t.color }}>{t.name}</span>
                      {on && <Check size={14} className="text-brand shrink-0" />}
                    </button>
                    <button type="button" disabled={tagBusy || !!tagManager?.busy} onClick={() => void deleteTag(t)} aria-label={`ลบแท็ก ${t.name}`} title="ลบแท็ก (ถอดออกจากทุกแชท)"
                      className="shrink-0 px-2 rounded-lg border border-border text-text-subtle hover:text-error hover:bg-surface-2"><Trash2 size={14} /></button>
                  </div>
                );
              })}
            </div>
            {tagIdsOf(tagTarget).length > 0 && (
              <button type="button" disabled={tagBusy || !!tagManager?.busy} onClick={() => void clearTags()} className="w-full mb-3 rounded-lg border border-border px-3 py-2 text-xs text-text-muted hover:bg-surface-2">ถอดทุกแท็กของแชทนี้</button>
            )}
            <ChatTagCreateForm
              name={newTag}
              color={newTagColor}
              busy={tagBusy || !!tagManager?.busy}
              onNameChange={setNewTag}
              onColorChange={setNewTagColor}
              onCreate={createTag}
            />
            {(tagError || tagManager?.error) && <p role="alert" className="mt-3 text-xs text-error">{tagError || tagManager?.error}</p>}
          </div>
        </ModalLayer>
      )}
      {pinTarget && (
        <ModalLayer className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4" onClick={() => { if (!pinBusy) setPinTarget(null); }}>
          <div role="dialog" aria-modal="true" aria-label="ตั้งค่าปักหมุดแชท" className="w-full max-w-sm rounded-xl bg-surface p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="font-semibold text-text">ปักหมุดแชท</h3>
              <button type="button" onClick={() => setPinTarget(null)} disabled={pinBusy} aria-label="ปิด" className="text-text-muted"><X size={18} /></button>
            </div>
            <p className="text-sm text-text-muted mb-3 truncate">{pinTarget.customer_name} · {pinTarget.shop_name}</p>
            <button type="button" disabled={pinBusy} onClick={() => void updatePin("private", !pinTarget.pin_personal)} className="w-full flex justify-between rounded-lg border border-border px-3 py-2 mb-2 text-sm text-left hover:bg-surface-2">
              <span>เห็นเฉพาะฉัน</span><span>{pinTarget.pin_personal ? "ปลดหมุด" : "ปักหมุด"}</span>
            </button>
            <button type="button" disabled={pinBusy} onClick={() => void updatePin("everyone", !pinTarget.pin_global)} className="w-full flex justify-between rounded-lg border border-border px-3 py-2 text-sm text-left hover:bg-surface-2">
              <span>เห็นทุกคน</span><span>{pinTarget.pin_global ? "ปลดหมุด" : "ปักหมุด"}</span>
            </button>
            {pinError && <p role="alert" className="mt-3 text-xs text-error">{pinError}</p>}
          </div>
        </ModalLayer>
      )}
    </div>
  );
}

/* ---------- Dropdown helpers ---------- */

function Dropdown({
  label,
  displayLabel,
  selectedCount,
  open,
  onToggle,
  onClose,
  disabled,
  children,
  minLabelWidth = 60,
}: {
  label: string;
  displayLabel?: string; // แสดงชื่อที่เลือกแทน label (ถ้ามี)
  selectedCount?: number;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  minLabelWidth?: number; // กันขยับเวลา label เปลี่ยน
}) {
  const text = displayLabel ?? label;
  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        aria-expanded={open}
        style={{ minWidth: `${minLabelWidth + 24}px` }}
        className={`console-menu-trigger chat-filter-trigger h-10 px-2.5 text-xs rounded-lg border border-border bg-surface flex items-center gap-1.5 transition-colors ${
          disabled ? "opacity-40 cursor-not-allowed" : "text-text-muted hover:text-text hover:bg-surface-2"
        } ${(selectedCount || displayLabel) ? "border-brand/40 text-text" : ""}`}
      >
        <span className="text-text-subtle shrink-0">{label}:</span>
        <span className="font-medium truncate" style={{ minWidth: `${minLabelWidth}px`, maxWidth: "100px" }}>{text}</span>
        <ChevronDown size={10} className="text-text-muted shrink-0" />
      </button>
      {open && <FilterMenu label={label} onClose={onClose}>{children}</FilterMenu>}
    </div>
  );
}

function FilterMenu({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const [phoneLayout, setPhoneLayout] = useState<boolean | null>(null);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px), (pointer: coarse) and (max-height: 500px)");
    const update = () => setPhoneLayout(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  if (phoneLayout === null) return null;

  if (phoneLayout) {
    return (
      <ModalLayer presentation="sheet" className="fixed inset-0 z-[120] flex items-end justify-center bg-black/40" onClick={onClose} onBack={onClose}>
        <MobileFilterDialogContent label={label} onClose={onClose}>{children}</MobileFilterDialogContent>
      </ModalLayer>
    );
  }

  return (
    <>
      <div className="fixed inset-0 z-20" onClick={onClose} />
      <div role="group" aria-label={`ตัวเลือก${label}`} className="console-menu-panel chat-filter-menu absolute top-full left-0 mt-1 min-w-[160px] z-40 max-h-60 overflow-y-auto">
        {children}
      </div>
    </>
  );
}

function MobileFilterDialogContent({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const dialogRef = useFocusTrap<HTMLDivElement>(true);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`ตัวกรอง${label}`} className="mobile-filter-dialog w-full bg-surface" onClick={(event) => event.stopPropagation()}>
      <div className="mobile-filter-heading flex items-center justify-between border-b border-border px-4 py-3">
        <h2 className="text-base font-semibold text-text">{label}</h2>
        <button type="button" onClick={onClose} className="w-10 h-10 rounded-xl hover:bg-surface-2" aria-label="ปิดตัวกรอง">
          <X size={18} className="mx-auto" />
        </button>
      </div>
      <div className="mobile-filter-options py-1">{children}</div>
    </div>
  );
}

function DropdownCheckItem({
  checked,
  onClick,
  children,
}: {
  checked: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={checked}
      className={`console-menu-option chat-filter-option w-full flex items-center gap-2 px-3 py-1.5 text-xs transition-colors text-left ${checked ? "is-selected" : ""}`}
    >
      <span className={`w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 ${checked ? "bg-brand text-white" : "border border-border"}`}>
        {checked && <Check size={10} />}
      </span>
      {children}
    </button>
  );
}
