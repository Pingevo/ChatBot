/**
 * statsRange — canonical time-window contract เดียวของ analytics pages (R5).
 * semantics ตรงกับ UnifiedDateRangePicker label:
 *   daily="วันนี้" 00:00→now · weekly="7 วันล่าสุด" · monthly=ต้นเดือน→now
 *   yearly=ต้นปี→now · all=null bounds · custom=local-midnight parse "YYYY-MM-DD"
 * ทุกช่วงใช้ Asia/Bangkok
 */
export type StatsRange = { start: Date | null; end: Date | null };

const BANGKOK_OFFSET_MS = 7 * 3600000;
const localCalendar = (date: Date) => new Date(+date + BANGKOK_OFFSET_MS);
const bangkokMidnight = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d) - BANGKOK_OFFSET_MS);

export function getStatsBounds(range: string): StatsRange {
  const now = new Date();
  if (range === "all") return { start: null, end: null };
  const local = localCalendar(now);
  const year = local.getUTCFullYear();
  const month = range === "yearly" ? 0 : local.getUTCMonth();
  const day = range === "yearly" || range === "monthly" ? 1 : local.getUTCDate() - (range === "weekly" ? 6 : 0);
  return { start: bangkokMidnight(year, month, day), end: now };
}

export function parseStatsRange(
  range: string,
  customStart: string | null,
  customEnd: string | null,
): StatsRange {
  if (customStart) {
    const [sy, sm, sd] = customStart.split("-").map(Number);
    const [ey, em, ed] = customEnd
      ? customEnd.split("-").map(Number)
      : [sy, sm, sd];
    return {
      start: bangkokMidnight(sy, sm - 1, sd),
      end: bangkokMidnight(ey, em - 1, ed + 1),
    };
  }
  return getStatsBounds(range);
}

// ── chart series contract ──
// slots/keyOf derive จาก bounds จริง (ไม่ใช่ชื่อ range) — แก้ bug custom range
// หลุดไป bucket ผิด + daily 1 วัน / weekly 7 วัน / custom N วัน อัตโนมัติ
export type StatsGrain = "day" | "month" | "year";
export interface StatsSlot { key: string; label: string }
export interface StatsSeries {
  grain: StatsGrain;
  slots: StatsSlot[]; // all → [] (route เติมจาก data years)
  keyOf: (d: Date) => string; // bucket key เดียวกับ slot.key
}

export function statsSeries(range: string, start: Date | null, end: Date | null): StatsSeries {
  if (!start || !end) {
    return { grain: "year", slots: [], keyOf: (d) => `${localCalendar(d).getUTCFullYear()}` };
  }
  start = localCalendar(start);
  end = localCalendar(new Date(+end - 1));
  // monthly/yearly = full-period slots (เดือนเต็ม/ปีเต็ม — วัน/เดือนอนาคต = 0)
  if (range === "monthly") {
    const dim = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
    const slots: StatsSlot[] = [];
    for (let i = 1; i <= dim; i++) {
      slots.push({ key: `${start.getUTCFullYear()}-${start.getUTCMonth() + 1}-${i}`, label: String(i) });
    }
    return {
      grain: "day", slots,
      keyOf: (x) => `${localCalendar(x).getUTCFullYear()}-${localCalendar(x).getUTCMonth() + 1}-${localCalendar(x).getUTCDate()}`,
    };
  }
  if (range === "yearly") {
    const slots: StatsSlot[] = [];
    for (let i = 0; i < 12; i++) {
      const m = new Date(Date.UTC(start.getUTCFullYear(), i, 1));
      slots.push({ key: `${m.getUTCFullYear()}-${i + 1}`, label: m.toLocaleDateString("th-TH", { timeZone: "UTC", month: "short" }) });
    }
    return {
      grain: "month", slots,
      keyOf: (x) => `${localCalendar(x).getUTCFullYear()}-${localCalendar(x).getUTCMonth() + 1}`,
    };
  }
  const spanDays = (end.getTime() - start.getTime()) / 86_400_000;
  if (spanDays <= 62) {
    const slots: StatsSlot[] = [];
    const small = spanDays <= 8;
    const d = new Date(start); d.setUTCHours(0, 0, 0, 0);
    const last = new Date(end); last.setUTCHours(0, 0, 0, 0);
    while (d <= last) {
      const label = small
        ? d.toLocaleDateString("th-TH", { timeZone: "UTC", weekday: "short", day: "numeric" })
        : d.toLocaleDateString("th-TH", { day: "numeric", timeZone: "UTC", month: "short" });
      slots.push({ key: `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`, label });
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return {
      grain: "day", slots,
      keyOf: (x) => `${localCalendar(x).getUTCFullYear()}-${localCalendar(x).getUTCMonth() + 1}-${localCalendar(x).getUTCDate()}`,
    };
  }
  // month grain (>62 วัน หรือ yearly)
  const slots: StatsSlot[] = [];
  const sameYear = start.getUTCFullYear() === end.getUTCFullYear();
  const m = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  const lastM = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
  while (m <= lastM) {
    slots.push({
      key: `${m.getUTCFullYear()}-${m.getUTCMonth() + 1}`,
      label: m.toLocaleDateString("th-TH", sameYear ? { timeZone: "UTC", month: "short" } : { timeZone: "UTC", month: "short", year: "2-digit" }),
    });
    m.setUTCMonth(m.getUTCMonth() + 1);
  }
  return {
    grain: "month", slots,
    keyOf: (x) => `${localCalendar(x).getUTCFullYear()}-${localCalendar(x).getUTCMonth() + 1}`,
  };
}

// ── Mongo $group helpers — Bangkok timezone (contract เดียวกับ dashboard) ──
export function statsBucketId(field: string, grain: StatsGrain): Record<string, unknown> {
  const tz = "Asia/Bangkok";
  if (grain === "day") return {
    y: { $year: { date: field, timezone: tz } },
    m: { $month: { date: field, timezone: tz } },
    d: { $dayOfMonth: { date: field, timezone: tz } },
  };
  if (grain === "month") return {
    y: { $year: { date: field, timezone: tz } },
    m: { $month: { date: field, timezone: tz } },
  };
  return { y: { $year: { date: field, timezone: tz } } };
}

export function statsAggKey(id: { y?: number; m?: number; d?: number }, grain: StatsGrain): string {
  if (grain === "day") return `${id.y}-${id.m}-${id.d}`;
  if (grain === "month") return `${id.y}-${id.m}`;
  return `${id.y}`;
}

// ── display labels ──
function fmtDay(d: Date): string {
  return d.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", day: "2-digit", month: "short" });
}

export function statsRangeLabel(
  range: string, start: Date | null, end: Date | null, slotCount: number,
): string {
  if (!start || !end) return "ทั้งหมด";
  if (range === "monthly") {
    return start.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", month: "long", year: "numeric" });
  }
  if (range === "yearly") return `${localCalendar(start).getUTCFullYear() + 543}`;
  if (slotCount <= 1) return `${fmtDay(start)}, ${localCalendar(start).getUTCFullYear() + 543}`;
  return `${fmtDay(start)} - ${fmtDay(new Date(+end - 1))}, ${localCalendar(new Date(+end - 1)).getUTCFullYear() + 543}`;
}

export function statsCompareLabel(range: string): string {
  switch (range) {
    case "daily": return "เมื่อวาน";
    case "weekly": return "7 วันที่แล้ว";
    case "monthly": return "เดือนที่แล้ว";
    case "yearly": return "ปีที่แล้ว";
    case "all": return "ทั้งหมด";
    default: return "ช่วงก่อนหน้า";
  }
}
