// Shared types for the ChatCenter console
import type { ChatTextSize } from "./chatTextSize";

export type Platform = "shopee" | "tiktok" | "lazada";

export interface NotificationPreferences {
  newTicket: boolean;
  handoff: boolean;
  unanswered: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  newTicket: true,
  handoff: true,
  unanswered: true,
};

export const BOTWORKER_REVIEW_REASON_CATEGORIES = [
  "สเปคผิด", "ควรส่งแอดมิน", "การแก้ปัญหาผิด", "ผิดรุ่น", "ตอบไม่ได้",
] as const;
export type BotWorkerReviewReasonCategory = typeof BOTWORKER_REVIEW_REASON_CATEGORIES[number];
export type BotWorkerEditReasonCategory = string;
export type BotWorkerReviewReasonKind = "edit" | "reject";

export type Topic =
  | "product_inquiry"
  | "product_compare"
  | "usage_help"
  | "claim"
  | "warranty"
  | "problem_report"
  | "tax_invoice"
  | "shipping"
  | "general"
  | "handoff";

export type ChatStatus = "open" | "closed" | "bot" | "handoff" | "resolved" | "pending";

// Phase 5 — ประเภทปัญหาตอนปิดแชท
export type ProblemCategory =
  | "shipping" | "product" | "payment" | "return_refund"
  | "warranty" | "account" | "promotion" | "other";

// Phase 5 — ประวัติการปิด/เปิดแชท
// ⚡ Phase 2O — record ปิดเท่านั้น (sequence = จำนวนครั้งที่ปิด)
//   reopen แก้ใน record เดิม (reopened_at) ไม่สร้าง record ใหม่
export interface CloseHistoryRecord {
  record_id: string;
  conversation_id: string;
  closed_by: string;
  closed_at: string; // ISO
  reason: string;
  category: ProblemCategory;
  resolution: string;
  note?: string;
  reopened_by?: string;
  reopened_at?: string; // ISO
  reopen_reason?: string;
  sequence: number; // จำนวนครั้งที่ปิด (1, 2, 3...)
}

export type MessageRole = "user" | "bot" | "admin" | "system";

// ประเภทข้อความตาม raw_payload.data.content.message_type ของ Shopee mirror
export type MessageType =
  | "text"
  | "image"
  | "video"
  | "item"
  | "variation_card"
  | "sticker"
  | "order"
  | "notification"
  | "image_with_text"
  | "faq_liveagent"
  | "rating_card"
  | "bundle_message"
  | "bundle_deal"
  | "unknown";

// ข้อมูล media (รูป/วิดีโอ) ที่ดึงจาก raw_payload
export interface MessageMedia {
  type: "image" | "video";
  url?: string;          // full URL
  thumb_url?: string;    // thumbnail (อาจเป็น hash ต้อง prepend host)
  thumb_width?: number;
  thumb_height?: number;
  duration_seconds?: number; // video only
}

// รายการตาราง/structured content (เช่น variation_card)
export interface MessageTable {
  headers: string[];
  rows: string[][];
}

export interface ChatMessage {
  id: string;
  role: MessageRole;
  text: string;
  timestamp: string; // ISO
  products?: ProductCard[];
  source?: string; // product_store | knowledge_base | general:* | admin
  topic?: Topic;
  tokens?: { prompt: number; output: number; total: number };
  // Phase 5 — ใช้ใน log เพื่อระบุว่า admin คนไหนตอบ
  admin_id?: string;
  admin_name?: string;
  // Rich media — ดึงจาก raw_payload.data.content
  message_type?: MessageType;
  media?: MessageMedia;
  delivery_status?: "internal" | "sent" | "failed" | "unknown";
  provider_message_id?: string;
  order_sn?: string;          // สำหรับ message_type=order
  notification_text?: string; // สำหรับ message_type=notification
  table?: MessageTable;       // สำหรับ structured content (variation_card)
  // ⚡ bundle_message — sub-messages หลายตัว
  bundle?: ChatMessage[];
  // Derived — ไม่ได้มาจาก sellcenter โดยตรง
  replied?: boolean;          // user message: มี admin/bot ตอบแล้วไหม (derive จาก timestamp)
}

