import { NextRequest } from "next/server";
import { requireAuth } from "@/backend/middleware/authorize";
import { json, error } from "@/backend/lib/http";
import { auth } from "@/backend/service/authService";
import { findAdminForItimeUser, getItimeSchedule } from "@/backend/service/itimeScheduleService";
import { ITIME_TEAM_DEPARTMENTS } from "@/lib/teamDepartments";
import { getSystemConfig } from "@/backend/service/systemConfigService";

export async function GET(req: NextRequest) {
  const r = await requireAuth(req);
  if (!r.ok) return r.response;
  const month = new URL(req.url).searchParams.get("month") || "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return error("month must be YYYY-MM", 400);
  const [year, monthNumber] = month.split("-").map(Number);
  const from = `${month}-01`;
  const to = `${month}-${String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, "0")}`;
  const result = await getItimeSchedule(from, to);
  if (!result) return json({ available: false, users: [] }, 503);
  const [allAdmins, config] = await Promise.all([auth.listAdmins(), getSystemConfig()]);
  const admins = allAdmins.filter((admin) => admin.active);
  const users = result.data.users.map((user) => {
    const admin = findAdminForItimeUser(admins, user);
    return admin ? { ...user, chat_admin_id: admin.admin_id } : user;
  });
  return json({
    available: true,
    stale: result.stale,
    loaded_at: new Date(result.loadedAt).toISOString(),
    ...result.data,
    departments: [...ITIME_TEAM_DEPARTMENTS],
    business_hours: {
      start: config.business_hours_start,
      end: config.business_hours_end,
      ot_gap_minutes: config.ot_gap_minutes,
    },
    users,
  });
}
