"use client";
import { useEffect, useState } from "react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { Loading } from "@/components/ui/Loading";
import { useAuth } from "@/lib/authStore";
import { canEdit } from "@/lib/roles";
import { api } from "@/lib/apiClient";
import { toast, useToastError } from "@/components/ui/Toast";
import { confirm } from "@/components/ui/ConfirmDialog";
import { adminBubbleTextColor } from "@/lib/bubbleColors";
import { CHAT_TEXT_SIZE_OPTIONS, normalizeChatTextSize, type ChatTextSize } from "@/lib/chatTextSize";
import { DEFAULT_NOTIFICATION_PREFERENCES, type NotificationPreferences } from "@/lib/types";
import { Shield, Bell, Save, CheckCircle2, Moon, Sun, Type, Link } from "lucide-react";

export default function SettingsPage() {
  const { user, fetchMe } = useAuth();
  const editable = canEdit(user);
  const { catchError } = useToastError();

  // Profile
  const [name, setName] = useState(user?.name ?? "");
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [themePreference, setThemePreference] = useState<"light" | "dark">(
    user?.theme_preference === "dark" ? "dark" : "light"
  );
  const [savingTheme, setSavingTheme] = useState(false);
  const [chatTextSize, setChatTextSize] = useState<ChatTextSize>(normalizeChatTextSize(user?.chat_text_size));
  const [savingChatTextSize, setSavingChatTextSize] = useState(false);

  useEffect(() => {
    setThemePreference(user?.theme_preference === "dark" ? "dark" : "light");
  }, [user?.admin_id, user?.theme_preference]);

  useEffect(() => {
    setChatTextSize(normalizeChatTextSize(user?.chat_text_size));
  }, [user?.admin_id, user?.chat_text_size]);

  // ⚡ Bubble color — สี bubble ของตัวเองในแชท
  const DEFAULT_BUBBLE_COLOR = "#560C0E";
  const PRESET_COLORS = [
    "#560C0E", // แดงเข้ม (default)
    "#0b2340", // navy
    "#11302e", // เขียวเข้มมาก
    "#4a0d4a", // ม่วงเข้ม
    "#0d4a2a", // เขียวเข้ม
    "#4a3b0d", // ทองเข้ม
    "#3b0d4a", // ม่วงน้ำเงิน
    "#4a0d0d", // แดงน้ำตาล
  ];
  const [bubbleColor, setBubbleColor] = useState(user?.bubble_color || DEFAULT_BUBBLE_COLOR);
  const [savingColor, setSavingColor] = useState(false);
  const [colorSaved, setColorSaved] = useState(false);

  const [notificationPreferences, setNotificationPreferences] = useState<NotificationPreferences>(
    user?.notification_preferences || DEFAULT_NOTIFICATION_PREFERENCES
  );
  const [savingNotifications, setSavingNotifications] = useState(false);
  const [clickableLinksEnabled, setClickableLinksEnabled] = useState(user?.clickable_links_enabled === true);
  const [savingClickableLinks, setSavingClickableLinks] = useState(false);

  useEffect(() => {
    setNotificationPreferences(user?.notification_preferences || DEFAULT_NOTIFICATION_PREFERENCES);
  }, [user?.admin_id, user?.notification_preferences?.newTicket, user?.notification_preferences?.handoff, user?.notification_preferences?.unanswered]);

  useEffect(() => {
    setClickableLinksEnabled(user?.clickable_links_enabled === true);
  }, [user?.admin_id, user?.clickable_links_enabled]);

  async function handleSaveProfile() {
    if (!name.trim() || name.trim() === (user?.name || "").trim()) return;
    const ok = await confirm.ask({
      title: "บันทึกโปรไฟล์?",
      message: "ยืนยันการเปลี่ยนชื่อของคุณ",
      confirmText: "บันทึก",
    });
    if (!ok) return;
    setSavingProfile(true);
    try {
      await api().patch("/profile", { name: name.trim() });
      await fetchMe?.();
      setProfileSaved(true);
      setTimeout(() => setProfileSaved(false), 2500);
      toast.success("บันทึกโปรไฟล์แล้ว");
    } catch (e: unknown) {
      catchError(e, "บันทึกไม่สำเร็จ");
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleThemeChange(nextTheme: "light" | "dark") {
    if (nextTheme === themePreference || savingTheme) return;
    const previousTheme = themePreference;
    setThemePreference(nextTheme);
    document.documentElement.dataset.theme = nextTheme;
    document.documentElement.style.colorScheme = nextTheme;
    setSavingTheme(true);
    try {
      await api().patch("/profile", { theme_preference: nextTheme });
      await fetchMe?.();
      toast.success(`บันทึกโหมด${nextTheme === "dark" ? "มืด" : "สว่าง"}แล้ว`);
    } catch (e: unknown) {
      setThemePreference(previousTheme);
      document.documentElement.dataset.theme = previousTheme;
      document.documentElement.style.colorScheme = previousTheme;
      catchError(e, "บันทึกโหมดไม่สำเร็จ");
    } finally {
      setSavingTheme(false);
    }
  }

  async function handleChatTextSizeChange(nextSize: ChatTextSize) {
    if (nextSize === chatTextSize || savingChatTextSize) return;
    const previousSize = chatTextSize;
    setChatTextSize(nextSize);
    document.documentElement.dataset.chatTextSize = nextSize;
    setSavingChatTextSize(true);
    try {
      await api().patch("/profile", { chat_text_size: nextSize });
      await fetchMe?.();
      toast.success("บันทึกขนาดข้อความแชทแล้ว");
    } catch (e: unknown) {
      setChatTextSize(previousSize);
      document.documentElement.dataset.chatTextSize = previousSize;
      catchError(e, "บันทึกขนาดข้อความไม่สำเร็จ");
    } finally {
      setSavingChatTextSize(false);
    }
  }

  // ⚡ บันทึกสี bubble
  async function handleSaveBubbleColor() {
    setSavingColor(true);
    try {
      await api().patch("/profile", { bubble_color: bubbleColor });
      await fetchMe?.();
      setColorSaved(true);
      setTimeout(() => setColorSaved(false), 2500);
      toast.success("บันทึกสีแชทแล้ว");
    } catch (e: unknown) {
      catchError(e, "บันทึกไม่สำเร็จ");
    } finally {
      setSavingColor(false);
    }
  }

  async function handleNotificationPreferenceChange(key: keyof NotificationPreferences) {
    if (savingNotifications) return;
    const previous = notificationPreferences;
    const next = { ...previous, [key]: !previous[key] };
    setNotificationPreferences(next);
    setSavingNotifications(true);
    try {
      await api().patch("/profile", { notification_preferences: next });
      await fetchMe?.();
      toast.success("บันทึกการแจ้งเตือนแล้ว");
    } catch (e: unknown) {
      setNotificationPreferences(previous);
      catchError(e, "บันทึกการแจ้งเตือนไม่สำเร็จ");
    } finally {
      setSavingNotifications(false);
    }
  }

  async function handleClickableLinksChange() {
    if (savingClickableLinks) return;
    const previous = clickableLinksEnabled;
    const next = !previous;
    setClickableLinksEnabled(next);
    setSavingClickableLinks(true);
    try {
      await api().patch("/profile", { clickable_links_enabled: next });
      await fetchMe?.();
      toast.success(next ? "เปิดการกดลิงก์ในแชทแล้ว" : "ปิดการกดลิงก์ในแชทแล้ว");
    } catch (e: unknown) {
      setClickableLinksEnabled(previous);
      catchError(e, "บันทึกการตั้งค่าลิงก์ไม่สำเร็จ");
    } finally {
      setSavingClickableLinks(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      {/* Page header */}
      <div className="px-4 sm:px-6 pt-6 pb-4 border-b border-border bg-surface">
        <h1 className="text-xl font-bold text-text">โปรไฟล์และการตั้งค่า</h1>
        <p className="text-sm text-text-muted mt-1">จัดการบัญชีและความปลอดภัยของคุณ</p>
      </div>

      <div className="p-4 sm:p-6 grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Profile */}
        <Card className="p-5">
          <div className="flex items-center gap-2 mb-4">
            <Shield size={18} className="text-deep-space" />
            <h3 className="font-semibold text-text">บัญชี</h3>
          </div>
          <div className="space-y-3">
            <div>
              <label className="block text-sm font-medium text-text mb-1.5">ชื่อ</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!editable}
                className="w-full h-11 px-3 rounded-lg border border-border bg-surface-2 text-text focus:outline-none focus:ring-2 focus:ring-brand/40 disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-text mb-1.5">อีเมล</label>
              <input
                value={user?.email ?? ""}
                disabled
                className="w-full h-11 px-3 rounded-lg border border-border bg-surface-2 text-text-muted"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-text mb-1.5">ชื่อผู้ใช้</label>
              <input
                value={user?.username ?? ""}
                disabled
                className="w-full h-11 px-3 rounded-lg border border-border bg-surface-2 text-text-muted"
              />
            </div>
            <div>
              <span className="block text-sm font-medium text-text mb-1.5">บทบาท</span>
              <Badge tone="deep">{user?.role ?? "admin"}</Badge>
            </div>
            <div className="profile-theme-control pt-3 border-t border-border" aria-busy={savingTheme}>
              <span className="block text-sm font-medium text-text">โหมดการแสดงผล</span>
              <p className="mt-1 mb-2 text-xs text-text-muted">บันทึกแยกตามบัญชีนี้และใช้กับทุกหน้า</p>
              <div className="profile-theme-options" role="group" aria-label="เลือกโหมดการแสดงผล">
                <button
                  type="button"
                  className={`profile-theme-option${themePreference === "light" ? " is-selected" : ""}`}
                  aria-pressed={themePreference === "light"}
                  disabled={savingTheme}
                  onClick={() => handleThemeChange("light")}
                >
                  <Sun size={16} aria-hidden="true" />
                  <span>สว่าง</span>
                </button>
                <button
                  type="button"
                  className={`profile-theme-option${themePreference === "dark" ? " is-selected" : ""}`}
                  aria-pressed={themePreference === "dark"}
                  disabled={savingTheme}
                  onClick={() => handleThemeChange("dark")}
                >
                  <Moon size={16} aria-hidden="true" />
                  <span>มืด</span>
                </button>
              </div>
              <span className="sr-only" aria-live="polite">{savingTheme ? "กำลังบันทึกโหมดการแสดงผล" : ""}</span>
            </div>
            <div className="profile-chat-size-control pt-3 border-t border-border" aria-busy={savingChatTextSize}>
              <div className="flex items-start gap-2">
                <Type size={16} className="mt-0.5 shrink-0 text-text-muted" aria-hidden="true" />
                <div className="min-w-0">
                  <span className="block text-sm font-medium text-text">ขนาดข้อความในแชท</span>
                  <p className="mt-1 mb-2 text-xs text-text-muted">บันทึกแยกตามบัญชีและใช้ได้ทุกอุปกรณ์</p>
                </div>
              </div>
              <div className="profile-chat-size-options" role="group" aria-label="เลือกขนาดข้อความในแชท">
                {CHAT_TEXT_SIZE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={`profile-chat-size-option${chatTextSize === option.value ? " is-selected" : ""}`}
                    aria-pressed={chatTextSize === option.value}
                    disabled={savingChatTextSize}
                    onClick={() => handleChatTextSizeChange(option.value)}
                  >
                    <span className="profile-chat-size-sample" style={{ fontSize: `${option.pixels}px` }}>กก</span>
                    <span>{option.label}</span>
                  </button>
                ))}
              </div>
              <span className="sr-only" aria-live="polite">{savingChatTextSize ? "กำลังบันทึกขนาดข้อความแชท" : ""}</span>
            </div>
            {/* ⚡ สี bubble ของตัวเอง */}
            <div className="pt-2 border-t border-border">
              <label className="block text-sm font-medium text-text mb-2">สีแชทบับเบิ้ลของคุณ</label>
              <div className="flex flex-wrap gap-2 mb-3">
                {PRESET_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setBubbleColor(c)}
                    aria-label={`เลือกสี ${c}`}
                    aria-pressed={bubbleColor.toLowerCase() === c.toLowerCase()}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-full border-2 border-transparent transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                    title={c}
                  >
                    <span
                      className={`h-8 w-8 rounded-full border-2 ${
                        bubbleColor.toLowerCase() === c.toLowerCase() ? "border-text ring-2 ring-brand/30" : "border-border"
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <input
                  type="color"
                  value={bubbleColor}
                  onChange={(e) => setBubbleColor(e.target.value)}
                  disabled={!editable}
                  className="w-11 h-11 rounded cursor-pointer border border-border bg-surface-2"
                />
                <input
                  type="text"
                  value={bubbleColor}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (/^#[0-9a-fA-F]{0,6}$/.test(v)) setBubbleColor(v);
                  }}
                  disabled={!editable}
                  className="w-28 h-11 px-3 rounded-lg border border-border bg-surface-2 text-text font-mono text-sm focus:outline-none focus:ring-2 focus:ring-brand/40 disabled:opacity-60"
                  placeholder="#560C0E"
                />
                {/* Preview bubble */}
                <div className="ml-0 md:ml-2 flex items-center gap-1.5">
                  <span className="text-[10px] text-text-subtle">ตัวอย่าง:</span>
                  <span
                    className="rounded-2xl px-3 py-1.5 text-xs"
                    style={{ backgroundColor: bubbleColor, color: adminBubbleTextColor(bubbleColor) }}
                  >
                    สวัสดีครับ
                  </span>
                </div>
              </div>
              {editable && (
                <div className="flex items-center gap-2">
                  <Button size="sm" onClick={handleSaveBubbleColor} disabled={savingColor || bubbleColor === (user?.bubble_color || DEFAULT_BUBBLE_COLOR)}>
                    {savingColor ? <Loading size={14} /> : <Save size={14} />} บันทึกสี
                  </Button>
                  {colorSaved && (
                    <span className="flex items-center gap-1 text-xs text-brand">
                      <CheckCircle2 size={14} /> บันทึกแล้ว
                    </span>
                  )}
                </div>
              )}
            </div>
            {editable && (
              <div className="flex items-center gap-2 pt-1">
                <Button size="sm" onClick={handleSaveProfile} disabled={savingProfile || !name.trim() || name.trim() === (user?.name || "").trim()}>
                  {savingProfile ? <Loading size={14} /> : <Save size={14} />} บันทึก
                </Button>
                {profileSaved && (
                  <span className="flex items-center gap-1 text-xs text-brand">
                    <CheckCircle2 size={14} /> บันทึกแล้ว
                  </span>
                )}
              </div>
            )}
          </div>
        </Card>

        {/* Notifications */}
        <Card className="p-5">
          <div className="flex items-center gap-2 mb-4">
            <Bell size={18} className="text-text-muted" />
            <h3 className="font-semibold text-text">การแจ้งเตือน</h3>
          </div>
          <div className="space-y-3">
            {[
              { key: "newTicket" as const, label: "แจ้งเตือนเมื่อมีแชทใหม่" },
              { key: "handoff" as const, label: "แจ้งเตือนเมื่อบอทส่งต่อแอดมิน" },
              { key: "unanswered" as const, label: "แจ้งเตือนแชทที่ยังไม่ตอบเกิน 30 นาที" },
            ].map((item) => (
              <div key={item.key} className="flex items-center justify-between gap-3 text-sm text-text">
                <span className="min-w-0">{item.label}</span>
                <button
                  type="button"
                  role="switch"
                  aria-label={item.label}
                  aria-checked={notificationPreferences[item.key]}
                  onClick={() => { void handleNotificationPreferenceChange(item.key); }}
                  disabled={!editable || savingNotifications}
                  className={`w-10 h-5 shrink-0 rounded-full transition-colors ${
                    notificationPreferences[item.key] ? "bg-brand" : "bg-surface-2"
                  } disabled:opacity-60`}
                >
                  <div
                    className={`h-4 w-4 rounded-full bg-white transition-transform ${
                      notificationPreferences[item.key] ? "translate-x-5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>
            ))}
            <p className="text-[11px] text-text-subtle pt-2">
              การแจ้งเตือนจะแสดงเป็น Toast ในระบบเมื่อเปิดหน้าเว็บอยู่
            </p>
            <div className="border-t border-border pt-3 mt-3">
              <div className="flex items-start gap-2">
                <Link size={15} className="mt-0.5 shrink-0 text-text-muted" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-text">กดเปิดลิงก์จากข้อความแชทได้</p>
                  <p className="mt-1 text-[11px] text-text-subtle">เปิดลิงก์ในแท็บใหม่ · ค่าเริ่มต้นปิด</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="กดเปิดลิงก์จากข้อความแชทได้"
                  aria-checked={clickableLinksEnabled}
                  onClick={() => { void handleClickableLinksChange(); }}
                  disabled={savingClickableLinks}
                  className={`w-10 h-5 shrink-0 rounded-full transition-colors ${clickableLinksEnabled ? "bg-brand" : "bg-surface-2"} disabled:opacity-60`}
                >
                  <div className={`h-4 w-4 rounded-full bg-white transition-transform ${clickableLinksEnabled ? "translate-x-5" : "translate-x-0.5"}`} />
                </button>
              </div>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