export type ChatSendInput =
  | { type: "text"; text: string; request_id: string; quick_reply_id?: string }
  | { type: "image" | "video"; file: File; request_id: string }
  | { type: "sticker"; sticker_id: string; sticker_package_id: string; request_id: string }
  | { type: "item"; item_id: string; request_id: string; text?: string };

export interface ProductCard {
  item_id: string;
  name: string;
  price: number;
  image?: string;
  shop?: string;
  url?: string;
  platform?: Platform;
}

export interface ProductDetails {
  item_id?: string | number;
  itemid?: string | number;
  name?: string;
  item_name?: string;
  product_name?: string;
  title?: string;
  images?: string[] | { image_url_list?: string[]; image_id_list?: string[] };
  main_images?: { thumb_urls?: string[]; url?: string }[];
  image?: string;
  image_url?: string;
  price?: number;
  new_check_price?: number;
  gen_price?: number;
  shopname?: string;
  shop_name?: string;
  short_link?: string;
  url?: string;
  product_link?: string;
  description?: string;
  description_info?: { extended_description?: { field_list?: { type?: string; text?: string }[] } };
  brand?: string | { original_brand_name?: string };
  cat_name?: string;
  item_status?: string;
  status?: string;
  stock?: number;
  total_stock?: number;
  warranty?: unknown;
  condition?: string;
  weight?: number;
  dimension?: unknown;
  field_list?: unknown[];
  attribute_list?: unknown[];
  model?: {
    model_id?: string | number;
    model_name?: string;
    model_sku?: string;
    model_status?: string;
    price_info?: { current_price?: number }[];
    stock_info_v2?: { summary_info?: { total_available_stock?: number } };
  }[];
  tier_variation?: unknown[];
}

export interface Conversation {
  id: string; // conversation_id
  platform: Platform;
  shop_id: string;
  shop_name: string;
  customer_id: string;
  customer_name: string;
  customer_avatar?: string;
  item_ids?: string[]; // locked product context
  status: ChatStatus;
  topic: Topic;
  last_message: string;
  last_timestamp: string; // ISO
  created_at?: string; // ISO
  unread: number;
  pin_global?: boolean;
  pin_personal?: boolean;
  tag_ids?: string[]; // chat_tags.tag_id
  assigned_to?: string; // admin id
  assigned_to_name?: string; // admin display name (lookup)
  replay_verdict?: string; // live-assignment replay result — display only, not current state

  // ⚡ Phase 2B.6 — claim lifecycle (authoritative = status_conversation meta)
  //   active_claim_episode_id: episode ที่เปิดอยู่ → admin สั่ง resolved/cancelled ได้
  //   claim_outcome: terminal command ที่ apply แล้ว (immutable)
  //   bot_claim_info: ข้อมูลเคลมที่บอทเก็บได้ตอน handoff
  active_claim_episode_id?: string | null;
  claim_outcome?: {
    episode_id: string;
    outcome: "resolved" | "cancelled";
    actor_id: string;
    occurred_at: string; // ISO (wire)
  } | null;
  // production shape (Python claim ctx — warranty_flow): ไม่มี order_id/product_name
  bot_claim_info?: {
    customer_name?: string;
    customer_phone?: string;
    customer_order_id?: string;
    purchase_date?: string;
    claim_topic?: string;
  } | null;

  // Ticket metadata — embedded in every conversation (Zaapi-style)
  // A conversation becomes a ticket the moment these are filled in
  ticket_id?: string;
  ticket_status?: "open" | "in_progress" | "resolved" | "closed";
  ticket_priority?: "low" | "medium" | "high" | "urgent";
  ticket_issue_type?: Topic;
  ticket_resolution?: string;
  ticket_summary?: string;
  ticket_handled_by?: string; // admin id
  ticket_created_at?: string; // ISO
  ticket_updated_at?: string; // ISO
}

