// Persona service — per-shop bot persona (admin ตั้งชื่อตัวแทนบอทของแต่ละร้าน)
//
// Schema:
//   persona_id, shopname, platform, bot_name, enabled, notes?,
//   optional PersonaStyle for V4, created_at, updated_at, updated_by?
//
// Default behavior: ถ้าร้านไม่มี persona → chatbot ใช้ "ชื่อร้าน" แบบเดิม
// (ไม่ต้องสร้าง default persona ใน DB — chatbot จะ fallback เอง)
//
// ⚠️ ไม่มีการยิง Shopee/TikTok/Lazada API — เก็บใน MongoDB ของเราเท่านั้น
import { Document } from "mongodb";
import { getCollection, COLLECTIONS } from "../db/mongoClient";
import { logAdminEvent } from "./adminLogService";
import { safeRegexSearch } from "../lib/regexEscape";

import type { PersonaStyle } from "@/lib/personaStyle";

export type PersonaPlatform = "shopee" | "tiktok" | "lazada";

export interface ShopPersonaDoc extends Document, Partial<PersonaStyle> {
  persona_id: string;
  shopname: string; // เช่น "IMILabThailand" — ใช้ shopname เป็น key (ตรงกับที่ chatbot ใช้ใน /chat)
  platform: PersonaPlatform;
  bot_name: string; // เช่น "พิม" / "น้ำหวาน" / "มะยม"
  enabled: boolean;
  notes?: string;
  created_at: Date;
  updated_at: Date;
  updated_by?: string; // admin_id ที่แก้ล่าสุด
  // Soft delete (ตามที่ user ยืนยัน — ไม่ hard delete)
  is_deleted?: boolean;
  deleted_at?: Date | null;
  deleted_by?: string;
}

