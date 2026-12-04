export const KNOWLEDGE_TABLES = {
  bot_faqs: {
    label: "คำถามที่พบบ่อย",
    required: ["model_name", "question", "answer", "source"],
    optional: [],
    search: ["model_name", "question", "answer"],
  },
  bot_products: {
    label: "สินค้า",
    required: ["name", "description", "source"],
    optional: ["category", "item_ids", "brand", "brand_source"],
    search: ["name", "description", "category", "brand"],
  },
} as const;

export type KnowledgeTable = keyof typeof KNOWLEDGE_TABLES;
export type KnowledgeRow = Record<string, string | (string | null)[] | number | null>;
export const KNOWLEDGE_PAGE_SIZES = [50, 100, 200, 500, 1000] as const;
export type KnowledgePageSize = (typeof KNOWLEDGE_PAGE_SIZES)[number];
export const KNOWLEDGE_PAGE_SIZE = KNOWLEDGE_PAGE_SIZES[0];
export const KNOWLEDGE_CELL_LIMIT = 10_240;
export const KNOWLEDGE_CELL_PREVIEW = 160;

export type KnowledgeListRow = KnowledgeRow & { truncated_fields?: string[] };

export function isKnowledgeTable(value: unknown): value is KnowledgeTable {
  return typeof value === "string" && Object.hasOwn(KNOWLEDGE_TABLES, value);
}

export function knowledgeColumns(table: KnowledgeTable): string[] {
  const { required, optional } = KNOWLEDGE_TABLES[table];
  return ["id", "source_index", ...required, ...optional];
}

export function knowledgeGridColumns(table: KnowledgeTable): string[] {
  return table === "bot_products"
    ? ["id", "source_index", "name", "brand", "category", "description", "shop_name", "platform_name", "item_ids", "source", "brand_source"]
    : ["id", "source_index", "model_name", "question", "answer", "shop_name", "platform_name", "source"];
}

export function isEditableKnowledgeColumn(table: KnowledgeTable, value: unknown): value is string {
  return typeof value === "string" && knowledgeColumns(table).slice(2).includes(value);
}

export const READONLY_PUBLIC_TABLES = {
  platform_shipping_methods: {
    keys: ["p_id", "method_code"],
    columns: ["p_id", "method_code", "display_name_th", "display_order", "dispatch_rule_th",
      "same_day_order_window_start", "same_day_order_cutoff", "same_day_promise_rule_th", "after_cutoff_rule_th",
      "service_availability_rule_th", "fulfillment_note_th", "metro_min_days", "metro_max_days", "province_min_days",
      "province_max_days", "remote_extra_min_days", "remote_extra_max_days", "campaign_extra_min_days",
      "campaign_extra_max_days", "transit_day_basis"],
  },
  platform_shipping_policies: {
    keys: ["p_id"],
    columns: ["p_id", "dispatch_business_days_only", "excluded_weekdays", "excluded_holiday_types",
      "business_day_rule_th", "raw_data"],
  },
  platforms: { keys: ["p_id"], columns: ["p_id", "code", "name"] },
  shop_files: { keys: ["f_id"], columns: ["f_id", "file_name", "s_id", "shop_id", "created_at"] },
  shopnames: { keys: ["s_id"], columns: ["s_id", "p_id", "shop_id", "shop_name", "code_81", "status", "synced_at"] },
} as const;

export type ReadonlyPublicTable = keyof typeof READONLY_PUBLIC_TABLES;
export type SupabasePublicTable = KnowledgeTable | ReadonlyPublicTable;

export function isSupabasePublicTable(value: unknown): value is SupabasePublicTable {
  return typeof value === "string" && (isKnowledgeTable(value) || Object.hasOwn(READONLY_PUBLIC_TABLES, value));
}

export function publicGridColumns(table: SupabasePublicTable): readonly string[] {
  return isKnowledgeTable(table) ? knowledgeGridColumns(table) : READONLY_PUBLIC_TABLES[table].columns;
}