export interface AdminUser {
  admin_id: string;
  email: string;
  username: string;
  name: string;
  role: string; // builtin: superadmin|admin|dev — เพิ่ม role ใหม่ได้ผ่าน /roles
  channels_access?: string[];
  active?: boolean;
  is_accepting_chats?: boolean; // Phase 7.9 — เปิด/ปิดรับแชท
  bubble_color?: string; // ⚡ สี bubble ของ admin คนนี้ (hex) — ใช้ใน ChatWindow/TicketChatPanel
  theme_preference?: "light" | "dark";
  chat_text_size?: ChatTextSize;
  notification_preferences?: NotificationPreferences;
  clickable_links_enabled?: boolean;
  last_login_at?: string | null;
  created_at?: string;
}

export interface Ticket {
  ticket_id: string;
  conversation_id: string;
  platform: Platform;
  shop_name: string;
  customer_name: string;
  topic: Topic;
  status: "open" | "in_progress" | "resolved" | "closed";
  priority: "low" | "medium" | "high" | "urgent";
  assigned_to?: string;
  created_at: string;
  updated_at: string;
  summary: string;
}

export interface KnowledgeEntry {
  id: string;
  topic: string;
  question: string;
  answer: string;
  shop?: string;
  tags: string[];
  updated_at: string;
  updated_by: string;
}

export interface TriggerRule {
  id: string;
  name?: string;
  shop_ids: string[]; // [] = all shops
  platforms: Platform[]; // [] = all platforms
  keywords: string[];
  topic: Topic;
  action: "bot_answer" | "handoff_admin";
  bot_template?: string;
  enabled: boolean;
  created_at?: string;
  updated_at?: string;
  admin_id?: string; // created by
  updated_by?: string; // edited by
}

export interface DashboardReplyCounts {
  human: number;
  bot: number;
  bot_reviewed: number;
  unknown: number;
}

export interface DashboardChatRow {
  conversation_id: string;
  platform?: string;
  shop_id?: string;
  customer_name?: string;
  messages_received: number;
  latest_inbound_at: string;
  latest_inbound_answered: 0 | 1;
  replies: DashboardReplyCounts;
  admins: { admin_id: string; messages: number; reviewed_messages: number; name?: string }[];
}

export interface DashboardChatReport {
  inbound_chats: number;
  answered_chats: number;
  waiting_chats: number;
  human_answered_chats: number;
  chat_breakdown: { bot_only: number; human_only: number; both: number; unknown: number };
  replies: DashboardReplyCounts;
  admins: { admin_id: string; name?: string; chats: number; messages: number; reviewed_messages: number }[];
  page: number;
  page_size: number;
  rows: DashboardChatRow[];
}

export interface DashboardStats {
  chat_report?: DashboardChatReport;
  response_rate?: number | null;
  first_responses?: { human: number; bot: number; bot_reviewed: number; unknown: number };
  first_response_average_seconds?: { human: number | null; bot: number | null; bot_reviewed: number | null; unknown: number | null };
  has_real_data?: boolean;
  total_conversations: number;      // แชททั้งหมด
  bot_answered?: number;            // แชทที่มีบอทส่งคำตอบสำเร็จ
  with_admin?: number;              // กำลังตอบอยู่ (มี assigned_to, ไม่มี closed_at)
  closed?: number;                  // ปิดแล้ว (มี closed_at)
  // legacy fields (kept for backward compat)
  active_now?: number;
  bot_resolved?: number;
  handoff_count?: number;
  closed_count?: number;
  unread_count?: number;
  messages_received?: number;
  messages_sent?: number;
  avg_response_time: number; // seconds — diff ลูกค้าถาม → ตอบ
  platform_breakdown: { platform: Platform; count: number }[];
  topic_breakdown: { topic: Topic; count: number }[];
  daily_trend: { date: string; count: number }[];
}
