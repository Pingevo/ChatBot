import { auditMutation } from "@/backend/service/adminRequestAudit";
// PATCH /api/users/[adminId] — superadmin/dev updates an admin's profile (name, username, active, role)
// DELETE /api/users/[adminId] — soft delete (superadmin/dev only, admin target only)
// ⚠️ role assign rules (canAssignRole): dev→ทุก role, superadmin→ทุก role ยกเว้น dev, อื่นๆ→ห้าม
//    + ห้ามเปลี่ยน role ตัวเอง + เฉพาะ dev เปลี่ยน role ของ user ที่เป็น dev อยู่
// ⚠️ active toggle ทำได้เฉพาะ admin role เท่านั้น (ป้องกัน superadmin lockout superadmin คนอื่น)
import { NextRequest } from "next/server";
import { auth } from "@/backend/service/authService";
import { requireSuperadmin, canEditTarget, canAssignRole } from "@/backend/middleware/authorize";
import { getRolePermissions } from "@/backend/service/rolePermissionService";
import { json, error, readJson } from "@/backend/lib/http";
import { logAdminEvent } from "@/backend/service/adminLogService";

async function handlePATCH(
  req: NextRequest,
  { params }: { params: Promise<{ adminId: string }> }
) {
  const r = await requireSuperadmin(req);
  if (!r.ok) return r.response;

  const { adminId } = await params;
  const body = await readJson(req).catch(() => null);
  if (!body) return error("invalid JSON body", 400);

  const target = await auth.getAdminById(adminId);
  if (!target) return error("user not found", 404);

  // Profile edits (name, username, channels_access) — only for admin role targets
  const updates: { name?: string; username?: string; channels_access?: string[] } = {};

  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (name) updates.name = name;
  }
  if (body.username !== undefined) {
    const username = String(body.username).trim();
    if (username.length < 3) return error("username must be at least 3 characters", 400);
    const existing = await auth.getAdminByUsername(username);
    if (existing && existing.admin_id !== adminId) return error("username already taken", 409);
    updates.username = username;
  }
  if (body.channels_access !== undefined) {
    if (!Array.isArray(body.channels_access)) return error("channels_access must be an array", 400);
    updates.channels_access = body.channels_access;
  }

  // Profile updates only allowed for admin targets (not superadmin/dev)
  if (Object.keys(updates).length > 0) {
    if (!canEditTarget(r.ctx.admin, target)) {
      return error("cannot edit profile of this user", 403);
    }
    const ok = await auth.updateAdminProfile(adminId, updates);
    if (!ok) return error("failed to update", 500);
    await logAdminEvent({
      action_type: "user.update",
      actor: r.ctx.admin.admin_id,
      target_admin_id: adminId,
      metadata: { changes: updates },
    });
  }

  // Role assignment — dev:ทุก role / superadmin:ทุก role ยกเว้น dev / อื่นๆ:ห้าม (requireSuperadmin กันอยู่แล้ว)
  if (body.role !== undefined) {
    const newRole = String(body.role).trim();
    if (r.ctx.admin.admin_id === adminId)
      return error("cannot change your own role", 403);
    if (target.role === "dev" && r.ctx.admin.role !== "dev")
      return error("only dev can change a dev user's role", 403);
    if (!canAssignRole(r.ctx.admin.role, newRole))
      return error(`role '${r.ctx.admin.role}' cannot assign '${newRole}'`, 403);
    // ต้องเป็น role ที่มีจริงใน role_permissions
    try {
      const rp = await getRolePermissions();
      if (!rp.roles.some((x) => x.key === newRole))
        return error(`unknown role '${newRole}'`, 400);
    } catch {
      return error("cannot verify role list", 500);
    }
    if (newRole !== target.role) {
      const okUpd = await auth.updateAdminProfile(adminId, { role: newRole });
      if (!okUpd) return error("failed to update role", 500);
      await logAdminEvent({
        action_type: "user.assign_role",
        actor: r.ctx.admin.admin_id,
        target_admin_id: adminId,
        metadata: { from: target.role, to: newRole },
      });
    }
  }

  // Active toggle — 🔒 ใช้ canEditTarget เพื่อป้องกัน superadmin lockout superadmin/dev คนอื่น
  // อนุญาตเฉพาะ admin role target เท่านั้น (superadmin/dev ปิด/เปิด admin ได้ แต่ห้าม toggle กันเอง)
  if (body.active !== undefined) {
    if (!canEditTarget(r.ctx.admin, target)) {
      return error("cannot toggle active for this user — only admin role targets can be toggled", 403);
    }
    await auth.toggleAdminActive(adminId, Boolean(body.active));
    await logAdminEvent({
      action_type: "user.toggle_active",
      actor: r.ctx.admin.admin_id,
      target_admin_id: adminId,
      metadata: { active: Boolean(body.active), target_role: target.role },
    });
  }

  const updated = await auth.getAdminById(adminId);
  return json({ user: updated ? auth.safeAdmin(updated) : null });
}

// DELETE /api/users/[adminId] — soft delete (superadmin/dev only, admin target only)
async function handleDELETE(
  req: NextRequest,
  { params }: { params: Promise<{ adminId: string }> }
) {
  const r = await requireSuperadmin(req);
  if (!r.ok) return r.response;

  const { adminId } = await params;
  const target = await auth.getAdminById(adminId);
  if (!target) return error("user not found", 404);

  if (!canEditTarget(r.ctx.admin, target)) {
    return error("cannot delete this user — only admin role can be deleted", 403);
  }

  // Revoke all sessions before deletion
  await auth.revokeAllSessions(adminId);
  const ok = await auth.deleteAdmin(adminId, r.ctx.admin.admin_id);
  if (!ok) return error("failed to delete", 500);

  await logAdminEvent({
    action_type: "user.delete",
    actor: r.ctx.admin.admin_id,
    target_admin_id: adminId,
    metadata: { email: target.email, username: target.username },
  });

  return json({ message: "user deleted" });
}

export const PATCH = auditMutation("/api/users/[adminId]", handlePATCH);
export const DELETE = auditMutation("/api/users/[adminId]", handleDELETE);
