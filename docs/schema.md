# Schema — MongoDB Collections ของระบบ ChatBotProductMS

เอกสารนี้อธิบายทุก MongoDB collection ที่ใช้ในระบบ
อ้างอิงจากโค้ดจริงใน `ChatAdminWeb/src/backend/` และ `chatbot/shopeechat/`

---

## สารบัญ

1. [ภาพรวม Collections](#1-ภาพรวม-collections)
2. [Admin DB Collections (รายละเอียด)](#2-admin-db-collections-รายละเอียด)
3. [Product DB Collections (dbWallet — read-only)](#3-product-db-collections-dbwallet--read-only) (รวม §3.5 Stock DB `itStock.Products`)
4. [Order DB Collections](#4-order-db-collections)
5. [Collections ที่ Python เป็นเจ้าของ (admin DB)](#5-collections-ที่-python-เป็นเจ้าของ-admin-db)
6. [Collection ที่ประกาศแต่ยังไม่ใช้](#6-collection-ที่ประกาศแต่ยังไม่ใช้)
7. [Local files (ไม่ใช่ Mongo)](#7-local-files-ไม่ใช่-mongo)
8. [Access Matrix รวม](#8-access-matrix-รวม)

---

## 1. ภาพรวม Collections

### 1.1 แหล่ง define `COLLECTIONS`

**ไฟล์:**
- `ChatAdminWeb/src/backend/db/mongoClient.ts` — `COLLECTIONS = serverConfig.collections`
- `ChatAdminWeb/src/backend/lib/config.ts` — `serverConfig.collections` (48 keys)

ชื่อในตารางคือค่า default จากโค้ด ส่วนใหญ่ตั้งชื่อจริงผ่าน `ADMIN_MONGO_COLLECTION_*` ได้ โดย `shopee_outbound_operations` เป็นชื่อคงที่
เช่น production ใช้ `conversations_shp` / `messages_shp` / `customers_shp` (sellcenter dump ลงชื่อ `_shp`)

### 1.2 รายการใน `COLLECTIONS` (48 keys — ทั้งหมดอยู่ใน admin DB)

| key | default name | DB | ใช้ทำอะไร |
|-----|-------------|-----|----------|
| `admins` | `admins` | admin | ข้อมูลแอดมิน (SSO) |
| `authTokens` | `auth_tokens` | admin | ⚠️ legacy — ไม่ใช้ |
| `sessions` | `sessions` | admin | session ล็อกอิน |
| `knowledgeBase` | `knowledge_base` | admin | FAQ + product spec |
| `zaapiKb` | `zaapi_kb` | admin | แถวฐานความรู้ Zaapi |
| `zaapiKbFiles` | `zaapi_kb_files` | admin | ทะเบียนไฟล์และ revision ที่เปิดใช้ |
| `zaapiKbImportLog` | `zaapi_kb_import_log` | admin | ประวัติ import ของ Zaapi KB |
| `shopeeOutboundOperations` | `shopee_outbound_operations` | admin | สถานะและการกันส่งซ้ำสำหรับ outbound ของ Shopee |
| `guardrails` | `guardrails` | admin | ⚠️ legacy — ไม่ใช้ |
| `tickets` | `tickets` | admin | ticket (ยังไม่ใช้ใน UI) |
| `adminLogs` | `admin_logs` | admin | audit log |
| `conversations` | `conversations` | admin | ข้อมูลแชทหลัก (โดน dump ทับ) |
| `messages` | `messages` | admin | message log |
| `shops` | `shops` | admin | ร้านค้า |
| `customers` | `customers` | admin | ลูกค้า |
| `triggers` | `triggers` | admin | trigger rules |
| `pushEvents` | `pushevents` | admin | ⚠️ legacy — ไม่ใช้ |
| `requestLogs` | `requestlogs` | admin | ⚠️ legacy — ไม่ใช้ |
| `systemConfigs` | `system_configs` | admin | system config |
| `assignmentConfigs` | `assignment_configs` | admin | assignment mode |
| `assignmentCursors` | `assignment_cursors` | admin | round-robin cursor |
| `shopTeamAssignments` | `shop_team_assignments` | admin | ทีมร้าน |
| `platformTeamAssignments` | `platform_team_assignments` | admin | ทีมแพลตฟอร์ม |
| `shadowReplies` | `shadow_replies` | admin | ร่างคำตอบบอทและสถานะการตรวจ |
| `chatAnnotations` | `chat_annotations` | admin | markup dot + note (Phase 3B-1) |
| `quickReplies` | `quick_replies` | admin | ข้อความตอบเร็ว |
| `closeHistory` | `close_history` | admin | ประวัติปิด/เปิด |
| `chatAcceptSessions` | `chat_accept_sessions` | admin | session รับแชท/พัก |
| `chatProcessing` | `chat_processing` | admin | idempotency bot worker |
| `shopPersonas` | `shop_personas` | admin | persona ต่อร้าน |
| `shopSettings` | `shop_settings` | admin | ตั้งค่าต่อร้าน |
| `testChatRatings` | `test_chat_ratings` | admin | rate test chat |
| `testAssignment` | `test_assignment` | admin | replay results |
| `bufferMessages` | `buffer_messages` | admin | buffer ข้อความ |
| `testChatUploads` | `test_chat_uploads` | admin | อัปโหลด test chat |
| `workflows` | `workflows` | admin | workflow นิยาม |
| `workflowRuns` | `workflow_runs` | admin | workflow run state |
| `statusConversation` | `status_conversation` | admin | admin-owned meta (ไม่โดน dump) |
| `testStatusConversation` | `test_status_conversation` | admin | test version ของ status |
| `testChatSessions` | `test_chat_sessions` | admin | test chat session (Python เขียนหลัก) |
| `botworkerEvents` | `botworker_events` | admin | botworker event log + handoff op idempotency docs |
| `botworkerState` | `botworker_state` | admin | single-active botworker leadership lease (BW-2) |
| `botworkerMessages` | `botworker_messages` | admin | admin parallel-sandbox messages ของ /botworker |
| `conversationProducts` | `conversation_products` | admin | timeline/anchor สินค้าต่อ conversation (Python-owned) |
| `workflowVersions` | `workflow_versions` | admin | immutable workflow versions (Zaapi import) |
| `workflowImportBatches` | `workflow_import_batches` | admin | idempotent import batch identity |
| `workflowRawSnapshots` | `workflow_raw_snapshots` | admin | sanitized provenance snapshots |
| `workflowBindings` | `workflow_bindings` | admin | unresolved binding records |

### 1.3 DB connections (4 DBs)

| DB | env | เขียนโดย | อ่านโดย |
|----|-----|---------|---------|
| admin DB (`chatbot_admin`) | `ADMIN_MONGO_URI` หรือ `ADMIN_MONGO_HOST/USERNAME/PASSWORD/AUTH_SOURCE/TLS` + `ADMIN_MONGO_DB` | Next.js (หลัก) + Python (`conversation_products`, `test_chat_*`, import scripts) + sellcenter dump (conversations/messages/customers) | Next.js ทุก service + Python bot runtime |
| product DB (`dbWallet`) | `MONGO_URI`, `MONGO_DB`, `MONGO_COLLECTION` | ภายนอก (Shopee sync) | Python `product_store`/`units`/`knowledge_base`/`app.py`/`chat_v2`/`chatbotv3` + Next.js `dbWalletClient.ts` (ReadOnlyCollection บล็อกทุก write) |
| order DB (default `dbWallet`) | `ORDER_URI_MONGO`, `ORDER_DB`, `ORDER_COLLECTION` | ภายนอก | Python `order_store.py` + Next.js order history และ Inbox search routes |
| stock DB (`itStock`) | `STOCK_URI`, `STOCK_DB` | ภายนอก | Python `product_store.py` (cert flags — cert search path เท่านั้น) |

### 1.4 Collections ใน admin DB ที่อยู่นอก `COLLECTIONS` (Python-owned)

`COLLECTIONS` ครอบคลุมเฉพาะ collection ที่ Next.js ใช้ — Python bot เขียน/อ่าน
collection เพิ่มอีก 7 ตัวใน admin DB เดียวกัน (รายละเอียด §5):

| collection | env override | เขียนโดย | อ่านโดย |
|------------|--------------|---------|---------|
| `conversation_products` | — (hardcoded) | `conversation_products.py` | bot runtime (`app.py`, `chat_v2`, `warranty_flow`, `order_flow`) |
| `test_chat_logs` | — (hardcoded) | `test_chat_api.py` | `GET /test-chat/logs` (Python) |
| `image_texts` | — (hardcoded) | `scripts/build_image_texts*.py` (cache upsert) | **scripts เท่านั้น** (cache/state — runtime อ่าน `image_texts_<gid>` ผ่าน pointer) |
| `sellable_units_<gid>` | derived จาก pointer | `scripts/import_sellable_units.py` | `units.py` (ผ่าน `EvidenceSnapshot` — base `sellable_units` เลิก publish) |
| `image_texts_<gid>` | derived จาก pointer | `scripts/import_image_texts.py` `materialize_published` | `units.py`, `product_store.py` (ผ่าน snapshot) |
| `sellable_units_meta` | — (hardcoded) | `scripts/publish_generation.py` (CAS) | `generation_pointer.py` (resolver เดียว) |
| `kb_products` | `ADMIN_MONGO_COLLECTION_KB_PRODUCTS` | `docs/adminbase/script/import_adminbase.py` | `knowledge_base.py`, `units.py` |
| `kb_qa` | `ADMIN_MONGO_COLLECTION_KB_QA` | `import_adminbase.py` | `knowledge_base.py`, `build_embeddings.py` |
| `kb_raw` | `ADMIN_MONGO_COLLECTION_KB_RAW` | `import_adminbase.py` | — (audit trail — ยังไม่มี reader) |

---

## 2. Admin DB Collections (รายละเอียด)

### 2.1 `admins`

**Schema:** `AdminDoc` ใน `src/backend/service/authService.ts` บรรทัด 15-36

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `admin_id` | string | PK |
| `email` | string | unique |
| `username` | string | unique |
| `name` | string | ชื่อที่แสดง |
| `role` | `"superadmin" \| "admin" \| "dev"` | สิทธิ์ |
| `password_hash` | string? | (SSO ไม่ใช้) |
| `active` | boolean | เปิด/ปิด |
| `is_accepting_chats` | boolean? | เจตนารับแชท/พักที่ผู้ใช้หรือ Dev ตั้ง; effective state ยังตัดสินจาก iTime, เวลาพัก, OT และวันลา |
| `is_active_agent` | boolean? | ใช้กรองรายชื่อผู้รับงานเมื่อเปิด iTime |
| `lunch_shift` | `"12" \| "13"` (optional) | รอบพักเที่ยง 1 ชั่วโมง เริ่ม 12:00 หรือ 13:00 เวลา Bangkok |
| `manual_chat_until` | Date? | วันหมดอายุของ manual pause; เมื่อเปิด iTime จะตั้งเป็นเที่ยงคืนถัดไปเวลา Bangkok |
| `ot_accepting_date` | string? (`YYYY-MM-DD`) | วันที่ Bangkok ที่อนุญาตให้รับแชทในช่วง OT; ไม่มีค่าวันนี้หมายถึง OT ปิด |
| `channels_access` | string[]? | จำกัดแพลตฟอร์ม |
| `failed_login_count` | number? | lockout |
| `locked_until` | Date \| null? | lockout |
| `last_login_at` | Date \| null? | |
| `last_login_ip` | string? | |
| `created_at` | Date | |
| `created_by` | string? | |
| `is_deleted` | boolean? | soft delete |
| `deleted_at` | Date \| null? | |
| `deleted_by` | string? | |

**Indexes:** `ensureIndexes()` ประกาศ unique sparse index แยกบน `admin_id`, `email` และ `username`

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | authService | `auth/sso/callback`, `auth/me`, `users/list`, `users/[id]`, `profile`, `admin/conversations`, `bot-handoff`, `test-assignment` |
| Write (create) | authService.createAdmin | `auth/sso/callback` (SSO สร้าง admin ใหม่) |
| Update | authService.recordLoginSuccess, toggleAdminActive, updateAdminProfile | `auth/sso/callback`, `profile`, `profile/accepting-chats`, `users/[id]` |
| Delete (soft) | authService.deleteAdmin | `users/[id]` |

**หน้าที่เข้าถึง:** `/users`, `/team`, `/tickets`, `/botworker`, `/shadow-inbox`, `/test-assignment`, `/quick-replies`, `/triggers`, `/knowledge`, `/logs`, `/settings`

---

### 2.2 `sessions`

**Schema:** shape ใน `authService.createSession` บรรทัด 142-158

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `token_hash` | string | PK (hash ของ session token) |
| `admin_id` | string | ref admins |
| `created_at` | Date | |
| `expires_at` | Date | |
| `last_activity_at` | Date | |
| `ip` | string? | |
| `revoked` | boolean | soft revoke |
| `revoked_at` | Date \| null? | |

สถานะออนไลน์คำนวณจาก session ที่ `revoked !== true` และ `expires_at > now`; เปิดหลายอุปกรณ์ยัง online หากมี session ใด session หนึ่งยังใช้ได้. `last_activity_at` ใช้ติดตาม activity และไม่ต่ออายุ `expires_at`; ค่า timeout ปัจจุบันมาจาก `ADMIN_SESSION_TIMEOUT_HOURS` (default 8 ชั่วโมง).

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | authService.getSession | `auth/me`, middleware |
| Write | authService.createSession | `auth/sso/callback` |
| Update | revokeSession, revokeAllSessions, updateSessionActivity | `auth/logout`, middleware, `users/[id]` |
| Delete | ไม่มี hard delete (ใช้ revoke) | |

**หน้าที่เข้าถึง:** ทุกหน้า (ผ่าน middleware session check)

---

### 2.3 `knowledge_base`

**Schema:** `KbGeneralFaqDoc` และ `KbProductSpecDoc` ใน `knowledgeBaseService.ts` บรรทัด 18-59

**Fields (general_faq):**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `_id` | ObjectId? | MongoDB PK |
| `type` | `"general_faq"` | |
| `topic` | string | เช่น "รับประกัน" |
| `question_patterns` | string[]? | |
| `answer` | string | |
| `applies_to_brands` | string[]? | |
| `applies_to_categories` | string[]? | |
| `platform` | string? | `"shopee" \| "tiktok" \| "lazada" \| "all"` (missing = global) |
| `active` | boolean | |
| `created_at` | Date | |
| `updated_at` | Date | |
| `updated_by` | string? | |
| `version` | number? | |
| `is_deleted` | boolean? | soft delete |

**Fields (product_spec):**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `_id` | ObjectId? | |
| `type` | `"product_spec"` | |
| `brand` | string? | |
| `model` | string? | |
| `category` | string? | |
| `category_id` | string? | |
| `highlights` | string? | |
| `description` | string? | |
| `box_contents` | string? | |
| `warranty_period` | string? | |
| `warranty_note` | string? | |
| `notes` | string? | |
| `weight` | string? | |
| `dimensions` | string? | |
| `specs` | object? | |
| `extra_fields` | object? | |
| `platform` | string? | |
| `source_file` | string? | สำหรับ Excel upsert |
| `source_row` | number? | |
| `source_sheet` | string? | |
| `active` | boolean | |
| `created_at` | Date | |
| `updated_at` | Date | |
| `updated_by` | string? | |
| `is_deleted` | boolean? | soft delete |

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | knowledgeBaseService (Next.js), knowledge_base.py (Python) | `/knowledge`, `/shops` (drawer), Python `/chat` |
| Write (create) | createGeneralFaq, upsertProductSpecFromExcelRow | `/kb` POST, `/kb/upload` |
| Update | updateGeneralFaq, updateKbEntry, toggleKbActive | `/kb/[id]`, `/kb/[id]/toggle` |
| Delete (soft) | deleteKbEntry | `/kb/[id]` DELETE |

**หน้าที่เข้าถึง:** `/knowledge`, `/shops` (drawer), Python bot (อ่าน FAQ/spec ตอนตอบ)

**หมายเหตุ:**
- `platform: "all"` หรือ missing = ใช้ได้ทุกแพลตฟอร์ม
- ใช้ `_id` เป็น key หลัก (ไม่ใช่ `kb_id`)
- ⚠️ **สถานะปัจจุบัน:** collection นี้ยังเป็น admin-managed KB (หน้า `/knowledge` CRUD เต็ม)
  แต่สำหรับ Python runtime กลายเป็น **legacy fallback** แล้ว — บอทอ่าน `kb_qa`/`kb_products`
  ก่อน (§5.5/§5.6) และ fallback มา `knowledge_base` เฉพาะตอน `kb_qa` ไม่เจอ
  (`knowledge_base.py` `_kb_coll()` — เหลือ caller เดียวใน `get_general_faq`)

---

### 2.4 `tickets`

**Schema:** `TicketDoc` ใน `ticketService.ts` บรรทัด 12-31

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `ticket_id` | string | PK (format `TK-XXXX`) |
| `conversation_id` | string | ref conversations |
| `channel` | string | platform |
| `shop_id` | string? | |
| `shop_name` | string | |
| `customer_id` | string? | |
| `customer_name` | string | |
| `topic` | string | |
| `status` | string | |
| `priority` | string | |
| `assigned_to` | string? | |
| `summary` | string | |
| `created_at` | Date | |
| `updated_at` | Date | |
| `is_deleted` | boolean? | soft delete |
| `deleted_at` | Date \| null? | |
| `deleted_by` | string? | |

**Access:** ticketService (CRUD) → ใช้ใน `stats/dashboard` (ยังไม่มี UI จัดการตรง)

---

### 2.5 `admin_logs`

**Schema:** `AdminLogDoc` ใน `adminLogService.ts` บรรทัด 129-142

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `admin_id` | string? | ใครทำ (legacy field) |
| `action_type` | string | เช่น `admin.reply`, `bot.handoff_to_admin` |
| `ticket_id` | string? | legacy |
| `meta` | object? | legacy |
| `ip` | string? | |
| `timestamp` | Date | |
| `actor` | string? | ใครทำ (ใหม่ — `admin_id` หรือ `bot-worker`) |
| `target_admin_id` | string? | กรณี action เกี่ยวกับ admin อื่น |
| `conversation_id` | string? | |
| `shop_id` | string? | |
| `metadata` | object? | รายละเอียดเพิ่มเติม |

การแก้เวลาพัก/สถานะรับแชทของแอดมินโดย Dev หรือเจ้าตัวใช้ `action_type: "chat_accept.availability_update"`; `metadata` เก็บ `actor_role`, `old_values`, `new_values`, `source` และ `request_id` เมื่อมี เพื่อแยกผู้กระทำออกจากผู้ถูกแก้.

คำขอ mutation ของหน้าจัดการที่ใช้ `auditMutation` เขียน `admin.request_started` ก่อนเข้า handler และ `admin.request_finished` พร้อม HTTP status หลังทราบผล ใช้ `metadata.request_id` ค้นคำขอทั้งคู่ และ `metadata.admin_request_id` ค้น domain event ที่เกิดจากคำขอนั้น ตำแหน่งของ route และ path IDs ถูกบันทึกโดยไม่เก็บ query/body ของคำขอ เหตุการณ์ `admin.ui_page_view` เป็นข้อมูลที่ browser ส่งมา การเปลี่ยนสถานะจริงต้องดู domain event ประกอบ เหตุการณ์ started ที่ไม่มี finished ใช้ตรวจคำขอที่ค้างหรือผลลัพธ์ที่บันทึกไม่ได้

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Write | ทุก service ที่ audit (logAdminAction, logAdminEvent, logBotEvent, logDataWriterEvent) | ทุก mutation route |
| Read | listAdminLogs, listAdminLogsExtended, getAdminActivitySummary | `/admin/logs`, `/stats/admin-activity`, `/stats/performance`, `/shop-settings` |

**หน้าที่เข้าถึง:** `/logs`, `/analytics/admin-activity`, `/shop-settings` (ดู log ของ shop settings)

---

### 2.6 `conversations`

**Schema:** `ConversationDoc` ใน `conversationService.ts` บรรทัด 34-56

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `conversation_id` | string | PK |
| `shop_id` | string | |
| `shop_name` | string | |
| `platform` | string | shopee/tiktok/lazada |
| `customer_id` | string | |
| `to_name` | string | ชื่อลูกค้า |
| `customer_avatar` | string? | |
| `status` | string | open/closed/handoff/bot/resolved/pending |
| `topic` | string? | |
| `item_ids` | string[]? | |
| `pinned` | boolean | |
| `unread_count` | number | |
| `last_message_text` | string | preview |
| `last_message_timestamp` | Date | |
| `labels` | string[]? | tag บนแชท — อ่านโดย `/labels` (distinct) + workflowEngine (label condition); ไม่มี label master collection |
| `assigned_to` | string? | ⚠️ โดน dump ทับ — ใช้ status_conversation |
| `created_at` | Date | |
| `updated_at` | Date | |
| `closed_at` | Date? | ⚠️ โดน dump ทับ |
| `closed_by` | string? | ⚠️ โดน dump ทับ |
| `close_count` | number? | ⚠️ โดน dump ทับ |
| `bot_claim_info` | object? | ⚠️ **Phase 2B.6 — writer ย้ายไป `status_conversation`** (dump ทับทุก 2 วิ); field นี้อาจคงจาก doc เก่า — ห้ามใช้เป็น authority |
| `bot_handoff_at` | Date? | ⚠️ writer ย้ายไป `status_conversation` (2B.6) — **ไม่ใช่ ownership authority** (authority = `status_conversation` + `HandoffOutcome.state`) |
| `bot_handoff_reason` | string? | ⚠️ writer ย้ายไป `status_conversation` (2B.6) — reason จาก bot-handoff request ล่าสุด |

**⚠️ สำคัญ:** `assigned_to`, `closed_at`, `closed_by`, `close_count` โดน sellcenter dump ทับทุก 2 วินาที
→ ใช้ `status_conversation` เป็น source of truth สำหรับ admin-owned meta

ชื่อจริงใน production: `conversations_shp` (env `ADMIN_MONGO_COLLECTION_CONVERSATIONS`)

**Indexes (declared `mongoClient.ts::ensureIndexes`):** `{platform:1, shop_id:1, pinned:-1, last_message_timestamp:-1}` + variants เดิม; **2D-correction-r3:** `{platform:1, shop_name:1, shop_id:1}` non-unique, `partialFilterExpression:{shop_name:{$gt:""}}` (docs ไม่มี usable `shop_name` ไม่เข้า index) — รองรับ botworker scope mapping `$or` name-branch (per-name eq clause); **declaration = code เท่านั้น — production index ยังไม่ได้สร้าง/verify** (separate operator approval gate ก่อน Botworker ON)

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | conversationService, หลาย route, Python `replay_compare.py`, `docs/test/tools/find_qa_conversations.py` | `/admin/conversations`, `/botworker/conversations`, `/shadow-inbox/conversations`, `/test-assignment` |
| Write (create) | createConversation, findOrCreateConversation | `bot-handoff`, data writer ภายนอก |
| Update (internal) | touchLastMessage, resetUnread | messageService.addMessage |
| Update (close/reopen) | closeConversation, reopenConversation → delegate ไป statusConversationService | `/conversations/[id]/close`, `/conversations/[id]/reopen` |
| Delete | ไม่มี | |

**หน้าที่เข้าถึง:** `/tickets`, `/botworker`, `/shadow-inbox`, `/replay-compare`, `/test-assignment`, `/contacts`, `/dashboard`, `/analytics/*`

---

### 2.7 `messages`

**Schema:** `MessageDoc` ใน `messageService.ts` บรรทัด 29-50

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `message_id` | string | PK |
| `conversation_id` | string | ref |
| `shop_id` | string | |
| `platform` | string | |
| `role` | string | user/bot/admin |
| `direction` | string | in/out |
| `text` | string | |
| `products` | object[]? | สินค้าที่อ้างถึง |
| `source` | string? | admin/bot/zaapi/sellcenter |
| `topic` | string? | |
| `tokens` | object? | |
| `reply_to_message_id` | string? | |
| `created_timestamp` | Date | |
| `data_received_at` | Date? | |
| `raw_payload` | object? | rich media (image, item card, order) |
| `message_type` | string? | outbound/rich-media type when written by Next.js |
| `media` | object? | image/video/sticker media URL metadata |
| `delivery_status` | string? | `internal` / `sent` / `failed` / `unknown` for console sends |
| `provider_message_id` | string? | Shopee-confirmed message id; absent if not confirmed |
| `actor` | string? | |
| `image_desc` | string? | ⚡ vision description cache |

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | messageService (listMessages, listMessagesPaginated, getHistoryForBot) | `/admin/conversations/[id]/messages`, `/botworker/conversations/[id]/messages` |
| Write | messageService.addMessage | `/admin/conversations/[id]/send` (Tickets live/internal reply), data writer (user messages) |
| Update | updateOne image_desc | botWorkerService.storeBotReply (cache vision desc) |
| Delete | ไม่มี (immutable log) | |

**หน้าที่เข้าถึง:** `/tickets`, `/botworker`, `/shadow-inbox`, `/replay-compare`, `/test-assignment`

---

### 2.8 `shops`

**Schema:** `ShopDoc` ใน `shopService.ts` บรรทัด 8-23

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `shop_id` | string | PK |
| `shopname` | string | |
| `platform` | string | |
| `connected` | boolean | |
| `conversation_count` | number | |
| `product_count` | number | |
| `last_sync_at` | Date? | |
| `created_at` | Date | |
| `updated_at` | Date | |
| `enabled_for_chat` | boolean | toggle ใน /config |
| `bot_worker_enabled` | boolean? | 2D — per-shop botworker scope gate; missing = OFF; ใช้ร่วมกับ `platform` เป็น exact pair `(platform, shop_id)` — **แยกจาก** `connected`/`enabled_for_chat`; **2D-correction:** scope pair ที่ emit = `{platform, shop_id=resolved transport id, config_shop_key=shops.shop_id, shopname, cutoff}` — `shops.shop_id` อาจเป็น name-fallback (writer bug เก่า) → resolver map ผ่าน `conversations` evidence (canonical id หรือ `(platform,shopname)→id` 1:1; missing/ambiguous → exclude fail-closed); PATCH = single-command `{bot_worker_enabled, expected_bot_worker_enabled}` (optimistic CAS — persisted≠expected → 409; missing ≡ false; **enable CAS fence `platform∈BOTWORKER_BACKENDS` atomically** — flip ระหว่าง read↔write → miss → 422; disable ไม่ fence; ส่งคู่ `connected` → 422; enable บน platform นอก `BOTWORKER_BACKENDS` → 422; disable ได้เสมอ) |
| `bot_worker_enabled_at` | Date? | 2D — shop enable rising-edge timestamp; CAS write คู่กับ `bot_worker_enabled` (false→true: stamp now · true→true: คงเดิม · true→false: unset); switch true แต่ timestamp ขาด = **fail-closed** |
| `disabled_by_user` | string? | |
| `last_polled_at` | Date? | |
| `status` | string? | |

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | shopService | `/shops`, `/shops/[id]`, `/config`, `/dashboard`, `/workflows`, `/triggers`, `/quick-replies`, `/team` |
| Write (upsert) | shopService.upsertShop + `scripts/sync-shops.ts` (aggregate จาก `conversations_shp`) | data writer / sync / script |
| Update | setShopConnected, setShopBotWorker, touchShopSync, toggleShopChatSync | `/shops/[id]`, `/config/shop/[shopId]` |
| Delete | ไม่มี | |

**หน้าที่เข้าถึง:** `/shops`, `/config`, `/workflows`, `/triggers`, `/quick-replies`, `/team`, `/persona`, `/shop-settings`

---

### 2.9 `customers`

**Schema:** `CustomerDoc` ใน `customerService.ts` บรรทัด 11-21

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `platform` | string | PK (ร่วม) |
| `buyer_id` | string | PK (ร่วม) |
| `customer_id` | string? | |
| `name` | string | |
| `avatar` | string? | |
| `last_active_at` | Date | |
| `created_at` | Date | |
| `conversations` | number? | |
| `shops` | string[]? | |

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | customerService.listCustomers, getCustomer | `/contacts` |
| Write (upsert) | customerService.upsertCustomer | data writer / sync |
| Delete | ไม่มี | |

**หน้าที่เข้าถึง:** `/contacts`

---

### 2.10 `triggers`

**Schema:** `TriggerDoc` ใน `triggerService.ts` บรรทัด 12-31

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `trigger_id` | string | PK |
| `name` | string | |
| `keywords` | string[] | substring match |
| `shop_ids` | string[] | ว่าง = ทุกร้าน |
| `platforms` | string[] | ว่าง = ทุกแพลตฟอร์ม |
| `topic` | string? | |
| `action` | `"bot_answer" \| "handoff_admin"` | |
| `bot_template` | string? | template สำหรับ bot_answer |
| `enabled` | boolean | |
| `created_by` | string | |
| `created_at` | Date | |
| `updated_at` | Date | |
| `updated_by` | string? | |
| `is_deleted` | boolean? | soft delete |
| `deleted_at` | Date \| null? | |
| `deleted_by` | string? | |

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | triggerService.listTriggers, getTrigger, matchTrigger | `/triggers`, `/triggers/match`, bot worker, test-assignment |
| Write (create) | createTrigger | `/triggers` POST |
| Update | updateTrigger, toggleTrigger | `/triggers/[id]`, `/triggers/[id]/toggle` |
| Delete (soft) | deleteTrigger | `/triggers/[id]` DELETE |

**หน้าที่เข้าถึง:** `/triggers`, `/shops` (drawer), bot worker (match), `/test-chat` (match)

---

### 2.11 `shadow_replies`

**Schema:** `ShadowReplyDoc` ใน `shadowReplyService.ts` บรรทัด 21-71

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `shadow_reply_id` | string | PK |
| `conversation_id` | string | ref |
| `shop_id` | string | |
| `platform` | string | |
| `inbound_message_id` | string | ⚠️ unique index (workflow ต่อท้าย `__wf<N>`) |
| `inbound_text` | string | |
| `bot_reply_text` | string | |
| `bot_source` | string? | |
| `bot_model` | string? | |
| `bot_elapsed_ms` | number? | |
| `bot_tokens` | object? | |
| `bot_cost_usd` | number? | |
| `bot_cost_thb` | number? | |
| `bot_products` | object[]? | |
| `zaapi_reply_text` | string? | คำตอบ Zaapi (เปรียบเทียบ) |
| `zaapi_reply_message_id` | string? | |
| `rating` | string? | unrated/good/bad |
| `rated_by` | string? | |
| `rated_at` | Date? | |
| `notes` | string? | |
| `star_rating` | number? | 1-5 |
| `star_rated_by` | string? | |
| `star_rated_at` | Date? | |
| `comment` | string? | |
| `comment_by` | string? | |
| `comment_at` | Date? | |
| `deleted_at` | Date? | soft delete |
| `deleted_by` | string? | |
| `delete_reason` | string? | |
| `origin` | string? | worker/workflow/manual |
| `mode` | string? | standalone/replay |
| `trigger_id` | string? | |
| `bot_routing_decision` | object? | |
| `bot_handoff_to_admin` | boolean? | |
| `bot_handoff_reason` | string? | |
| `bot_handoff_required` | boolean? | engine handoff flag; reviewer must decide before sandbox assignment |
| `bot_handoff_category` | string? | normalized reason code when supplied by engine |
| `bot_handoff_explanation` | string? | explanation shown to an admin with BotWorker page access |
| `upstream_conversation_id` / `upstream_message_id` | string? | engine turn identity; mismatch with worker input fails closed |
| `inbound_message_ids` | string[]? | inbound messages grouped into this worker turn |
| `review_bubbles` | object[]? | frozen answer parts; Shopee Markdown tables are separate ordered `delivery_kind: table_image` bubbles between text bubbles. Retains original/edited/approved text, reviewer identity/time, rejection category + explanation, edit history, and per-bubble delivery status. `delivery.outbound_text` stores the exact Shopee text request; image bubbles use `delivery.image_hash` (SHA-256 of approved PNG), `delivery.attempt`, and `delivery.request_id` to bind each outbound attempt. |
| `handoff_review` | object? | pending/approving/approved/rejected; reviewer, selected sandbox assignee, engine reason, rejection category + explanation, operation key, and errors |
| `bot_image_desc` | string? | |
| `generation_batch_id` | string? | ⚡ Phase 3B-6 — id กลุ่มรอบ generate (unique ต่อรอบ กดซ้ำแชทเดิมแยกกัน) |
| `created_at` | Date | |
| `updated_at` | Date | |

**Indexes:** `ensureIndexes()` ประกาศ `{shop_id: 1, created_at: -1}`, `{conversation_id: 1, created_at: -1}` และ `{created_at: -1}` สำหรับรายการและประวัติการตรวจ

**BotWorker reviewer reason fields:** หมวดที่ใช้ร่วมกันคือ `สเปคผิด`, `ควรส่งแอดมิน`, `การแก้ปัญหาผิด`, `ผิดรุ่น`, `ตอบไม่ได้`. รายการ `review_bubbles[].edit_history[]` เก็บ `reason_category` และ `reason_text` ควบคู่ before/after, ผู้แก้ และเวลา; การปฏิเสธบับเบิลเก็บ `rejection_category` + `rejection_reason`; การปฏิเสธ handoff เก็บ `handoff_review.rejection_category` + `handoff_review.rejection_reason`. ฟิลด์เหตุผลเป็น optional สำหรับเอกสารเก่าที่สร้างก่อนเพิ่มการเก็บเหตุผล.

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | shadowReplyService.list, get, stats | `/shadow-inbox`, `/shadow-inbox/conversations`, `/botworker/replies`, `/replay-compare` |
| Write | generateShadowReply, generateConversationShadowReplies, storeBotReply (bot worker) | `/shadow-inbox` POST, bot worker, test-assignment |
| Update | rateShadowReply, restoreShadowReply, reviewService.applyReviewAction, reviewService.applyHandoffReviewAction | `/shadow-inbox/[id]` PATCH, `/botworker/conversations/[id]/review`, `/botworker/conversations/[id]/handoff-review` |
| Delete (soft) | deleteShadowReply, clearAllShadowReplies | `/shadow-inbox/[id]` DELETE, `/shadow-inbox?clear_all=1` |

**หน้าที่เข้าถึง:** `/shadow-inbox`, `/botworker`, `/replay-compare`

**หมายเหตุ:** BotWorker เก็บร่างและผลตรวจใน collection นี้ก่อนเสมอ; Shopee ส่งได้เฉพาะการอนุมัติจากผู้ตรวจ เมื่อ `shopee_console_send_enabled=true`; เมื่อ switch ปิดไม่เรียก sender และบันทึก `not_sent_switch_off`. Handoff approval เปลี่ยนเฉพาะ BotWorker sandbox assignment.

---

#### 2.11.1 `handoff_playbooks`

handoff bot (แยกจาก v4): เมื่อ v4 ติด `handoff_required=true` + `handoff_reason` → `dispatchChatEngine` (v4 branch, จุดเดียวของทุกหน้า: BotWorker, Test Chat, Test Assignment, Shadow Inbox, Live, Replay, Workflow) เรียก `applyHandoffReply` อ่าน playbook ที่ `enabled` ของ reason นั้น แล้วแทน `answer`/`answer_segments`/`source` (`handoff_bot_llm` | `handoff_bot_fallback`)/`request_id` (คำตอบเดิมของ v4 เก็บที่ `v4_answer`) — playbook/LLM/DB ล้ม → คำตอบ v4 (fail-open); reason ไม่มี/ปิด playbook → คำตอบ v4 เดิม. ข้อความเข้าคิวตรวจ `shadow_replies` (BotWorker) หรือจำลองในหน้า test เท่านั้น ไม่ส่งลูกค้าตรง. ขอครั้งเดียว: แชทที่มี draft handoff `handoff_review.status` = `pending`/`approving` ข้อความขาเข้าถัดไปถูกข้าม (`skip_assigned`). แก้ได้ที่หน้า KB › Case Playbook (`/api/handoff-playbooks`, audit `kb.create`/`kb.update`, `metadata.corpus="handoff_playbook"`). seed: `ChatAdminWeb/scripts/seed-handoff-playbooks.ts [--overwrite] [reason ...]` (ค่าเริ่มต้นเพิ่มเฉพาะที่ยังไม่มี).

| Field | Type | หมายเหตุ |
|---|---|---|
| `_id` | string | = `handoff_reason` |
| `enabled` | bool | false = ใช้คำตอบ v4 เดิม |
| `label` | string | ชื่อเคส ส่งให้ LLM |
| `fields` | string[] | ข้อมูลที่ต้องขอ (ว่าง = ข้อความคงที่ ไม่เรียก LLM) |
| `closing` | string | ใจความปิดท้ายที่ LLM ต้องบอก |
| `fallback_text` | string | ข้อความคงที่ (ใช้เมื่อ LLM ล้ม/ไม่มี fields); `\|\|\|` = แยกบับเบิล |
| `order_field?` | string | หัวข้อใน `fields` ที่เป็นเลขออเดอร์ — v4 แนบ `order_reference` แล้วไม่ขอซ้ำ (ตัดออกจากรายการ; fallback = template ของหัวข้อที่เหลือ) |
| `ack_text?` | string | ใช้เมื่อ `order_reference` ครอบทุกหัวข้อที่ต้องขอ (เช่น `severe_product_damage`) |
| `style_hint?` | string | แนวน้ำเสียง/รูปแบบ ส่งให้ LLM (≤500 ตัวอักษร; ไม่เหนือข้อห้ามใน system prompt) |
| `updated_at` | Date | |
| `updated_by?` | string | admin_id ที่แก้ผ่านหน้า KB |

### 2.12 `chat_annotations`

**Schema:** `ChatAnnotationDoc` ใน `chatAnnotationService.ts`

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `annotation_id` | string | PK (`ann_<ts36>_<rand>`) |
| `scope` | string | `test_assignment` / `shadow_bot` |
| `conversation_id` | string | ref |
| `color` | string | `red`/`yellow`/`green`/`blue`/`purple`/`orange`/`pink`/`gray` |
| `note` | string | โน้ตเคสที่เจอ |
| `created_by` | string | admin_id |
| `created_at` | Date | |
| `updated_at` | Date | |
| `deleted_at` | Date? | soft delete |
| `deleted_by` | string? | |
| `generation_batch_id` | string? | ⚡ Phase 3B-6 — ผูกกับรอบ generate (scope=`shadow_bot` เท่านั้น) ต่างรอบต่าง mark |

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | chatAnnotationService.listAnnotations | `/chat-annotations` GET |
| Write | chatAnnotationService.upsertAnnotation | `/chat-annotations` POST |
| Delete (soft) | chatAnnotationService.deleteAnnotation | `/chat-annotations/[id]` DELETE |

**หน้าที่เข้าถึง:** `/shadow-inbox` (history tab), `/test-assignment`

**หมายเหตุ:**
- `scope="test_assignment"` — 1 annotation ต่อรอบ replay (มี `generation_batch_id` = `replay_batch_id`) — กด Replay ซ้ำแชทเดิม = คนละ annotation
- `scope="shadow_bot"` — 1 annotation ต่อรอบ generate (มี `generation_batch_id`) — กด Generate ซ้ำแชทเดิม = คนละ annotation

---

### 2.13 `quick_replies`

**Schema:** `QuickReplyDoc` ใน `quickReplyService.ts` บรรทัด 12-29

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `quick_reply_id` | string | PK |
| `admin_id` | string? | เจ้าของ (null = สาธารณะ) |
| `platforms` | string[] | ว่าง = ทุกแพลตฟอร์ม |
| `shop_ids` | string[] | ว่าง = ทุกร้าน |
| `category` | string | |
| `title` | string | |
| `body` | string | |
| `enabled` | boolean | |
| `sort_order` | number | auto-increment |
| `created_by` | string | |
| `created_at` | Date | |
| `updated_at` | Date | |
| `is_deleted` | boolean? | soft delete |
| `deleted_at` | Date \| null? | |
| `deleted_by` | string? | |

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | listQuickReplies, listCategories | `/quick-replies`, `/test-chat` (TestChatClient) |
| Write | createQuickReply | `/quick-replies` POST |
| Update | updateQuickReply | `/quick-replies/[id]` |
| Delete (soft) | deleteQuickReply | `/quick-replies/[id]` DELETE |

**หน้าที่เข้าถึง:** `/quick-replies`, `/test-chat`

---

### 2.14 `close_history`

**Schema:** `CloseHistoryDoc` ใน `closeHistoryService.ts` บรรทัด 12-30

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `record_id` | string | PK |
| `conversation_id` | string | ref |
| `shop_id` | string | |
| `customer_id` | string | |
| `closed_by` | string | admin_id |
| `closed_at` | Date | |
| `reason` | string | |
| `category` | string | shipping/product/payment/return_refund/warranty/account/promotion/other |
| `resolution` | string | |
| `note` | string? | |
| `reopened_by` | string? | |
| `reopened_at` | Date? | |
| `reopen_reason` | string? | |
| `sequence` | number | ครั้งที่ปิด (1, 2, 3, ...) |

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | listCloseHistory, listCustomerCloseHistory | `/conversations/[id]/close-history` |
| Write | recordClose | statusConversationService.closeConversation |
| Update | recordReopen | statusConversationService.reopenConversation (manual/admin — ไม่ส่ง messageId), statusConversationService.applyInboundOwnershipTransition (inbound — ส่ง `messageId` เพื่อ deterministic audit identity ผ่าน `logAdminEvent(eventId)`; CAS loser/retry ของ event เดิม settle idempotently), handoffService.emitHandoffSideEffects (handoff reopen — `messageId = handoff_event_id`; เรียกหลัง commit และบน converge ใดๆ) |
| Delete | ไม่มี | |

**หน้าที่เข้าถึง:** `/tickets`, `/botworker` (close history panel)

**หมายเหตุ:** `sequence` นับเฉพาะครั้งปิด — reopen ไม่ increment

---

### 2.15 `chat_accept_sessions`

**Schema:** `ChatAcceptSessionDoc` ใน `chatAcceptService.ts` บรรทัด 17-25

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `session_id` | string | PK |
| `admin_id` | string | ref admins |
| `state` | string | accepting/paused |
| `started_at` | Date | |
| `ended_at` | Date? | |
| `duration_ms` | number? | |
| `reason` | string? | effective reason: `working`, `lunch`, `leave`, `manual_pause`, `ot_gap`, `ot_closed`, `off_shift`, `unknown` |
| `source` | `manual \| dev \| schedule`? | ผู้เริ่ม transition: เจ้าตัว, Dev/Superadmin หรือ schedule reconciler |
| `actor_id` | string? | ผู้กระทำเมื่อ source เป็น `manual` หรือ `dev` |

เอกสารหนึ่งแถวคือช่วง effective state (`accepting`/`paused`) ตั้งแต่ `started_at` ถึง `ended_at`; แถวที่ยังเปิดไม่มี `ended_at` และนับต่อถึง `as_of` ตอนรายงาน. การรวมรายวัน/เดือน/ปี/ช่วงวันที่ตัดช่วงตามขอบเขตเวลา Bangkok; ประวัติก่อนเริ่มบันทึก session จะไม่ถูกสร้างย้อนหลัง.

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | getCurrentState, getCurrentStates, getPeriodStatsBatch | `/profile/accepting-chats`, `/team/chat-status`, `/stats/performance` |
| Write | transitionEffectiveSession | self/Dev availability routes และ server schedule reconciler |
| Update | closeOpenSession (internal) | ปิดช่วงก่อนหน้าเมื่อ effective state เปลี่ยน |
| Delete | ไม่มี | |

**หน้าที่เข้าถึง:** `/team`, `/tickets` (toggle รับแชท), `/analytics/performance`

---

### 2.16 `chat_processing`

**Schema:** `ChatProcessingDoc` ใน `botWorkerService.ts` บรรทัด 37-50

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `message_id` | string | PK (idempotency) |
| `conversation_id` | string | ref |
| `shop_id` | string | |
| `platform` | string | |
| `status` | string | processing/claimed (in-flight) · terminal: trigger_matched/bot_answered/handed_off/bot_failed/no_action/workflow_actioned/workflow_resumed/bot_cancelled · **`bot_failed`** ใช้เป็น dormant state ของ technical failure ด้วย — แถว buffer `failed` ที่ claim `bot_failed` ต่ำกว่า attempt cap ถูก carry-forward ได้ (revive ผ่าน fenced CAS + attempt+1 ตอน distinct inbound ใหม่); `bot_failed` ที่ attempt เกิน cap = terminal |
| `trigger_id` | string? | |
| `trigger_action` | string? | bot_answer/handoff_admin |
| `shadow_reply_id` | string? | ref shadow_replies |
| `assigned_to` | string? | admin_id ที่ถูกจ่ายงาน |
| `assignment_mode` | string? | |
| `error` | string? | |
| `processed_at` | Date | |
| `owner_id` | string? | claim ownership — worker instance ที่ถือ claim (deterministic `_id` = `botworker:claim:<message_id>`; legacy docs ใช้ ObjectId) |
| `fencing_token` | number? | +1 ทุก reclaim — stale owner เขียนไม่ติด |
| `lease_expires_at` | Date? | หมดอายุ → worker อื่น reclaim ได้ |
| `attempt` | number? | +1 ทุก reclaim — เกิน maxClaimAttempts → `bot_failed` |
| `batch_id` | string? | canonical sha256 batch identity |
| `outcome_type` | string? | terminal outcome ที่บันทึกก่อน finalize |
| `reply_ids` | string[]? | shadow reply ids ของ batch นี้ |
| `side_effects` | object[]? | `{type, ref?, workflow_id?, at}` |
| `claimed_at` | Date? | |
| `updated_at` | Date? | |

**หมายเหตุ:** claim/fencing fields ทั้งหมดเป็น optional บน collection เดิม — ไม่มี migration, legacy docs (ObjectId `_id`, status terminal) ยังอ่านได้เหมือนเดิม

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | isProcessed (internal) | bot worker |
| Write | markProcessed, claim CAS (internal) | bot worker |
| Delete | ไม่มี | |

**หน้าที่เข้าถึง:** ไม่มี UI ตรง — ใช้ภายใน bot worker

---

### 2.17 `shop_personas`

**Schema:** `ShopPersonaDoc` ใน `personaService.ts` บรรทัด 18-32

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `persona_id` | string | PK |
| `shopname` | string | PK (ร่วมกับ platform) |
| `platform` | string | shopee/tiktok/lazada |
| `bot_name` | string | ชื่อตัวแทนบอท |
| `enabled` | boolean | |
| `notes` | string? | หมายเหตุจากแอดมิน |
| `persona_text` | string? | สำนวน V4 สูงสุด 2,000 ตัวอักษร ถ้าไม่มีใช้ notes |
| `friendliness` | integer? | 0–100 ค่าเริ่มต้น 50 |
| `detail_level` | integer? | 0–100 ค่าเริ่มต้น 50 |
| `length` | string? | short / medium / long ค่าเริ่มต้น medium |
| `voice` | string? | male / female ค่าเริ่มต้น male |
| `created_at` | Date | |
| `updated_at` | Date | |
| `updated_by` | string? | |
| `is_deleted` | boolean? | soft delete |
| `deleted_at` | Date \| null? | |
| `deleted_by` | string? | |

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | personaService (Next.js), persona.py (Python) | `/persona`, `/shops` (drawer), Python `/chat` |
| Write (upsert) | upsertPersona | `/persona` POST |
| Update | upsertPersona | `/persona/[id]` PATCH |
| Delete (soft) | deletePersona | `/persona/[id]` DELETE |

**หน้าที่เข้าถึง:** `/persona`, `/shops` (drawer), Python bot (อ่านตอนตอบ)

---

### 2.18 `shop_settings`

**Schema:** `ShopSettingsDoc` ใน `shopSettingsService.ts` บรรทัด 17-35

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `settings_id` | string | PK |
| `shopname` | string | PK (ร่วมกับ platform) |
| `platform` | string | |
| `faq_liveagent_enabled` | boolean | เปิด FAQ liveagent ไหม |
| `faq_liveagent_action` | `"handoff" \| "bot_reply"` | action เมื่อ FAQ liveagent trigger |
| `notes` | string? | |
| `created_at` | Date | |
| `updated_at` | Date | |
| `updated_by` | string? | |
| `is_deleted` | boolean? | soft delete |
| `deleted_at` | Date \| null? | |
| `deleted_by` | string? | |

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | shopSettingsService (Next.js) | `/shop-settings` |
| Write (upsert) | upsertShopSettings, upsertShopSettingsBatch | `/shop-settings` POST |
| Delete (soft) | deleteShopSettings | `/shop-settings/[id]` DELETE |

**หน้าที่เข้าถึง:** `/shop-settings` — post-handoff lock เป็น unconditional (ไม่มี exception setting; field `post_handoff_exceptions` ใน doc เก่าถูก runtime ignore)

---

### 2.19 `system_configs`

**Multi-doc config store** — 1 doc ต่อ `config_key` (unique sparse index จาก `ensureIndexes()`). ตอนนี้มี 3 docs:

| `config_key` | schema | เขียนโดย | อ่านโดย |
|--------------|--------|---------|---------|
| `main_config` | `SystemConfigDoc` (systemConfigService.ts บรรทัด 25-118) | systemConfigService (`/config`, `/admin-config`, `/botworker/review-reasons`) | systemConfigService, bot worker, buffer service, BotWorker review reason selectors |
| `llm_config` | `LlmConfigDoc` (llmConfigService.ts — key pool AES-GCM + per-role models/providers) | llmConfigService (`/llm`) | **Python `llm.py` `get_llm_config()`** (TTL 10s, env `GEMINI_API_KEY*` fallback), `web_search.py` (`openrouter_keys`) |
| `role_permissions` | `RolePermissionsDoc` (rolePermissionService.ts — seed จาก DEFAULT_PERMISSIONS, cache 30s) | rolePermissionService (`/roles`) | rolePermissionService |

**Fields ของ doc `main_config`:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `shopee_live_read` | boolean | ⚠️ อันตราย — hard-coded false |
| `shopee_live_send` | boolean | ⚠️ อันตราย |
| `shopee_console_send_enabled` | boolean | default false; separate switch for Shopee sends from Tickets/BotWorker only |
| `shopee_live_mark_read` | boolean | ⚠️ อันตราย |
| `shopee_live_pin` | boolean | ⚠️ อันตราย |
| `shopee_poll` | boolean | ⚠️ อันตราย |
| `tiktok_live_*` | boolean | เหมือน shopee |
| `lazada_live_*` | boolean | เหมือน shopee |
| `mock_mode_enabled` | boolean | |
| `shadow_bot_enabled` | boolean | |
| `polling_interval_ms` | number | |
| `bot_worker_enabled` | boolean | global kill switch (fail-closed) |
| `bot_worker_platforms` | `{shopee,tiktok,lazada}: boolean` | 2D — platform-scope gate; missing/partial → ค่าที่ขาด = OFF; key นอก 3 platform → reject; `true` เฉพาะ platform ที่มี backend (`BOTWORKER_BACKENDS` = shopee) |
| `bot_worker_platform_enabled_at` | `{platform: Date}` | 2D — per-platform enable rising-edge timestamp map; derive atomically ใน write เดียวกับ `bot_worker_platforms` (false→true: stamp now · true→true: คงเดิม · true→false: clear); flag true แต่ timestamp ขาด = **fail-closed** |
| `bot_worker_interval_ms` | number | |
| `bot_buffer_enabled` | boolean | |
| `bot_buffer_window_ms` | number | 1000-30000 |
| `bot_buffer_max_messages` | number | 1-20 |
| `bot_buffer_window_media_ms` | number | |
| `bot_buffer_max_media_messages` | number | |
| `bot_concurrency_limit` | number | 1-500 |
| `web_search_enabled` | boolean | global web-search toggle (fail-closed) — `true` เท่านั้นที่อนุญาต `web_search.search_and_extract`/`reanswer` และ provider `:online`/web-plugin บนทุก engine (legacy, v2, typed boundary, chatbotv3 `call_or`); missing/invalid/DB error → OFF |
| `workflow_enabled` | boolean | |
| `workflow_priority` | string | workflow_first/trigger_first/both |
| `workflow_run_timeout_ms` | number | 60000-86400000 |
| `assignment_prefer_previous_admin` | boolean | |
| `itime_schedule_enabled` | boolean? | Admin Config คุมตอน runtime ค่า `ITIME_SCHEDULE_ENABLED` ใช้เมื่อ field ยังไม่มี ผู้อ่านหลักคือ assignment, handoff และ profile |
| `business_hours_start` | string (`HH:mm`) | เวลาเริ่มเวลาทำการ Bangkok; ค่าเริ่มต้น `09:00`; ใช้กับข้อความนอกเวลาทำการ |
| `business_hours_end` | string (`HH:mm`) | เวลาสิ้นสุดเวลาทำการ Bangkok; ค่าเริ่มต้น `18:00` |
| `ot_gap_minutes` | integer ≥ 0 | นาทีพักคั่นก่อน OT; ค่าเริ่มต้น 30; iTime OT ยังปิดจนกว่าจะ opt in ในวันนั้น |
| `chat_engine` | `legacy \| v2 \| v3 \| v4` | Engine ที่ Admin ใช้ dispatch ค่า `CHAT_ENGINE` ใช้เป็นค่าเริ่มต้นเมื่อ DB ยังไม่มี |
| `botworker_edit_reason_categories` | `string[]` | Optional custom answer-edit headings shared by BotWorker admins |
| `botworker_rejection_reason_categories` | `string[]` | Optional custom rejection headings shared by BotWorker admins for both answer and handoff rejection. The review reasons API selects this list with `?kind=reject`; the default kind is `edit` |
| `shopee_bot_url` | string | |
| `tiktok_bot_url` | string | |
| `lazada_bot_url` | string | |
| `updated_by` | string? | |
| `updated_at` | Date | |

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | getSystemConfig (cache 5s), getBotWorkerReviewReasonCategories, getAdminConfig, rolePermissionService, Python `llm.py`/`web_search.py` | `/config`, `/admin-config`, `/roles`, `/llm`, `/botworker/review-reasons`, bot worker, buffer service, Python `/chat` |
| Write | updateSystemConfig (internal), addBotWorkerReviewReasonCategory, updateAdminConfig, updateRolePermissions, llmConfigService | `/admin-config` PUT, `/config` PUT, `/roles` PUT, `/llm` PUT, `/botworker/review-reasons` POST |

**หน้าที่เข้าถึง:** `/config` (superadmin), `/admin-config` (editor), `/roles`, `/llm`, Python bot (อ่าน `llm_config`)

---

### 2.20 `assignment_configs`

**Schema:** `AssignmentConfigDoc` ใน `assignmentService.ts` บรรทัด 14-19

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `config_key` | string | PK (default "default") |
| `mode` | `"equal_global" \| "equal_per_shop" \| "equal_per_platform"` | |
| `updated_by` | string? | |
| `updated_at` | Date | |

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | getActiveAssignmentConfig | `/assignment/config`, `/test-assignment`, bot worker |
| Write/Update | setAssignmentMode | `/assignment/config` PUT |

**หน้าที่เข้าถึง:** `/team`, bot worker (autoAssign)

---

### 2.21 `assignment_cursors`

**Schema:** `AssignmentCursorDoc` ใน `assignmentService.ts` บรรทัด 21-25

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `pool_key` | string | PK (เช่น `global:ticket`, `shop:123:shadowbot`) |
| `last_assigned_admin_id` | string | admin ล่าสุดที่ถูกจ่าย |
| `updated_at` | Date | |

**Access:** internal ใน `assignmentService.selectNextAgent`/`reserveNextAgent` — **reservation-order: ตำแหน่งคิวถูก claim แบบ atomic CAS บน doc นี้ ณ เวลาเลือก (unique `pool_key`) — ไม่มี writer อื่น**; commit ของ caller ล้มเหลว → position forfeit (bounded skip)

---

### 2.22 `shop_team_assignments`

**Schema:** `ShopTeamAssignmentDoc` ใน `assignmentService.ts` บรรทัด 27-33

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `shop_id` | string | PK (ร่วม) |
| `admin_id` | string | PK (ร่วม) |
| `is_active` | boolean | |
| `role_on_shop` | string? | |
| `added_at` | Date | |

**Access:**
| Read | assignmentService | `/assignment/shop-team`, `/team` |
| Write | addAgentToShop | `/assignment/shop-team` POST |
| Update/Delete | removeAgentFromShop | `/assignment/shop-team` DELETE |

---

### 2.23 `platform_team_assignments`

**Schema:** `PlatformTeamAssignmentDoc` ใน `assignmentService.ts` บรรทัด 35-40

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `platform` | string | PK (ร่วม) |
| `admin_id` | string | PK (ร่วม) |
| `is_active` | boolean | |
| `added_at` | Date | |

**Access:**
| Read | assignmentService | `/assignment/platform-team`, `/team` |
| Write | addAgentToPlatform | `/assignment/platform-team` POST |
| Update/Delete | removeAgentFromPlatform | `/assignment/platform-team` DELETE |

---

### 2.24 `status_conversation`

**Schema:** `StatusConversationDoc` ใน `statusConversationService.ts` บรรทัด 19-36

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `conversation_id` | string | PK |
| `assigned_to` | string? \| null | admin_id; `null` = unassigned (clear owner โดย `updateStatus`/`reassign null`/auto-reopen/queued commit ใน `commitHandoffState`) |
| `assigned_at` | Date? \| null | set เมื่อ assign; `null` เมื่อ owner ถูกล้าง (ไม่ลบ audit `close_history`/`admin_logs`) |
| `assignment_mode_used` | string? | |
| `status` | string? | open/closed/handoff/bot/resolved/pending |
| `closed_at` | Date? | |
| `closed_by` | string? | |
| `close_count` | number? | |
| `pinned` | boolean? | หมุดที่ทุกแอดมินเห็นใน Tickets และ BotWorker; เขียนใน status owner ไม่แตะ imported conversation |
| `pinned_by_admin_ids` | string[]? | หมุดเฉพาะแอดมินแต่ละคน; อยู่ใน `status_conversation` และไม่เปลี่ยน ownership ของแชท |
| `topic` | string? | |
| `item_ids` | string[]? | |
| `pending_assignment` | boolean? | backlog handoff flag (หา admin ไม่ได้ → รอ distributor) — **queued outcome ของ handoff = `status:handoff` + `assigned_to:null` + flag นี้** |
| `assignment_reason` | string? \| null | เหตุผลของ handoff outcome ล่าสุด (`no_available_admin` ตอน queued; handoff reason ตอน assigned; `null` เมื่อไม่มี) |
| `inbound_reopen_event_id` | string? | message_id ของ inbound event ที่ชนะ fenced CAS (closed/resolved→bot) — CAS loser/retry เทียบ identity แล้ว settle audit idempotently; ไม่มี index ใหม่ |
| `handoff_event_id` | string? \| null | dedupe identity ของ handoff transition ล่าสุด — เขียนใน CAS เดียวกับ ownership (`commitHandoffState`); side-effect emissions (`chat_assigned`/`conversation.handoff`/`conversation.open`/reopen stamp) เป็น eid-idempotent → emit หลัง commit + re-emit บน converge ใดๆ ไม่ทำซ้ำ (**ไม่มี pending-settlement phase — caller ใดก็ emit/repair ได้**) |
| `handoff_reopened` | boolean? | commit นี้เป็น reopen จริงหรือไม่ — fenced truth: fence มี `status:{$in:[closed,resolved]}` เมื่อ caller claim reopen → `true` ⟹ prior ปิดจริง ณ CAS time (ไม่ใช่ stale read) |
| `handoff_actor` | string? \| null | actor ของ transition (persisted — converge/repair emit ด้วย attribution เดิม) |
| `handoff_reason` | string? \| null | caller free-text reason ของ transition (persisted — เหมือนกัน) |
| `active_claim_episode_id` | string? \| null | **2B.6** — open Python claim episode (`episode_id` จาก `conversation_products.claim_state` — ส่งผ่าน `_send_handoff` payload แบบ explicit param → `recordClaimHandoff` เขียน; `applyClaimOutcome` เคลียร์เป็น null เมื่อ outcome applied) — **review-fix: fenced write** (`{claim_outcome.episode_id:{$ne:ep}, $or:[{active==ep},{active==null}]}`) — same-ep refresh / terminal no-resurrect / stale no-op / absent→open+clear outcome atomically · **round-2: fence verdict กลับเป็น typed result** — `recordClaimHandoff → {status: written\|already_terminal\|stale_episode, claimOutcome?}` (fenced no-op = classification ไม่ใช่ silent 2xx; stale→route 409) |
| `claim_outcome` | object? \| null | **2B.6** — explicit admin terminal command ต่อ episode: `{episode_id, outcome: resolved\|cancelled, actor_id, occurred_at}` — immutable เมื่อ set (first terminal wins; fence `claim_outcome.episode_id ≠ target` ใน CAS — malformed `{active:E,outcome:E}` ก็ไม่ถูกทับ); dedupe identity = `episode_id` (audit `eventId=episode_id`) · **round-2**: `applyClaimOutcome` คืน `{result, claimOutcome}` persisted-authoritative — claim-outcome route ส่งต่อบน wire (UI ใช้ค่านี้ ไม่ใช่ค่าที่กด); already_applied path repair audit ด้วย persisted actor/outcome ก่อน return (audit-crash window ปิด — repair ≤1 ครั้ง) |
| `bot_claim_info` | object? \| null | **2B.6** — claim payload จาก `/admin/conversations/bot-handoff` (ย้ายจาก raw `conversations` — dump ทับทุก 2 วิ) — refresh เฉพาะเมื่อ episode fence ผ่าน · canonical shape (Python claim ctx): `{customer_name, customer_phone, customer_order_id, purchase_date, claim_topic}` — **ไม่มี `order_id`** (review-fix: UI/API contract unify) |
| `bot_handoff_at` | Date? \| null | **2B.6** — เวลา claim metadata ถูกเขียน/refresh ล่าสุด (ย้ายจาก raw `conversations`) |
| `bot_handoff_reason` | string? \| null | **2B.6** — reason จาก bot-handoff request ล่าสุด (ย้ายจาก raw `conversations`) |
| `updated_at` | Date | |

**⚠️ สำคัญ:** Source of truth สำหรับ admin-owned meta — ไม่โดน sellcenter dump ทับ

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | getMeta, getMetaMap | `/admin/conversations`, assign/handoff/resolve/close/reopen routes |
| Write/Update | upsertMeta, updateStatus, closeConversation, reopenConversation, setTopic, setItemIds, togglePinned, resetUnread, commitHandoffState, assignPendingTicket, applyInboundOwnershipTransition, recordClaimHandoff, applyClaimOutcome | ทุก mutation route + `POST /api/internal/inbound-lifecycle` (external writer hook) + `POST /admin/conversations/[id]/claim-outcome` (2B.6 explicit claim outcome) + bot-handoff claim metadata; **ownership assignment ทั้งหมด (auto+direct) ผ่าน `commitHandoffState` เท่านั้น (round-4: เมื่อเป็น claim handoff มี `expectedClaimEpisodeId=E` CAS เดียวกันบังคับ `{active_claim_episode_id:E, claim_outcome.episode_id:{$ne:E}}` + `upsert:false` atomic กับ status/assigned_to/pending/reopen/event-id — ปิด TOCTOU gate↔ownership และห้าม upsert สร้าง episode เอง); claim outcome ผ่าน `applyClaimOutcome` เท่านั้น (CAS fence `active_claim_episode_id`)** |
| Delete | ไม่มี | |

**หน้าที่เข้าถึง:** `/tickets` (จริง), ทุก conversation mutation route

---

**Inbox pins:** `GET/PATCH /api/conversation-pins` อ่าน/เขียนหมุดเฉพาะ `status_conversation`; `PATCH` ต้องมีสิทธิ์แก้ Tickets หรือ BotWorker และผ่าน channel access ของบทสนทนา. `GET` คืนเฉพาะหมุดที่ผู้เรียกเห็น; แชทที่ปักหมุดแต่เก่ากว่าหน้าแรกถูกดึงเพิ่มตามตัวกรองปัจจุบัน. Index ที่ประกาศ: `{pinned:1}` และ `{pinned_by_admin_ids:1}`; ยังไม่ได้ยืนยันการสร้างบน production.

### 2.25 `test_status_conversation`

**Schema:** `TestStatusConversationDoc` ใน `testStatusConversationService.ts` บรรทัด 18-37

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `conversation_id` | string | PK (ร่วมกับ source) |
| `source` | string | test_assignment/shadowbot/replay_compare/test_chat/botworker |
| `assigned_to` | string? | |
| `previous_assigned_to` | string? | BotWorker เก็บผู้รับเดิมเมื่อ closed/resolved กลับเป็น bot; ไม่ใช่เจ้าของแชทที่กำลังตอบ และใช้แนะนำผู้รับหลังผู้ตรวจอนุมัติตาม adminconfig |
| `assigned_at` | Date? | |
| `assignment_mode_used` | string? | |
| `assignment_reason` | string? | |
| `assignment_operation_key` | string? | op key ที่ commit assignment นี้ — handoff crash recovery นับเป็นหลักฐานเฉพาะเมื่อ key ตรง (`assigned_to` เก่าจาก op อื่นไม่ใช่หลักฐาน); optional บน collection เดิม ไม่มี migration |
| `status` | string? | |
| `closed_at` | Date? | |
| `closed_by` | string? | |
| `close_count` | number? | |
| `pinned` | boolean? | |
| `topic` | string? | |
| `item_ids` | string[]? | |
| `updated_at` | Date | |

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | getTestStatus, getTestStatusMap | `/botworker/conversations`, `/shadow-inbox/conversations`, `/test-assignment` |
| Write/Update | updateTestStatus, tryTestAssign, closeTestConversation, reopenTestConversation | bot worker, test routes |
| Delete | clearTestSource | `/admin/maintenance/clear-status` |

**หน้าที่เข้าถึง:** `/botworker`, `/shadow-inbox`, `/test-assignment`, `/test-chat`

**หมายเหตุ:** ไม่เขียน `admin_logs` / `close_history` เพราะเป็นหน้า test

---

### 2.26 `test_chat_sessions`

**Schema:** ไม่มี TypeScript interface แยก — shape ใน Python `test_chat_api.py`
(ย้ายออกจาก `app.py` ตอน refactor 2026-09-15 — env override `ADMIN_MONGO_COLLECTION_TEST_CHAT_SESSIONS`)

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `_id` | ObjectId | MongoDB PK |
| `shop` | string | ร้าน |
| `title` | string | ชื่อ session |
| `messages` | array | list ของ {role, text, images, image_desc, ...} |
| `created_at` | Date | |
| `updated_at` | Date | |
| `status` | string? | open/closed/handoff ใน Test Chat |
| `assignment_reason` | string? | เหตุผลจาก engine เมื่อ Test Chat จำลอง handoff |
| `closed_at` | Date? | |
| `closed_by` | string? | |
| `bot_claim_info` | object? | (Next.js bot-handoff) |
| `bot_handoff_at` | Date? | (Next.js bot-handoff) |
| `admin_id` | string | ⚡ Phase 3 — เจ้าของ session (ดึงจาก header X-Admin-Id ตอน create) |
| `admin_name` | string | ⚡ Phase 3 — ชื่อเจ้าของ (ดึงจาก header X-Admin-Name ตอน create) |
| `source` | string? | `"script_test"` = session จาก shadow script (`shadow_openrouter.py`) |
| `script_test` | boolean? | marker สำหรับ badge ใน list (ทุกคนเห็น ไม่กรอง admin_id) |

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | Python `test_chat_api.py`, Next.js `bot-handoff`/`test-chat-result`/`admin-chat-result` routes | `/test-chat/sessions` (Python, กรองตาม admin_id + เห็น script_test ทุกคน), `/admin/conversations/bot-handoff` (Next.js) |
| Write (create) | Python `test_chat_api.py`, `chatbot/testscript/shadow_openrouter.py` (source=script_test) | `POST /test-chat/sessions`, shadow script |
| Update | Python `test_chat_api.py` (messages, status), `shadow_openrouter.py` (script sessions), Next.js (bot_claim_info, bot_handoff_at) | `POST /test-chat/sessions/{id}/messages`, `PUT /test-chat/sessions/{id}`, `POST .../close`, `POST .../reopen`, `/admin/conversations/bot-handoff` |
| Delete | Python `test_chat_api.py`, Next.js maintenance | `DELETE /test-chat/sessions/{id}`, `/admin/maintenance/soft-delete-all` |

**หน้าที่เข้าถึง:** `/test-chat/*`

**หมายเหตุ:**
- Python เขียนหลัก แต่ Next.js อ่าน/เขียน `bot_claim_info`, `bot_handoff_at`
- ⚡ Phase 3 — `list_test_chat_sessions` กรองตาม `admin_id` จาก header `X-Admin-Id` (legacy session ที่ไม่มี field `admin_id` ยังเห็นได้ทุกคน เพื่อ backward compat)

---

### 2.27 `test_chat_ratings`

**Schema:** `TestChatRatingDoc` ใน `testChatRatingService.ts` บรรทัด 37-62

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `_id` | ObjectId? | |
| `session_id` | string | ref test_chat_sessions |
| `msg_index` | number | index ของ message ใน session |
| `platform` | string | |
| `shop` | string | |
| `star_rating` | number? | 1-5 |
| `rating` | string? | up/down |
| `comment` | string? | |
| `msg_text_preview` | string? | |
| `msg_stats` | object? | cost, tokens, elapsed |
| `rated_by` | string | |
| `rated_at` | Date | |
| `updated_at` | Date | |

**Access:**
| Read | getRatingsForSession, getAllRatings, getTestChatRatingStats | `/test-chat-ratings` |
| Write/Update | rateTestChatMessage (upsert) | `/test-chat-ratings` POST |

**หน้าที่เข้าถึง:** `/test-chat/*`

---

### 2.28 `test_assignment`

**Schema:** `TestAssignmentDoc` ใน `testAssignmentService.ts` บรรทัด 80-104

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `_id` | ObjectId? | |
| `conversation_id` | string | ref |
| `shop_id` | string | |
| `platform` | string | |
| `shop_name` | string? | |
| `to_name` | string? | |
| `qa` | array | list ของ {message_id, user_text, bot_reply, zaapi_reply, rating, ...} |
| `total_messages` | number | |
| `processed_messages` | number | |
| `final_status` | string | |
| `assigned_to` | string? | |
| `stopped_at_handoff` | boolean | |
| `mock_status` | string | |
| `conv_star_rating` | number? | |
| `conv_rating` | string? | |
| `conv_comment` | string? | |
| `conv_rated_by` | string? | |
| `conv_rated_at` | Date? | |
| `message_ratings` | object? | {message_id: rating} |
| `replayed_by` | string? | ⚡ Phase 3A — ใครกด replay |
| `replayed_at` | Date? | ⚡ Phase 3A — เวลาที่ replay |
| `replay_batch_id` | string? | ⚡ Phase 3B-7 — id กลุ่มรอบ replay (unique ต่อรอบ กดซ้ำแชทเดิมแยกกัน) |
| `deleted_at` | Date? | ⚡ Phase 3B-2 — soft delete |
| `deleted_by` | string? | |
| `delete_reason` | string? | |
| `created_at` | Date | |
| `updated_at` | Date | |

**Access:**
| Read | getTestAssignment, listTestAssignments, listHistoryByAdmin, listReplayBatches, stats, liveAssignmentService, adminKpiService | `/test-assignment`, `/live-assignment`, `/admin-chat-result`, `/stats` |
| Write/Update | saveReplayResult (insertOne), rateMessage, rateConversation, `docs/test/tools/push_unit_reg_to_admin.py` (unit regression results, `replayed_by=unit_reg_*`) | `/test-assignment` POST, script |
| Soft delete | softDelete, restore | `/test-assignment` POST |

**หน้าที่เข้าถึง:** `/test-assignment`, `/replay-compare`, `/live-assignment`, `/admin-chat-result`

**หมายเหตุ:**
- ⚡ Phase 3B-7 — `saveReplayResult` ใช้ `insertOne` (สร้าง doc ใหม่ทุกรอบ) + tag `replay_batch_id`
  - กด Replay ซ้ำแชทเดิม = ไม่ทับ แยก batch กัน
  - ดึงล่าสุดด้วย `getTestAssignment(convId, replayedBy)` (sort created_at desc)
  - ดึงรายการ batches ด้วย `listReplayBatches(convId, replayedBy?)`

---

### 2.29 `buffer_messages`

**Schema:** `BufferMessageDoc` ใน `bufferService.ts` บรรทัด 23-31

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `message_id` | string | PK |
| `conversation_id` | string | ref |
| `shop_id` | string | |
| `platform` | string | |
| `text` | string | |
| `raw_payload` | object? | |
| `received_at` | Date | |
| `claim_id` | string? | deterministic claim `_id` ของ message นี้ (claim identity — claim ก่อน insert เสมอ) |
| `owner_id` | string? | worker owner ของ claim |
| `fencing_token` | number? | fence ตอน insert |
| `kind` | string? | `"conv_lock"` = conversation-lock row (แยกจาก message rows); ไม่มี = message row |
| `status` | string? | message row: `buffered`/`processing`/`failed` (dormant — technical flush failure; ไม่มี retry timer/lease polling — distinct inbound ใหม่ใน exact `(platform, shop_id, conversation_id)` เดียวกันเท่านั้นที่ carry-forward)/`quarantined` (attempt cap หมด, terminal); lock row: `locked`/`released` |
| `batch_id` | string? | batch ที่ row ถูก claim เข้า — `batchIdFor(platform, shop_id, conversation_id, sortedMsgIds)` (tuple-aware) |
| `error` | string? | technical failure class ของ dormant row (`status:"failed"`) |
| `failed_at` | Date? | เวลาที่ row เข้า dormant failed state |
| `msg_created_at` | Date? | `created_timestamp` ของ inbound — admission evidence; delayed-flush gate เช็ค `msg_created_at > pair.cutoff` ปัจจุบัน (superseded → `no_action` terminal, ไม่ใช่ dormant) |
| `admitted_edge` | Date? | pair.cutoff ตอน admit — ใช้เป็น global-era component ตอน flush re-resolve scope |
| `carried` | boolean? | `true` = dormant row ที่ถูก carry-forward โดย distinct inbound ใหม่ — bypass cutoff ที่ flush gate (wake gate คือ inbound eligibility แล้ว) |

**Conversation-lock rows:** doc `kind:"conv_lock"` ใน collection เดียวกัน — `_id` = `convLockIdFor(platform, shop_id, conversation_id)` (sha256 ของ tuple — **timer/lock/batch ทั้งหมด key ด้วย tuple เดียวกัน ไม่ใช่ conversation_id เดี่ยว**), มี `conversation_id`+`shop_id`+`platform`, `status:"locked"|"released"`, `owner_id`, `fencing_token`, `lease_expires_at`, `updated_at` (query แยกด้วย kind)

**หมายเหตุ:** fields ใหม่ทั้งหมด optional บน collection เดิม — ไม่มี migration, ไม่มี collection/index ใหม่, legacy rows (ไม่มี claim_id/kind) อ่านได้เหมือนเดิม

**Access:**
| Read | getBufferedMessages(platform,shop_id,conversation_id) | buffer service |
| Write | insertToBuffer, lock CAS | bufferOrProcess |
| Delete | deleteBatchRows | flushBuffer(platform,shop_id,conversation_id,…) |
| Recover | recoverStaleBuffers | ตอน boot |

**หน้าที่เข้าถึง:** `/test-chat` (test buffer), bot worker (production buffer)

---

### 2.30 `test_chat_uploads`

**Schema:** shape ใน `test-chat/upload/route.ts` บรรทัด 53-61

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `_id` | ObjectId | |
| `filename` | string | |
| `contentType` | string | |
| `size` | number | |
| `data` | Buffer/BSON Binary | |
| `uploaded_by` | string | |
| `uploaded_at` | Date | |

**Access:**
| Read | `/test-chat/uploads/[id]` | ดูรูป |
| Write | `/test-chat/upload` POST | อัปโหลด |

**หน้าที่เข้าถึง:** `/test-chat/*`

---

### 2.31 `workflows`

**Schema:** `WorkflowDoc` ใน `workflowService.ts` บรรทัด 108-145

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `workflow_id` | string | PK |
| `name` | string | |
| `description` | string? | |
| `enabled` | boolean | |
| `shop_ids` | string[] | ว่าง = ทุกร้าน |
| `platforms` | string[] | ว่าง = ทุกแพลตฟอร์ม |
| `trigger_frequency` | string | |
| `false_branch_policy` | string | exit_to_bot/exit_drop |
| `nodes` | array | node graph |
| `edges` | array | edge graph |
| `priority` | number | |
| `version` | number | increment ตอน update |
| `status` | string | draft/published |
| `created_by` | string | |
| `created_at` | Date | |
| `updated_at` | Date | |
| `updated_by` | string? | |
| `is_deleted` | boolean? | soft delete |
| `deleted_at` | Date \| null? | |
| `deleted_by` | string? | |
| `restored_at` | Date? | |
| `restored_by` | string? | |

**Access:**
| Read | listWorkflows, getWorkflow | `/workflows`, `/workflows/[id]` |
| Write (create) | createWorkflow | `/workflows` POST |
| Update | updateWorkflow, toggleWorkflow | `/workflows/[id]`, `/workflows/[id]/toggle` |
| Delete (soft) | deleteWorkflow | `/workflows/[id]` DELETE |
| Restore | restoreWorkflow | `/workflows/[id]/restore` |

**หน้าที่เข้าถึง:** `/workflows`, `/workflows/[id]`, `/shops` (drawer), bot worker (matchAndRun)

---

### 2.32 `workflow_runs`

**Schema:** `WorkflowRunDoc` ใน `workflowEngine.ts` บรรทัด 29-57

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `run_id` | string | PK |
| `workflow_id` | string | ref |
| `workflow_version` | number | version ตอน run |
| `conversation_id` | string | ref |
| `shop_id` | string | transport identity |
| `config_shop_key` | string? | **2D-review:** config identity (`shops.shop_id`) freeze ตอน `createRun` — timeout/resume path ใช้ค่านี้ (ไม่มี msg ctx); absent = legacy run ก่อน field → reader ใช้ `shop_id` (runtime field เท่านั้น ไม่ใช่ migration) |
| `platform` | string | |
| `customer_id` | string? | |
| `status` | string | running/waiting_for_reply/completed/cancelled/errored |
| `current_node_id` | string | node ปัจจุบัน |
| `waiting_for` | string? | รออะไร (wait node) |
| `wait_retry_count` | number? | |
| `wait_started_at` | Date? | |
| `wait_node_id` | string? | |
| `context` | object | context ระหว่าง run |
| `test_source` | string? | sandbox source ที่ run ถูกสร้าง (persist กับ run — timeout/resume ยังเขียน test store) |
| `operation_key` | string? | claim op key ที่สร้าง run (botworker idempotent match/run) |
| `result` | object? | immutable snapshot ของ initial `operation_key` เท่านั้น — resume/timeout ห้ามเขียนทับ; retry ด้วย key เดิมคืนผลนี้ |
| `resume_results` | object? | map `operation_key → EngineResult` ของแต่ละ resume op (key-scoped idempotent — คนละ key อ่านผลของกันไม่ได้) |
| `owner_id` | string? | worker owner ของ run (op-key callers เท่านั้น — legacy callers ไม่มี) |
| `fencing_token` | number? | +1 ทุก acquire/reclaim — stale owner เขียนไม่ติด |
| `lease_expires_at` | Date? | run lease — renew ทุก fenced write (heartbeat); หมดอายุ → reclaim ได้ |
| `outcome` | string? | ผลลัพธ์ |
| `started_at` | Date | |
| `updated_at` | Date | |
| `completed_at` | Date? | |
| `error` | string? | |

**หมายเหตุ:** `operation_key`/`result`/`resume_results`/ownership fields เป็น optional บน collection เดิม — ไม่มี migration, ไม่มี index ใหม่, legacy runs (ไม่มี operation_key) ทำงานเหมือนเดิม

**EngineResult semantics (2D-correction-r3):** `status:"error"` = true error เท่านั้น — `recoverable:boolean` **required** ที่ type level (false = matched-path death/committed, caller ห้าม fallback; true = op ไม่ commit, caller fall through ได้); non-error status (`actioned`/`resumed`/`no_match`/`exit_to_bot`/`exit_drop`/`in_flight`) ไม่มี recoverable ที่มีความหมาย; resume บน terminal/non-active run → `no_match` (ไม่ใช่ error) — persisted `result`/`resume_results` เก่าที่ไม่มี recoverable field เป็น legacy snapshot อ่านได้ตามเดิม (ไม่ถูก branch ด้วย recoverable ใน dispatcher)

**Access:**
| Read | getActiveRun | workflow engine |
| Write/Update | matchAndRun, resumeFlow, cancelActiveRuns, checkWaitTimeouts | workflow engine |

**หน้าที่เข้าถึง:** ไม่มี UI ตรง — ใช้ภายใน workflow engine

---

### 2.33 `botworker_events`

**Schema:** event doc ใน `botworkerEventService.ts` + operation docs ใน `reviewService.ts`/`handoffService.ts` (ใช้ deterministic `_id` เพื่อ dedupe/recovery)

**Fields (handoff op doc):**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `_id` | string | deterministic operation key |
| `status` | string | `pending` / `done` |
| `owner_id` | string? | worker owner ของ op |
| `fencing_token` | number? | +1 ทุก reclaim — terminal write ต้อง CAS `{_id, status:"pending", owner_id, fencing_token}` |
| `lease_expires_at` | Date? | หมดอายุ → reclaim ได้ (caller เดียวผ่าน CAS) |
| `result` | object? | committed `HandoffTestResult` — crash retry คืนผลนี้ |
| `created_at` | Date | |
| `updated_at` | Date? | |

**Review events:** `review_op` stores the requested action, reviewer identity, request binding and final outcome; `review_action` stores the action details, answer/rejection text, and `review_context` snapshot for the reviewed turn (`conversation_id`, customer/shop display names, inbound text, and bot draft text). This snapshot is limited to the turn under review, not the full conversation history. Bubble decisions and edit history remain in `shadow_replies.review_bubbles`; handoff decisions remain in `shadow_replies.handoff_review`.

**หมายเหตุ:** collection เดียวกันใช้เก็บ event log ของ botworker (`logBotworkerEvent`) และ op idempotency docs — op fields ทั้งหมด optional บน collection เดิม, ไม่มี migration, ไม่มี index ใหม่, event docs เดิมอ่านได้เหมือนเดิม

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | op dedupe/recovery (internal) | handoff service |
| Write | logBotworkerEvent, handoff op insertOne/CAS | botworker, handoff service |

**หน้าที่เข้าถึง:** ไม่มี UI ตรง — ใช้ภายใน bot worker / handoff

---

### 2.34 `botworker_state`

**Purpose:** runtime coordination ของ bot worker — singleton leader lease คุม single-active-worker admission (BW-2); runtime state แยกจาก configuration (`system_configs`)

**Singleton doc:** `_id: "botworker:leader"` — มี doc เดียวเสมอหลัง acquire ครั้งแรก; เข้าถึงด้วย `_id` เท่านั้น

**Fields:**

| Field | Type | หมายเหตุ |
|-------|------|---------|
| `_id` | string | `"botworker:leader"` เท่านั้น |
| `owner_id` | string | owner process ปัจจุบัน (`botworkerRuntime.ownerId` = `worker-<pid>-<uuid>`) |
| `fencing_token` | number | +1 ทุก expired takeover เท่านั้น — renew ไม่เพิ่ม |
| `lease_expires_at` | Date | `now + botworkerRuntime.leaderLeaseMs`; หมดอายุ → takeover ได้ผ่าน CAS `{_id, owner_id, fencing_token, lease_expires_at<$lt:now}` |
| `updated_at` | Date | write ล่าสุด |

**Index:** ไม่มี custom index — `_id` built-in เท่านั้น (singleton doc)

**Access:**

| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | leadership admission/renew (`ensureLeadership`/`renewLeadership`) | `botWorkerService` |
| Write | acquire insert / renew CAS / takeover CAS | `botWorkerService` เท่านั้น |

**หน้าที่เข้าถึง:** ไม่มี UI — worker runtime coordination เท่านั้น

---

### 2.35 `workflow_versions` / `workflow_import_batches` / `workflow_raw_snapshots` / `workflow_bindings`

Zaapi Flow Builder import persistence — canonical drafts + immutable provenance (ยังไม่ publish/execute)

| Collection | หน้าที่ | Key fields |
|------------|---------|-----------|
| `workflow_versions` | immutable canonical version ต่อ workflow | `version_id` (unique), `workflow_id`+`version_seq` (unique), `fingerprint` |
| `workflow_import_batches` | idempotent apply identity | `batch_id` (unique), `source`+`source_fingerprint` |
| `workflow_raw_snapshots` | sanitized provenance snapshot | `snapshot_id` (unique), `fingerprint`, `workflow_id`+`version_id` |
| `workflow_bindings` | unresolved binding records | `binding_id` (unique), `workflow_id`+`version_id`, `status` |

**Access:** `ChatAdminWeb/src/backend/service/workflowImportService.ts` + workflow editor routes — declaration indexes ใน `ensureIndexes`; production index = operator gate

---

### 2.36 `shopee_outbound_operations` (direct Next.js collection)

Idempotency ledger สำหรับข้อความ Shopee ที่ส่งจาก Tickets และ BotWorker ใช้ `COLLECTIONS.shopeeOutboundOperations` และไม่เก็บ credential

| Field | Type | หมายเหตุ |
|-------|------|---------|
| `_id` | string | SHA-256 ของ request id จาก UI; unique index ของ MongoDB |
| `conversation_id` | string | conversation ที่ส่ง |
| `shop_id` | string | ร้านจาก conversation ที่อ่านจาก server |
| `payload_hash` | string | SHA-256 ของชนิด/เนื้อหา/ไฟล์ เพื่อปฏิเสธการใช้ request id ซ้ำกับ payload อื่น |
| `message_type` | string | `text` / `image` / `video` / `sticker` / `item` |
| `state` | string | `sending` / `sent` / `failed` / `unknown`; `sending`/`unknown` ห้ามส่งซ้ำอัตโนมัติ |
| `result_code` | string? | รหัสผลลัพธ์แบบ sanitized |
| `attribution` | object? | `kind` เป็น `human` หรือ `bot_reviewed` พร้อม admin ID และ reference คำถาม/คำตอบเมื่อมี |
| `provider_message_id` | string? | มีเมื่อ Shopee ยืนยัน response |
| `media_url` / `media_thumb_url` | string? | URL สื่อหลังส่งสำเร็จ เพื่อ replay ผลเดิมใน UI |
| `created_at` / `updated_at` | Date | เวลาเริ่มและสถานะล่าสุด |

**Indexes:** `ensureIndexes()` ประกาศ `{state: 1, updated_at: 1, "attribution.kind": 1}` เพิ่มจาก unique `_id` ของ MongoDB

**Access:** `shopeeOutboundService.sendShopeeMessage` เป็น owner เดียว; ถูกเรียกจาก Tickets send, BotWorker send และ BotWorker review routes เมื่อ `shopee_console_send_enabled=true` เท่านั้น; Tickets route ตรวจ `requirePageAccess("ticket")`, BotWorker composer/review/analysis ตรวจ `requirePageAccess("botworker")` ก่อนดำเนินการ แอดมินทุกคนที่มีสิทธิ์หน้านี้ตรวจได้ทุก shop ที่ BotWorker รับตาม config; actor จริงถูกบันทึกทุก action. Handoff candidate ยังตรวจ pool/ความพร้อมของแอดมินตาม assignment owner ของบทสนทนา

**Credential handling:** Shopee requests ใช้ Node HTTPS โดยตรงเพื่อไม่ส่ง signed URL ที่มี token ผ่าน Next.js patched fetch/tracing; server ใช้ `SHOPEE_TOKEN_API_SERVICE_TOKEN` เรียก Sellcenter `/api/shopee/token` และ `SHOPEE_PARTNER_KEY` สำหรับ signature; `access_token` ใช้เฉพาะใน memory ต่อ request แล้วไม่เขียนลง DB, log, response หรือ browser

---

## 3. Product DB Collections (dbWallet — read-only)

### 3.1 Connection

**ไฟล์:**
- Python: `chatbot/shopeechat/product_store.py` — `get_client()` + env `MONGO_*`
- Next.js: `ChatAdminWeb/src/backend/db/dbWalletClient.ts` — `ReadOnlyCollection` (บล็อกทุก write)

### 3.2 `ShpProducts` (Shopee products)

**env:** `MONGO_COLLECTION` (default `ShpProducts`) — Next.js ใช้ `SHP_PRODUCTS_COLLECTION` แทน (systemConfigService)

**ใช้ที่:**
- Python `product_store.py` — ค้นสินค้า, vector search, fetch by id, cert search, stock (`_shopee_stock`)
- Python `units.py` — `attach_listing_fields` (ดึง field listing เติม unit card)
- Python `knowledge_base.py` — `_extract_policy_from_descriptions` (นโยบายจาก description) + product match
- Python `app.py` — direct reads (`db[MONGO_COLLECTION]`) หลายจุด
- Python `chat_v2.py`, `chatbotv3/product_match.py` — product retrieval/matching
- Python `frontendScript/replay_compare.py` + `docs/test/*` — replay/test scripts
- Next.js `productService.ts` — listProducts, getProduct, getProductsByIds (ReadOnlyCollection)
- Next.js `systemConfigService.ts` — product stats ใน `/config`

**Fields ที่ใช้ (ไม่ใช่ schema เต็ม — เป็น product DB ภายนอก):**
- `item_id`, `item_status`, `brand`, `cat_name`, `shopname`/`shop`, `item_name`/`name`, `price`, `price_info`, `image_url`, `images`, `description`, `field_list`, `model`[] (`model_id`, `model_name`, `model_sku`, `model_status`, `shopee_ship_box`), `variants`, `tier_variation`, `total_stock`, `sold_out`, `has_promotion`, `is_flash_sale`, `warranty`, `short_link`

**⚠️ Read-only — ห้ามเขียน** (Next.js บล็อกด้วย ReadOnlyCollection, Python ไม่มี write path)

---

### 3.3 `TiksProduct` (TikTok products)

**env:** `TIKTOK_PRODUCTS_COLLECTION` (default `TiksProduct`)

**ใช้ที่:** Next.js `productService.ts` (TikTok platform)

---

### 3.4 `OpenLazadaProducts` (Lazada products)

**env:** `LAZADA_PRODUCTS_COLLECTION` (default `OpenLazadaProducts`)

**ใช้ที่:** Next.js `productService.ts` (Lazada platform)

---

### 3.5 Stock DB — `itStock.Products` (read-only)

**env:** `STOCK_URI` (connection string), `STOCK_DB` (default `itStock`) — collection name hardcoded `Products`

**ไฟล์:** `chatbot/shopeechat/product_store.py` บรรทัด 3584+ (`_stock_products_coll`)

**ใช้ที่:** cert search path เท่านั้น (`search_cert_products` — TISI/มอก./CE/CCC/FCC/RoHS/GB)
- join ผ่าน `shopee_ship_box.{item_id,model_id}` ของ `ShpProducts`
- เก็บ cert flags + ข้อมูล stock ต่อ variant

**⚠️ Read-only — ใช้ lazy connect, fail → cert source นี้ถูกข้าม**

---

## 4. Order DB Collections

### 4.1 Connection

**ไฟล์:**
- Python: `chatbot/shopeechat/order_store.py` — lazy singleton client
- Next.js: `src/backend/db/orderMongoClient.ts` — shared lazy singleton สำหรับ API order history และ Inbox search

**env:** `ORDER_URI_MONGO`, `ORDER_DB` (default `dbWallet`), `ORDER_COLLECTION` (default `ShpOrders`)

### 4.2 `ShpOrders`

**ใช้ที่:**
- Python `order_store.py` (read-only) — ตอบลูกค้าใน `/chat` + warranty flow
- Next.js `orders/route.ts` (read-only) — order panel ในหน้า conversation (lookup ด้วย `buyer_user_id` ← `conversation.customer_id`)
- Next.js `/api/admin/conversations` (read-only) — ค้น `order_sn` แบบ exact match แล้วใช้ `buyer_user_id` + `shopname` map ผ่าน `shops` เป็น canonical `shop_id` จากนั้นหา Shopee conversation ด้วย `customer_id` + `shop_id`; ถ้า `shops.shop_id` เป็น name-fallback เก่า จะ resolve ผ่าน conversation evidence แบบ 1:1 และ fail-closed เมื่อหาย/กำกวม. Filters, channel access, count และ pagination ใช้ predicate ของ Inbox เดิม

**Fields ที่ใช้:**
- `order_sn`, `order_status`, `buyer_user_id`, `buyer_username`, `shopname`
- `checkout_shipping_carrier` (วิธีจัดส่งที่เลือก เช่น `Express Delivery - ส่งด่วน`), `shipping_carrier`
- `tracking_no` (เลขพัสดุระดับ order), `tracking_info` (ข้อมูลติดตามดิบ; คง shape ตามเอกสาร)
- `item_list[]` (`item_name`, `model_name`, `model_sku`, `item_sku`, `model_quantity_purchased`, `model_discounted_price`, `model_original_price`, `image_info.image_url`, `item_id`, `model_id`)
- `package_list[]` (`logistics_status`, `shipping_carrier`, `tracking_no`, `tracking_number`, `parcel_id`, `waybill_id`, optional raw `tracking_info`)
- `create_time`, `pay_time`, `ship_by_date`, `pickup_done_time`, `update_time`
- `recipient_address` (name/phone ถูก Shopee mask อยู่แล้ว), `total_amount`, `currency`, `estimated_shipping_fee`, `actual_shipping_fee`, `payment_method`, `cod`, `days_to_ship`, `cancel_by`, `cancel_reason`, `buyer_cancel_reason`

**ฟังก์ชัน Python:**
- `extract_order_sn(message)` / `extract_tracking_number(message)` — ดึงเลขจากข้อความ/OCR
- `lookup_order(order_sn, shop_filter)` / `lookup_by_tracking(tracking_no, shop_filter)`
- `build_order_context(order)` — สร้าง context string สำหรับ LLM

**⚠️ Read-only** — ไม่มี write path ทั้ง Python และ Next.js

---

## 5. Collections ที่ Python เป็นเจ้าของ (admin DB)

อยู่ใน admin DB เดียวกัน แต่ **ไม่มีใน `COLLECTIONS`** — Next.js ไม่แตะ (ยกเว้น test_chat_sessions
ที่อยู่ใน COLLECTIONS เพราะ Next.js อ่าน/เขียน bot_claim_info ด้วย — ดู §2.26)

### 5.1 `conversation_products`

**ไฟล์:** `chatbot/shopeechat/conversation_products.py` — collection name hardcoded

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `conversation_id` | string | PK |
| `platform` | string? | |
| `shop` | string? | |
| `products` | array | list ของ {item_id, name, source, mentioned_at, is_anchor, card} |
| `active_item_id` | string \| int? | anchor ล่าสุด |
| `order_anchors` | array? | list ของ order ที่ลูกค้าส่งมา {order_sn, mentioned_at, ...} |
| `active_order_sn` | string? | order ล่าสุด (อัปเดตทุกครั้งที่มี order anchor ใหม่) |
| `claim_state` | object? | warranty claim episode — ดู field breakdown ด้านล่าง (2B.4) |
| `subject_set` | object? | **2C.2 — authoritative conversation subject set** (owner = `conversation_products.record_subject_set`, read = `get_subject_set`) — ดู breakdown ด้านล่าง |
| `last_updated` | Date | |

**Indexes:** `{conversation_id: 1} unique sparse` — declared ที่ index owner `ChatAdminWeb/src/backend/db/mongoClient.ts::ensureIndexes` ผ่าน `COLLECTIONS.conversationProducts` (config.ts) — Python request path ไม่สร้าง index; **deploy gate: `BLOCKED_BY_CONVERSATION_PRODUCTS_UNIQUENESS_AUDIT`** — ต้อง census duplicate + ยืนยัน index บน real DB ก่อนถือว่า production-safe

**claim_state fields (Phase 2B.4 — lifecycle owner = `warranty_flow._claim_transition`, storage = `transition_claim_state`/`merge_claim_fields`):**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `episode_id` | string | uuid ต่อ episode — absent/terminal+fresh claim → ค่าใหม่เสมอ |
| `stage` | string | `collecting`/`ts_suggested` (open) · `resolved`/`cancelled` (terminal) — **lifecycle authority เดียว**; doc ที่มีแต่ slot fields ไม่มี stage = absent |
| `started_at` | ISO string | เวลาเริ่ม episode (reset ทุก episode ใหม่) |
| `updated_at` | ISO string | เวลา transition ล่าสุด |
| `resolved_at` | ISO string? | เวลาเข้า terminal stage |
| `resolution_reason` | string? | valid producer เดียวตอนนี้ `troubleshoot_confirmed` (customer ยืนยันแก้สำเร็จ); admin event = Phase 2B.6 |
| `customer_name`/`customer_phone` | string? | **identity allowlist** — reuse ข้าม episode ได้ |
| `customer_order_id`/`purchase_date`/`has_image` | various | **case evidence — ไม่ข้าม episode**; terminal episode เก็บเป็น audit record |

**subject_set fields (Phase 2C.2 — decision owner = `decide_subject_set`, writer = `record_subject_set`, reader = `get_subject_set`, resolver = `resolve_subjects`):**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `subject_ids` | array[string] | canonical **item_id strings เท่านั้น** (normalized/deduped/sorted) — model code/keyword เป็น evidence resolve เป็น item_id ก่อน persist; variant detail อยู่บน `products[]` entry ไม่ใช่ subject id |
| `source_turn_id` | string? | turn ที่ตัดสิน (None เมื่อ transport ไม่มี turn id) |
| `relation` | string | `single`/`compare`/`alternatives`/`bundle` |
| `requested_operations` | array[string] | ops ของ **turn ที่ตัดสิน** — snapshot replace ไม่สะสม (consume turn ไม่เขียนทับ) |
| `confidence` | number | 0-1 (anchor-derived bootstrap = 0.5 — เฉพาะ effective view ไม่ถูก persist เว้นแต่ decision จริง) |
| `rev` | number | **CAS fence token — +1 ต่อ committed write** (convention เดียวกับ `fencing_token` ของ lease docs); writer เท่านั้นที่ set — caller/proposed set ใช้ 0 เสมอ; pre-token doc (เขียนก่อนมี field) parse เป็น 0 |
| `updated_at` | Date | |

**Update semantics:** dotted `$set:{subject_set,last_updated}` เท่านั้น — CAS fence = **`subject_set.rev` == expected_prior.rev** (monotonic — semantic snapshot อย่างเดียวปิด ABA ไม่ได้ เพราะ state กลับมาเท่าเดิมได้): `prior.rev>0` → `subject_set.rev:<rev>` · `prior.rev=0` → `subject_set.rev:null` (missing∨null = pre-token doc — write ไม่ persist 0) · `expected_prior=None` → `subject_set:null` (absent∨null — doc ที่มี set อยู่ไม่ match → fail-safe); stale writer miss → reread ครั้งเดียวคืน winner ไม่ retry (caller แยก committed/lost ด้วย `==` — `rev` compare=False จึงเป็น semantic equality: return≠proposed = lost-to-winner ห้ามนับเป็น persisted); absent doc → `insert_one` minimal `{conversation_id, subject_set(rev=1), platform?, shop?, last_updated}` ใต้ `{conversation_id:1}` unique เดิม (E11000 → reread winner) — **ห้ามสร้าง `products`/`active_item_id`/`order_anchors`/`claim_state` ปลอม**; `subject_ids` = canonical item_id strings เท่านั้น (`_norm_subject_ids` digit-canonical domain — model code/arbitrary string refuse `→None`); ≤1 subject-set read + 0-1 write ต่อ turn

**product entry:** `{item_id, name, source: user_item_card|user_variation_card|user_order|bot_suggestion, mentioned_at, is_anchor, card?}`

**Access:**
| การกระทำ | โดยใคร | ผ่านไหน |
|---------|-------|--------|
| Read | load_timeline, get_active_product, get_anchor_history, get_previous_anchor, get_subject_set, materialize_subject_cards, get_active_order_sn, resolve_active_order_sn, load_claim_state | Python `/chat` (app.py, chat_v2, warranty_flow, order_flow) |
| Write/Update | save_timeline, add_product, add_order_anchor, record_subject_set (fenced rev CAS — `subject_set.rev` +1/commit, minimal absent-doc insert + E11000 reconcile), transition_claim_state (fenced episode+stage CAS — new-episode whole-state only, insert+E11000 reconcile), merge_claim_fields (fenced episode+stage dotted partial update — same-episode field merge AND terminal transition) | Python `/chat` |

**หน้าที่เข้าถึง:** ไม่มี UI ตรง — Python bot ใช้ภายใน

**หมายเหตุ:** ทำให้ follow-up ไม่ลืมสินค้า/order เก่า — active = anchor ล่าสุด

---

### 5.2 `test_chat_logs`

**ไฟล์:** `chatbot/shopeechat/test_chat_api.py` (`_log_testchat_action`) — collection name hardcoded

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `action` | string | create_session/send/close/reopen/delete/... |
| `session_id` | string? | ref test_chat_sessions |
| `admin_id` | string | จาก header X-Admin-Id |
| `admin_name` | string | จาก header X-Admin-Name |
| `timestamp` | Date | |
| `**extra` | object | ข้อมูลเพิ่มเติม (shop, title, ...) |

**Access:** Python เขียน + อ่าน (`GET /test-chat/logs`) — fail เงียบ (logging ต้องไม่ทำ request fail)

**หน้าที่เข้าถึง:** ไม่มี UI ตรง — Python log only

---

### 5.3 `image_texts` — **OCR processing cache (Phase 4B — ไม่ใช่ runtime source อีกต่อไป)**

**ไฟล์:** `chatbot/shopeechat/scripts/build_image_texts.py` (เขียน/อ่าน — fingerprint cache), `import_image_texts.py` (อ่านเพื่อ materialize เท่านั้น)

**บทบาท:** mutable **processing cache/state** ของ OCR — fingerprint, status, attempts, reusable result;
**runtime ห้ามอ่าน collection นี้โดยตรง** — evidence ที่ตอบลูกค้าอยู่ใน `image_texts_<gid>` (§5.9) ผ่าน pointer เท่านั้น

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `image_id` | string | PK (unique index) — dedupe key |
| `image_url` | string | |
| `item_ids` | int[] | items ที่ใช้รูปนี้ (desc + gallery + variant options) |
| `kind` | string | desc_field / gallery / variant |
| `text` | string | OCR result (reusable เมื่อ fingerprint เดิม) |
| `fingerprint` | string | sha ของ image_url+kind — classify unchanged/changed — **accepted fingerprint (authoritative)** |
| `status` | string | ok / retryable_error / deferred / skipped — **accepted status (authoritative)** |
| `attempts` | int | ≤3 ต่อ image |
| `error_class` | string? | quota / transport / parse … |
| `truncated` | boolean? | |
| `model` | string? | vision model ที่ใช้ |
| `pending_fingerprint` | string? | **Phase 4B-M1** — fingerprint ที่ OCR ล้มเหลว/deferred บน changed URL — accepted fields ไม่ถูกทับ; success → promote เป็น accepted + clear pending_* |
| `pending_status` | string? | error / deferred ของ pending attempt |
| `pending_error` | string? | error message ของ pending attempt |
| `pending_error_class` | string? | quota / transient / permanent — **เป็นของ `pending_fingerprint` เท่านั้น**; fp เปลี่ยน (B→C) → เขียน class ของ C เสมอ (provider-deferred รวมถึง), ไม่ carry ของ fp เก่า |
| `pending_attempts_total` | int? | **เป็นของ `pending_fingerprint` เท่านั้น** — สะสมข้าม run เฉพาะ fp เดียวกัน; ≥`MAX_ATTEMPTS` + `pending_fingerprint` == discovered → classify unchanged (bounded retry); fingerprint เปลี่ยน (B→C) → attempts reset เป็น 0 ก่อนนับ attempt แรกของ C และ pending_error/error_class ไม่ไหลข้าม fp; deferral ก่อน provider call ไม่นับ attempt |
| `pending_last_generation_id` | string? | generation ที่พยายามล่าสุด |
| `ts` | number | timestamp |

**Access:**
| เขียน | `build_image_texts*.py` — `_cache_upsert` ระหว่าง generation build (resume/fingerprint state) |
| อ่าน | `build_image_texts*.py` (classify), `import_image_texts.py` (materialize → `image_texts_<gid>`) — **runtime readers = 0** |

---

### 5.4 `sellable_units_<gid>` — generation-scoped units (Phase 4B)

**ไฟล์:** `chatbot/shopeechat/units.py` (อ่าน — ผ่าน `EvidenceSnapshot.units_collection` เท่านั้น), `scripts/build_sellable_units.py` + `import_sellable_units.py` (เขียน `gen/<gid>/` → `sellable_units_<gid>`)

**⚠️ base collection `sellable_units` เลิก publish แล้ว** — runtime ผูก collection จาก pointer
(`sellable_units_meta.active.units_collection`) — ไม่มี writer เขียน base coll อีกต่อไป (delete gate)

**ใช้ทำอะไร:** unit-level product index (item_id × model_id) — flag-gated `USE_UNIT_INDEX`
listing หนึ่งมีหลายรุ่นย่อย ค้นระดับรุ่นย่อยที่ขายจริง — exact model_code → field filter →
vector (`gen/<gid>/unit_embeddings.npz` ใน snapshot เดียวกัน) → merge+rank; ว่าง → fallback legacy listing path

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `unit_id` | string | PK (unique) — `{item_id}:{model_id\|solo\|m<idx>}` |
| `item_id` / `model_id` | int | ref ShpProducts |
| `display_name`, `item_name`, `model_name`, `model_sku` | string | |
| `kind`, `product_type` | string | classifier output |
| `charger_subtype`, `cable_subtype`, `camera_subtype` | string? | subtype |
| `components` | string[] | |
| `model_codes` | string[] | index — exact code lookup |
| `confidence` | string | high/medium/low |
| `price`, `stock` | number | snapshot ตอน build |
| `item_status`, `model_status` | string | |
| `shop`, `brand`, `cat_name` | string | |
| `sellable` | boolean | `item_status=="NORMAL" and stock>0` — ⚠️ อ่านสดจาก Mongo ทุกครั้ง (`_sellable_mask`) ไม่ใช้ค่าใน npz |
| `answerable`, `oos_in_name`, `has_description`, `has_warranty_info` | boolean | |
| `desc_sections` | object | parsed description sections |
| `image_ids` | string[] | ref `image_texts_<gid>` |
| `ocr_text` | string | OCR ที่เข้า search_text (spec≤400/vmap≤200/product≤200, banner ออก, boilerplate ตัด) |
| `search_text` | string | text ที่ embed ลง unit_embeddings.npz |

**Indexes (สร้างโดย import script):** `unit_id`(unique), `model_codes`, `item_id`, `sellable`, `shop`, `product_type`

**Access:**
| เขียน | `import_sellable_units.py` — drop+insert `sellable_units_<gid>` จาก `gen/<gid>/sellable_units.jsonl` (immutable หลัง validate) |
| อ่าน | `units.py` — runtime search ผ่าน snapshot เท่านั้น; join `kb_products` (`attach_kb_specs`), `image_texts_<gid>` (`attach_image_texts(snap)`), `ShpProducts` (`attach_listing_fields`) |

**Retention:** generation เก่าถูก cleanup หลังพ้น grace 24h (ไม่แตะ active/previous/young — `publish_generation.cleanup_old_generations`)

---

### 5.5 `kb_products`

**ไฟล์:** `docs/adminbase/script/import_adminbase.py` (เขียน), `knowledge_base.py` `_kb_products_coll()` (อ่าน)

**env:** `ADMIN_MONGO_COLLECTION_KB_PRODUCTS` (default `kb_products`)

**ใช้ทำอะไร:** KB product_spec + comparison จาก adminbase Excel import — แยกจาก `knowledge_base` (admin UI)
ตั้งแต่ KB re-import 2026-09-21

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `type` | string | `product_spec` / `comparison` (จากชื่อไฟล์) |
| `brand`, `model`, `category`, `category_id` | string | identity |
| `model_codes` | string[] | extract จาก model — exact code lookup |
| `item_ids` | string[] | link ไป ShpProducts ผ่าน model_codes |
| `highlights`, `description`, `box_contents` | string | |
| `warranty_period`, `warranty_note`, `notes`, `weight`, `dimensions` | string | |
| `canonical_specs` | object | spec map ผ่าน `spec_key_map` (~45 canonical keys: capacity_mah/input_spec/screen_size/...) |
| `specs_raw` | object | spec ที่ไม่มี canonical map (column ซ้ำเก็บ `name (2)`, `name (3)`) |
| `extra_fields` | object | ค่ายาว >200 ตัวอักษร |
| `is_spec_sheet` | boolean? | flag จากชื่อไฟล์/sheet |
| `source_file`, `source_sheet`, `source_row` | | upsert key |
| `active`, `version`, `created_at`, `updated_at`, `updated_by` | | `updated_by=system_import` |

**Access:**
| เขียน | `import_adminbase.py` — upsert by (source_file, source_sheet, source_row); `--reset`/`--dry-run` |
| อ่าน | `knowledge_base.py` (spec/comparison/brand list), `units.py` `attach_kb_specs` |

**หมายเหตุ:** runtime normalize `canonical_specs`/`specs_raw` → `specs` ใน `_search_kb_single` (schema alias)

---

### 5.6 `kb_qa`

**ไฟล์:** `import_adminbase.py` (เขียน), `knowledge_base.py` `_kb_qa_coll()` (อ่าน)

**env:** `ADMIN_MONGO_COLLECTION_KB_QA` (default `kb_qa`)

**ใช้ทำอะไร:** QA pairs (troubleshooting จาก Excel) + `general_faq` (จากไฟล์ .txt เงื่อนไขรับประกัน)

**Fields:**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `type` | string | `qa` / `general_faq` |
| `q`, `a` | string | question/answer — caller normalize `a` → `answer` |
| `kb_ref` | string? | `{source_file}:{source_sheet}:{source_row}` ชี้กลับ kb_products |
| `topic` | string | `{brand} {model}` หรือ "รับประกัน" (general_faq) |
| `model_codes`, `item_ids` | array | inherit จาก product doc ของ row เดียวกัน |
| `question_patterns`, `applies_to_brands`, `applies_to_categories` | string[]? | เฉพาะ general_faq |
| `source_file`, `source_sheet`, `source_row`, `qa_idx` | | upsert key (4 fields) |
| `active`, `version`, `created_at`, `updated_at`, `updated_by` | | |

**Access:**
| เขียน | `import_adminbase.py` |
| อ่าน | `knowledge_base.py` (`get_general_faq` → fallback `knowledge_base`; QA lookup), `build_embeddings.py` (embed QA) |

---

### 5.7 `kb_raw`

**ไฟล์:** `import_adminbase.py` (เขียน)

**env:** `ADMIN_MONGO_COLLECTION_KB_RAW` (default `kb_raw`)

**ใช้ทำอะไร:** audit trail — raw source data ทุกแถวที่มีข้อมูล (ไม่ทิ้ง column ซ้ำ)
- `pairs`: list-of-pairs `[{col, val}]` ตามลำดับ column จริง
- `source_file`, `source_sheet`, `source_row` — upsert key

**Access:** เขียนอย่างเดียว — ยังไม่มี runtime reader (ใช้ trace/audit ย้อนหลัง)

---

### 5.8 `sellable_units_meta` — generation pointer (Phase 4B)

**ไฟล์:** `chatbot/shopeechat/generation_pointer.py` (อ่าน — resolver เดียว), `scripts/publish_generation.py` (เขียน — CAS เดียว)

**ใช้ทำอะไร:** pointer doc ตัวเดียว `{_id: "active"}` ชี้ generation ที่ serve อยู่ — activation = 1 fenced CAS;
เก็บ `previous` snapshot ไว้ rollback

**Fields (doc `_id="active"`):**
| Field | Type | หมายเหตุ |
|-------|------|---------|
| `_id` | string | `"active"` ตลอด |
| `generation_id` | string | `gYYYYMMDD-HHMMSS-[0-9a-f]{8}` — CAS filter key |
| `units_collection` | string | `sellable_units_<gid>` (ต้อง derive จาก gid — foreign → invalid) |
| `image_texts_collection` | string | `image_texts_<gid>` |
| `units_npz` / `product_npz` / `units_jsonl` / `manifest_path` | string | path ใต้ `exports/gen/<gid>/` เท่านั้น (reject `..`/foreign) |
| `manifest_sha256` | string | hash ของ finalized manifest |
| `activated_at` | string | ISO timestamp ตอน CAS |
| `previous` | object? | snapshot เดิม (rollback target) |

**Access:**
| เขียน | `publish_generation.publish` (CAS `update_one({_id:"active", generation_id:expected})`; bootstrap upsert `generation_id:{$exists:false}` fenced) / `rollback` |
| อ่าน | `generation_pointer.resolve_snapshot` (≤1 read/TTL 5s — object เดิมใน window) |

---

### 5.9 `image_texts_<gid>` — published OCR evidence (Phase 4B)

**ไฟล์:** `scripts/import_image_texts.py` `materialize_published` (เขียน), `units.attach_image_texts` + `product_store._admin_image_texts_coll` (อ่าน — ผ่าน snapshot เท่านั้น)

**ใช้ทำอะไร:** OCR evidence **immutable ของ generation เดียว** — materialize จาก cache `image_texts` (§5.3)
ตอน build; activation พร้อม units/npz ด้วย pointer flip เดียว — runtime ไม่เห็น cache mutation ระหว่าง build

**Fields:** เหมือน §5.3 (published coll ไม่ต้องเก็บ `status/attempts/error_class` ที่เป็น processing state)

**Access:**
| เขียน | `import_image_texts.py` — drop+recreate จาก `gen/<gid>/image_texts.jsonl` |
| อ่าน | `units.py`, `product_store.py` — **ผ่าน `snap.image_texts_collection` เท่านั้น** |

**Retention:** cleanup หลัง grace 24h พร้อม gen เดียวกัน (§5.4)

---

### 5.10 `zaapi_kb` — file-backed Zaapi KB rows + manual docs (file-serving, spec v4)

**Fields (file rows):** `source_file` (filename = identity), `file_rev`, `apply_id` (attempt identity), `sheet`, `row_index`, `source_row` (Excel row, 1-based), `kind` (`xlsx_row`/`text`/`manual`), `cells[]` (`column_index` 1-based, `header` อาจซ้ำ/ว่าง, `value` string คง whitespace/0/False; normalized worksheet view ไม่ใช่ original bytes), `fields` (compatibility view: nonempty named values; หัวซ้ำใช้ค่าสุดท้าย), `text` (ทุก nonempty cell ตามตำแหน่ง), `content_type` (product/troubleshooting/faq/warranty — admin-declared, ไม่ infer), `expire_at` (staged/retired grace), `active`

**Subject fields:** `subject_refs: string[]` (operator-declared refs from selected positional columns, sheet refs, or row assignments; casefold/whitespace normalization only), `subject_digest: string` (SHA-256 of fields/text/cells/subject_refs + facts when bound), **`facts?: [{key:"warranty", value:int months>0}]`** (declared fact column per sheet via `subject_bindings.<sheet>.facts.warranty={column_index,header}`; normalized by `warranty.warranty_value_months`; emitted only on rows with bound subject refs; inside digest so replacement/rollback/stale-proof rules identical). Empty/missing refs are unknown, not model authority. Model-bound requests require an exact declared-ref match and current digest; arbitrary comparison mentions cannot bind the row. Manual content/ref edits invalidate proof until reviewed/rebuilt. No inferred aliases, catalogue replacement, or automatic migration.

**Derived index fields:** `vec?: float[]`, `vec_model?: dict` — embedding เตรียมตอน apply ครั้งเดียวต่อ revision (pin = `embedding.model_identity()`; search ใช้เฉพาะเมื่อ pin ตรง model ปัจจุบัน มิฉะนั้น re-embed เฉพาะแถวนั้น; derived artifact ไม่เข้า subject_digest, ไม่ export ผ่าน package/export keys)

**Visibility contract:** มองเห็นได้ก็ต่อเมื่อ `(source_file, file_rev, apply_id)` ตรง registry `zaapi_kb_files` triple — staged/orphan/CAS-loser rows ไม่มีทางหลุดมา

**Fields (manual docs):** `kind:"manual"`, `source_id`/`source_name`, `manual_edit:true` (importer ไม่ทับ), `unscoped`/`accounts` (scope check เหมือน file rows)

**Access:** เขียน `kb_zaapi_files.apply_import`/`rollback_import`/`sweep_expired`/`set_file_enabled`(registry เท่านั้น); อ่าน `zaapi_search`, `search_qa`, `get_general_faq`, `zaapi_kb_evidence`, Admin `api/zaapi-kb?mode=docs&source_file`

### 5.10a `zaapi_kb_files_sources` — original source snapshots

ชื่อ collection คำนวณจาก `<ADMIN_MONGO_COLLECTION_ZAAPI_KB_FILES>_sources` (default `zaapi_kb_files_sources`). หนึ่ง document ต่อ import attempt: `_id`=`apply_id`, `source_file`, `file_rev`, `apply_id`, `file_sha256`, `data` (BSON binary), `expire_at` (staged/retired). ใช้ revision triple จาก registry เดียวกับ rows; ไม่มี active flag ซ้ำ. Source write ต้องสำเร็จก่อน CAS; conflict/failed attempt ลบเฉพาะของตน. Rollback/sweep ใช้ grace เดียวกับ rows และ sweep ไม่ลบ active/disabled triples. ไม่มี TTL index ที่ข้าม registry protection. เอกสารเก่าไม่มี snapshot → original export คืน None; ไม่ปลอม reconstructed bytes เป็นต้นฉบับ. Source bytes ไม่อยู่ใน `zaapi_kb` จึงไม่หลุดสู่ search หรือ Admin row serializer; generated export ยังรองรับ legacy rows. Source snapshot มี BSON document size limit; insert เกิน limit fail ก่อน publish. เพิ่ม `metadata` ต่อ attempt เพื่อคง source/scope/types/provenance. Portable source package เป็น JSON UTF-8 (`format=zaapi-kb-source`, `version=1`, `filename`, `source_sha256`, `source_b64`, `metadata`, positional `rows`, `integrity_sha256` ของ canonical payload); row snapshot เก็บ fields/text/manual edits/types แต่ต้องตรง source cell/row provenance. Metadata เพิ่ม subject_bindings; rows ไม่เป็น authority ของ proof ที่ส่งมาเอง — import re-derive subject_refs/digest ผ่าน owner เดิมหลัง restore raw/manual fields. Package เก่าที่ไม่มีหรือให้ null subject_bindings ต้อง clear identity ของปลายทาง ไม่ inherit. Import ตรวจ SHA/current shop pairs แล้วใช้ preview/apply owner เดิม; checksum ไม่ใช่ signature/authentication. ไม่ใช่ Mongo dump และไม่เปิดรับ legacy scope ว่างเป็น global; ต้อง map/re-import ก่อน.

### 5.11 `zaapi_kb_files` — registry (visibility owner)

**Fields:** `_id`=filename (compatibility binding) · `source_id` (validated source identity, unique partial index เฉพาะ string; rename/reassignment ต้อง review) · `shop_scopes[]` (`key=platform\|shop_id`, `platform`, `shop_id`, `shopname`; []=unserved, None/missing=legacy arrays) · `mapping_sha256`/`source_snapshot_sha256` (validation provenance; clear เมื่อเปลี่ยน bytes โดยไม่ revalidate) · `active_rev`+`active_apply` (published triple) · `prev_rev`/`prev_apply`/`prev_row_count`/`prev_metadata` (rollback rows+scope/type/hash/provenance พร้อมกัน; strict→unverified legacy reject) · `disabled_rev`/`disabled_apply` · `accounts[]`/`platforms[]` (legacy scope/display เท่านั้นเมื่อมี explicit pairs) · `content_type`/`sheet_types` · `subject_bindings` (sheet→exactly one of `columns:[{column_index,header}]`, `refs:[string]`, `rows:{global row_index string:[refs]}`; TXT sheet key `-`; unknown/{} remains unbound) · `file_sha256` · `imported_by`/`updated_at`

**Access:** เขียน apply/rollback/toggle; อ่าน `zaapi_search`/`_visible_pairs`/`list_files`/`file_kb_ready`

### 5.12 `zaapi_kb_import_log` — audit

`{op: apply|rollback|sweep|toggle, file, rev_from?, rev_to?, status, admin, enabled?, at}` — อ่านผ่าน `GET /zaapi-kb/import-log`

### 5.13 `zaapi_kb_mappings` — admin mapping ต่อไฟล์ (หน้า /zaapi-kb-mapping)

`_id`=filename · `accounts[]` · `platforms[]` (lowercase, ว่าง=ทุก platform) · `content_type` · `sheet_types{}` · `mapped_by`/`mapped_at` — ใช้โดย `docs/zaapi/script/k2_bulk_apply.py` ตอน bulk apply (อ่านจาก Mongo เมื่อไม่ส่ง --mapping)

### 5.14 `zaapi_kb_raw_sources` / `zaapi_kb_records` / `zaapi_kb_embedding_generations` — dormant canonical path

Task 3/4 canonical artifacts — **ไม่ถูก runtime อ่าน** (file-serving เป็น production path; เก็บไว้ rollback/cleanup เฟสถัดไป)

## 6. Collection ที่ประกาศแต่ยังไม่ใช้

| Collection | สถานะ | หมายเหตุ |
|------------|-------|---------|
| `auth_tokens` | legacy | ประกาศใน COLLECTIONS + มี index แต่ไม่มี service/route ใช้ |
| `guardrails` | legacy | ประกาศแต่ไม่มี service ใช้ |
| `pushevents` | legacy | ประกาศแต่ไม่มี service ใช้ |
| `requestlogs` | legacy | ประกาศแต่ไม่มี service ใช้ |

**แนะนำ:** ตรวจสอบว่าจะใช้ใน phase ถัดไปหรือลบออกจาก COLLECTIONS

---

## 7. Local files (ไม่ใช่ Mongo)

ส่วนหนึ่งของ data pipeline เป็นไฟล์ local ใน `exports/` (Docker copy เข้า image)

| ไฟล์ | สร้างโดย | ใช้โดย |
|------|---------|--------|
| `exports/ShpProducts.export.json` | `scripts/export_mongo.py` (dump จาก dbWallet) | build scripts ทั้งหมด (offline snapshot) |
| `exports/product_embeddings.npz` | `scripts/build_embeddings.py` (default mode — products จาก export) | `product_store.py` vector search (mtime auto-reload) |
| `exports/unit_embeddings.npz` | `scripts/build_embeddings.py --units` (embed `search_text` จาก `sellable_units.jsonl`) | `units.py` vector search (mtime auto-reload) |
| `exports/qa_embeddings.npz` | `scripts/build_embeddings.py --qa` (embed `topic \| q` จาก `kb_qa` ใน admin DB) | `knowledge_base.py` `search_qa`/`_qa_vectors` (flag `USE_QA_KB`, mtime auto-reload) |
| `exports/sellable_units.jsonl` | `scripts/build_sellable_units.py` (จาก export + `_shopee_stock`) | `import_sellable_units.py` → Mongo |
| `exports/image_texts.jsonl` | `scripts/build_image_texts.py` (Gemini vision batch) | `import_image_texts.py` → Mongo |
| `exports/typo_dict.json` | `scripts/build_typo_dict.py` (คำจริงจาก catalog) | `route_context.py` `normalize_message` |
| `device_specs_data.py` | curated module (ไม่ใช่ไฟล์ data — เป็น dict `DEVICE_SPECS` ในโค้ด) | `device_compat.py` (compatibility engine) |
| `exports/gen/` | R1 generation dirs (per-gid `sellable_units_*`/`image_texts_*` + pointer) | active pipeline — ห้ามลบ |
| `exports/zaapi_kb_gen/` | Zaapi KB generation artifacts | active |
| `exports/logs/` | log เก่า (uvicorn_*, image_texts_run_*, rebuild_*, refresh_*) | **ไม่ใช้แล้ว** — เก็บเป็นประวัติ (exports/ ทั้งโฟลเดอร์ gitignored) |

> ทุก npz/jsonl เป็น **derived artifacts** — สร้างใหม่ได้จาก source; `product_embeddings.npz` เคยถูกเรียกผิดว่า description embeddings (ดู `docs/plans/active/2026-11-09-r1-phase4b-refresh-runbook.md`)

---

## 8. Access Matrix รวม

### 8.1 Admin DB (Next.js ผ่าน `COLLECTIONS`)

| Collection | Read หลัก | Write หลัก | Update หลัก | Delete | หน้าที่เข้าถึง |
|------------|----------|-----------|------------|--------|---------------|
| `admins` | authService | authService (SSO), `seed-superadmin.mjs` | authService | authService (soft) | users, team, tickets, botworker, ... |
| `sessions` | authService | authService | authService | (revoke) | ทุกหน้า (middleware) |
| `knowledge_base` | knowledgeBaseService, Python (fallback) | knowledgeBaseService | knowledgeBaseService | knowledgeBaseService (soft) | knowledge, shops, Python bot (legacy fallback) |
| `tickets` | ticketService | ticketService | ticketService | ticketService (soft) | stats/dashboard |
| `admin_logs` | adminLogService | ทุก service (audit), `cleanup-test-artifacts.ts` (read) | — | — | logs, analytics |
| `conversations` | conversationService, หลาย route, Python `replay_compare.py` | conversationService, sellcenter dump | conversationService, statusConversationService, `/labels` | — | tickets, botworker, shadow-inbox, ... — **`status`/`assigned_to`/`closed_at` = dump display fields เท่านั้น ไม่ใช่ ownership authority (Phase 2B.1)** |
| `messages` | messageService, bot worker, liveAssignmentService, Python `replay_compare.py` | messageService, sellcenter dump | botWorkerService (image_desc cache) | — | tickets, botworker, shadow-inbox |
| `shops` | shopService | shopService, `sync-shops.ts`, data writer | shopService | — | shops, config, workflows, triggers, ... |
| `customers` | customerService | customerService (data writer) | customerService | — | contacts |
| `triggers` | triggerService, Python `replay_compare.py` | triggerService | triggerService | triggerService (soft) | triggers, shops, bot worker |
| `shadow_replies` | shadowReplyService, adminKpiService, messageService | shadowReplyService, bot worker | shadowReplyService | shadowReplyService (soft), `clear-shadow-replies.ts` | shadow-inbox, botworker, replay-compare |
| `chat_annotations` | chatAnnotationService | chatAnnotationService | chatAnnotationService | chatAnnotationService (soft) | shadow-inbox, test-assignment |
| `quick_replies` | quickReplyService | quickReplyService | quickReplyService | quickReplyService (soft) | quick-replies, test-chat |
| `close_history` | closeHistoryService | closeHistoryService | closeHistoryService | — | tickets, botworker |
| `chat_accept_sessions` | chatAcceptService | chatAcceptService | chatAcceptService | — | team, tickets, analytics |
| `chat_processing` | botWorkerService | botWorkerService | — | — | (internal — idempotency) |
| `shop_personas` | personaService, Python `persona.py` | personaService | personaService | personaService (soft) | persona, shops, Python bot |
| `shop_settings` | shopSettingsService, Python `app.py` | shopSettingsService | shopSettingsService | shopSettingsService (soft) | shop-settings, Python bot |
| `system_configs` | systemConfigService, rolePermissionService, llmConfigService, Python `llm.py`/`web_search.py` | systemConfigService, rolePermissionService, llmConfigService | เหมือน write | — | config, admin-config, roles, llm, Python bot |
| `assignment_configs` | assignmentService | assignmentService | assignmentService | — | team, bot worker |
| `assignment_cursors` | assignmentService | assignmentService | assignmentService | — | (internal) |
| `shop_team_assignments` | assignmentService | assignmentService | assignmentService | assignmentService | team |
| `platform_team_assignments` | assignmentService | assignmentService | assignmentService | assignmentService | team |
| `status_conversation` | statusConversationService, botCallService (`ticket_state`), admin conversation routes (list/`[id]`/send/assign — status+assigned_to filter prefetch), team route (workload+counts), stats routes (`live`/`dashboard`/`admin-activity`/`performance` ownership metrics), workflowEngine (prod conditions+assign_ticket), assignmentService, handoffService | statusConversationService | statusConversationService | `/admin/maintenance/clear-status` | tickets (จริง), mutation routes |
| `test_status_conversation` | testStatusConversationService, bot-handoff route | testStatusConversationService | testStatusConversationService | clearTestSource | botworker, shadow-inbox, test-assignment |
| `test_chat_sessions` | Python `test_chat_api.py`, Next.js routes | Python `test_chat_api.py`, `shadow_openrouter.py` | Python, Next.js (bot_claim_info) | Python, `/admin/maintenance/soft-delete-all` | test-chat |
| `test_chat_ratings` | testChatRatingService, adminKpiService | testChatRatingService (upsert) | testChatRatingService | `/admin/maintenance/soft-delete-all` | test-chat, admin-chat-result |
| `test_assignment` | testAssignmentService, liveAssignmentService, adminKpiService | testAssignmentService, `push_unit_reg_to_admin.py` | testAssignmentService | softDelete/restore | test-assignment, replay-compare, live-assignment, admin-chat-result |
| `buffer_messages` | bufferService | bufferService | — | bufferService | (internal), test-chat |
| `test_chat_uploads` | route | route (upload) | — | — | test-chat |
| `workflows` | workflowService, `cleanup-test-artifacts.ts` | workflowService | workflowService | workflowService (soft/restore) | workflows, shops, bot worker |
| `workflow_runs` | workflowEngine | workflowEngine | workflowEngine | — | (internal) |

### 8.2 Admin DB (Python-owned — ไม่อยู่ใน `COLLECTIONS`)

| Collection | Read | Write | หมายเหตุ |
|------------|------|-------|---------|
| `conversation_products` | Python bot runtime | Python bot runtime | product/order timeline + claim_state |
| `test_chat_logs` | Python `/test-chat/logs` | Python `test_chat_api.py` | audit log test chat |
| `image_texts` | `build_image_texts*.py`, `import_image_texts.py` (scripts only) | `build_image_texts*.py` | OCR processing cache — **runtime readers = 0 (Phase 4B)** |
| `sellable_units_<gid>` | `units.py` (snapshot) | `import_sellable_units.py` | unit index ของ generation (flag `USE_UNIT_INDEX`) — base coll เลิก publish |
| `image_texts_<gid>` | `units.py`, `product_store.py` (snapshot) | `import_image_texts.py` | published OCR evidence ของ generation |
| `sellable_units_meta` | `generation_pointer.py` | `publish_generation.py` | active-generation pointer (CAS) |
| `kb_products` | `knowledge_base.py`, `units.py` | `import_adminbase.py` | KB product spec/comparison |
| `kb_qa` | `knowledge_base.py`, `build_embeddings.py` | `import_adminbase.py` | KB QA + general_faq |
| `kb_raw` | — | `import_adminbase.py` | audit trail (ไม่มี reader) |

### 8.3 External DBs (read-only — ห้ามเขียน)

| Collection | DB/env | Read โดย |
|------------|--------|----------|
| `ShpProducts` | `MONGO_*` (dbWallet) | Python `product_store`/`units`/`knowledge_base`/`app.py`/`chat_v2`/`chatbotv3`, Next.js `productService` (`GET /api/products/[platform]/[itemId]` details via projection) + `systemConfigService` (ReadOnlyCollection), test/replay scripts |
| `TiksProduct` | `TIKTOK_PRODUCTS_COLLECTION` (dbWallet) | Next.js `productService` |
| `OpenLazadaProducts` | `LAZADA_PRODUCTS_COLLECTION` (dbWallet) | Next.js `productService` |
| `ShpOrders` | `ORDER_*` | Python `order_store.py`, Next.js `/admin/conversations/[id]/orders` |
| `itStock.Products` | `STOCK_URI`/`STOCK_DB` | Python `product_store.py` (cert search) |

### 8.4 Declared-but-unused (ยังไม่มี service/route ใช้)

`auth_tokens`, `guardrails`, `pushevents`, `requestlogs` — มีใน `COLLECTIONS` + สร้าง index แต่ไม่มี caller

---

## อ้างอิงไฟล์หลัก

| ไฟล์ | หน้าที่ |
|------|---------|
| `ChatAdminWeb/src/backend/lib/config.ts` | Collection names + env config (48 keys) |
| `ChatAdminWeb/src/backend/db/mongoClient.ts` | MongoDB connection + COLLECTIONS + ensureIndexes |
| `ChatAdminWeb/src/backend/db/dbWalletClient.ts` | Read-only product DB (ReadOnlyCollection) |
| `ChatAdminWeb/src/backend/service/*.ts` | 34 services (แต่ละ service มี interface ของ doc) |
| `ChatAdminWeb/src/app/api/admin/conversations/[conversationId]/orders/route.ts` | Order DB read (Next.js) |
| `ChatAdminWeb/scripts/bot-worker.ts` | poll messages → buffer → trigger/workflow → bot → shadow_replies |
| `ChatAdminWeb/scripts/sync-shops.ts` | aggregate `conversations_shp` → upsert `shops` |
| `chatbot/shopeechat/product_store.py` | Product DB (read-only) + stock DB `itStock.Products` (cert) |
| `chatbot/shopeechat/units.py` | `sellable_units` unit index + `unit_embeddings.npz` |
| `chatbot/shopeechat/order_store.py` | Order DB (read-only) |
| `chatbot/shopeechat/knowledge_base.py` | `kb_products`/`kb_qa` + legacy `knowledge_base` fallback + admin client builder |
| `chatbot/shopeechat/persona.py` | `shop_personas` (admin DB, read-only) |
| `chatbot/shopeechat/llm.py` | `system_configs.llm_config` (admin DB, read-only, TTL 10s) |
| `chatbot/shopeechat/conversation_products.py` | `conversation_products` (admin DB, read/write) |
| `chatbot/shopeechat/test_chat_api.py` | `test_chat_sessions` + `test_chat_logs` (admin DB, CRUD) |
| `chatbot/shopeechat/app.py` | `/chat` entry — อ่าน `shop_settings`, `ShpProducts`, `conversation_products` |
| `chatbot/shopeechat/scripts/import_*.py` | import `image_texts`/`sellable_units` เข้า admin DB |
| `chatbot/shopeechat/scripts/build_*.py` | build exports (`sellable_units.jsonl`, `image_texts.jsonl`, `*_embeddings.npz`) |
| `docs/adminbase/script/import_adminbase.py` | import `kb_products`/`kb_qa`/`kb_raw` จาก `docs/adminbase/*.xlsx` |
| `chatbot/frontendScript/replay_compare.py` | replay engine — อ่าน `conversations_shp`/`messages_shp`/`triggers`/`ShpProducts` |
| `chatbot/testscript/shadow_openrouter.py` | shadow test — เขียน `test_chat_sessions` (source=script_test) |
| `docs/test/tools/push_unit_reg_to_admin.py` | เขียน `test_assignment` (unit regression) |