function genId(): string {
  return `persona_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// listPersonas — ดู persona ทั้งหมด (กรองตาม platform หรือคำค้นได้)
// ไม่แสดง persona ที่ถูก soft delete (is_deleted=true)
export async function listPersonas(opts: {
  platform?: PersonaPlatform;
  search?: string;
  enabledOnly?: boolean;
  limit?: number;
} = {}): Promise<ShopPersonaDoc[]> {
  const coll = await getCollection<ShopPersonaDoc>(COLLECTIONS.shopPersonas);
  const filter: Record<string, unknown> = { is_deleted: { $ne: true } };
  if (opts.platform) filter.platform = opts.platform;
  if (opts.enabledOnly) filter.enabled = true;
  if (opts.search) {
    // 🔒 escape regex
    const safeSearch = safeRegexSearch(opts.search);
    if (safeSearch) {
      filter.$or = [
        { shopname: { $regex: safeSearch, $options: "i" } },
        { bot_name: { $regex: safeSearch, $options: "i" } },
      ];
    }
  }
  return coll
    .find(filter)
    .sort({ shopname: 1, platform: 1 })
    .limit(opts.limit || 500)
    .toArray();
}

// getPersona — ดึง persona ของร้าน (ใช้ shopname + platform เป็น key)
// ใช้โดย chatbot proxy route เพื่อส่งให้ Python chatbot
// ไม่คืน persona ที่ถูก soft delete
export async function getPersona(
  shopname: string,
  platform: PersonaPlatform
): Promise<ShopPersonaDoc | null> {
  const coll = await getCollection<ShopPersonaDoc>(COLLECTIONS.shopPersonas);
  return coll.findOne({ shopname, platform, is_deleted: { $ne: true } });
}

export function parsePersonaStyle(body: Record<string, unknown>): Partial<PersonaStyle> | null {
  const { persona_text, friendliness, length, detail_level, voice } = body;
  if (persona_text !== undefined && (typeof persona_text !== "string" || persona_text.length > 2000)) return null;
  if (length !== undefined && length !== "short" && length !== "medium" && length !== "long") return null;
  if (voice !== undefined && voice !== "male" && voice !== "female") return null;

  const style: Partial<PersonaStyle> = {};
  if (typeof persona_text === "string") style.persona_text = persona_text.trim();
  if (length !== undefined) style.length = length;
  if (voice !== undefined) style.voice = voice;
  for (const [key, value] of [["friendliness", friendliness], ["detail_level", detail_level]] as const) {
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100) return null;
    style[key] = value;
  }
  return style;
}

// upsertPersona — สร้างหรืออัปเดต persona ของร้าน (1 ร้าน 1 platform = 1 persona)
// อัปเดตชื่อและค่าที่ส่งมา เก็บค่าบุคลิกที่ไม่ได้ส่งไว้
// กรอง persona ที่ถูก soft delete ออก (ถ้า soft-deleted แล้ว upsert จะสร้างใหม่แทน)
export async function upsertPersona(opts: {
  shopname: string;
  platform: PersonaPlatform;
  botName: string;
  enabled?: boolean;
  notes?: string;
  style?: Partial<PersonaStyle>;
  updatedBy: string;
}): Promise<ShopPersonaDoc> {
  const coll = await getCollection<ShopPersonaDoc>(COLLECTIONS.shopPersonas);
  const now = new Date();
  const botNameTrimmed = opts.botName.trim();
  if (!botNameTrimmed) throw new Error("bot_name ต้องไม่ว่าง");

  const existing = await coll.findOne({
    shopname: opts.shopname,
    platform: opts.platform,
    is_deleted: { $ne: true },
  });

  if (existing) {
    const after = {
      bot_name: botNameTrimmed,
      enabled: opts.enabled ?? existing.enabled ?? true,
      notes: opts.notes ?? existing.notes,
      ...opts.style,
    };
    const before = await coll.findOneAndUpdate(
      { persona_id: existing.persona_id, is_deleted: { $ne: true } },
      { $set: { ...after, updated_at: now, updated_by: opts.updatedBy } }
    );
    if (!before) throw new Error("Persona no longer exists");
    await logAdminEvent({
      action_type: "shop_persona.update",
      actor: opts.updatedBy,
      metadata: {
        persona_id: existing.persona_id,
        shopname: opts.shopname,
        platform: opts.platform,
        bot_name: botNameTrimmed,
        before: Object.fromEntries(Object.keys(after).map((key) => [key, before[key]])),
        after,
      },
    });
    return (await coll.findOne({ persona_id: existing.persona_id }))!;
  }

  // สร้างใหม่
  const doc: Omit<ShopPersonaDoc, "_id"> = {
    persona_id: genId(),
    shopname: opts.shopname,
    platform: opts.platform,
    bot_name: botNameTrimmed,
    enabled: opts.enabled ?? true,
    notes: opts.notes,
    ...opts.style,
    created_at: now,
    updated_at: now,
    updated_by: opts.updatedBy,
  };
  await coll.insertOne(doc as ShopPersonaDoc);
  await logAdminEvent({
    action_type: "shop_persona.create",
    actor: opts.updatedBy,
    metadata: {
      persona_id: doc.persona_id,
      shopname: opts.shopname,
      platform: opts.platform,
      bot_name: botNameTrimmed,
    },
  });
  return (await coll.findOne({ persona_id: doc.persona_id }))!;
}

// deletePersona — soft delete persona (ตามที่ user ยืนยัน)
// ตั้ง is_deleted=true + เก็บ deleted_at + deleted_by + log
// หลังลบ chatbot จะ fallback ไปใช้ "ชื่อร้าน" เดิมอัตโนมัติ
export async function deletePersona(
  personaId: string,
  deletedBy?: string
): Promise<boolean> {
  const coll = await getCollection<ShopPersonaDoc>(COLLECTIONS.shopPersonas);
  const existing = await coll.findOne({
    persona_id: personaId,
    is_deleted: { $ne: true },
  });
  if (!existing) return false;
  const result = await coll.updateOne(
    { persona_id: personaId },
    {
      $set: {
        is_deleted: true,
        deleted_at: new Date(),
        deleted_by: deletedBy,
        enabled: false, // ปิดใช้งานด้วย เผื่อ query เก่ายังไม่กรอง is_deleted
        updated_at: new Date(),
        updated_by: deletedBy,
      },
    }
  );
  if (result.modifiedCount > 0 && deletedBy) {
    await logAdminEvent({
      action_type: "shop_persona.delete",
      actor: deletedBy,
      metadata: {
        persona_id: personaId,
        shopname: existing.shopname,
        platform: existing.platform,
        bot_name: existing.bot_name,
      },
    });
  }
  return result.modifiedCount > 0;
}

// togglePersona — เปิด/ปิดใช้งาน persona (ปิด = กลับไปใช้ "ชื่อร้าน" เดิม)
// ไม่ toggle persona ที่ถูก soft delete
export async function togglePersona(
  personaId: string,
  enabled: boolean,
  updatedBy?: string
): Promise<boolean> {
  const coll = await getCollection<ShopPersonaDoc>(COLLECTIONS.shopPersonas);
  const before = await coll.findOneAndUpdate(
    { persona_id: personaId, is_deleted: { $ne: true } },
    { $set: { enabled, updated_at: new Date(), updated_by: updatedBy } }
  );
  if (before !== null && updatedBy) {
    await logAdminEvent({
      action_type: "shop_persona.toggle",
      actor: updatedBy,
      metadata: { persona_id: personaId, before: { enabled: before.enabled }, after: { enabled } },
    });
  }
  return before !== null;
}

export const personaService = {
  listPersonas,
  getPersona,
  upsertPersona,
  deletePersona,
  togglePersona,
};
