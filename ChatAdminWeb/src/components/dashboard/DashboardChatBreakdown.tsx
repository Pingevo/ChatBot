import { Card } from "@/components/ui/Card";
import type { DashboardChatReport, DashboardReplyCounts } from "@/lib/types";

const replyLabels = [
  ["human", "แอดมินตอบเอง"],
  ["bot", "บอทอัตโนมัติ"],
  ["bot_reviewed", "บอทร่าง คนตรวจ"],
  ["unknown", "ไม่ทราบผู้ตอบ"],
] as const;

export function DashboardReplyBreakdown({ counts }: { counts: DashboardReplyCounts }) {
  return (
    <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
      {replyLabels.map(([key, label]) => (
        <div key={key} className="flex items-center justify-between gap-2 rounded-lg bg-surface-2 px-2 py-1.5">
          <dt className="text-text-muted">{label}</dt>
          <dd className="font-semibold tabular-nums">{counts[key].toLocaleString()}</dd>
        </div>
      ))}
    </dl>
  );
}

export function DashboardChatBreakdown({ report, onPage }: {
  report: DashboardChatReport;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(report.inbound_chats / report.page_size));
  const breakdown = report.chat_breakdown;
  return (
    <section className="mt-5 space-y-4" aria-label="รายละเอียดผู้ตอบแชท">
      <Card className="space-y-3 p-4">
        <h2 className="font-semibold">ห้องที่ลูกค้าทักในช่วงที่เลือก</h2>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          {[
            ["แชททั้งหมด", report.inbound_chats],
            ["ตอบข้อความล่าสุดแล้ว", report.answered_chats],
            ["ยังรอตอบข้อความล่าสุด", report.waiting_chats],
            ["มีข้อความที่แอดมินตอบเอง", report.human_answered_chats],
            ["บอทตอบอย่างเดียว", breakdown.bot_only],
            ["แอดมินตอบเองอย่างเดียว", breakdown.human_only],
            ["บอทและแอดมินตอบ", breakdown.both],
            ["มีคำตอบแต่ไม่ทราบผู้ตอบ", breakdown.unknown],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg bg-surface-2 p-2">
              <dt className="text-xs text-text-muted">{label}</dt>
              <dd className="mt-1 font-semibold tabular-nums">{value.toLocaleString()}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card className="space-y-3 p-4">
        <h2 className="font-semibold">ยอดรายแอดมินในห้องที่ลูกค้าทัก</h2>
        {report.admins.length === 0 ? <p className="text-sm text-text-muted">ยังไม่มีข้อความตอบที่ระบุแอดมินได้ในช่วงนี้</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[360px] text-left text-sm">
              <thead className="text-text-muted">
                <tr><th className="p-2">แอดมิน</th><th className="p-2 text-right">ห้องที่ตอบเอง</th><th className="p-2 text-right">ข้อความที่ตอบเอง</th><th className="p-2 text-right">ข้อความบอทที่ตรวจแล้วส่ง</th></tr>
              </thead>
              <tbody>
                {report.admins.map((admin) => (
                  <tr key={admin.admin_id} className="border-t border-border">
                    <th scope="row" className="p-2 font-medium">{admin.name || admin.admin_id}</th>
                    <td className="p-2 text-right tabular-nums">{admin.chats.toLocaleString()}</td>
                    <td className="p-2 text-right tabular-nums">{admin.messages.toLocaleString()}</td>
                    <td className="p-2 text-right tabular-nums">{admin.reviewed_messages.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card className="space-y-3 p-4">
        <h2 className="font-semibold">รายแชท</h2>
        <p className="text-xs text-text-muted">สถานะตอบแล้วหมายถึงมีข้อความออกหลังข้อความเข้าล่าสุดของห้อง ภายในช่วงที่เลือก</p>
        {report.rows.length === 0 ? <p className="text-sm text-text-muted">ยังไม่มีห้องที่ลูกค้าทักในช่วงนี้</p> : (
          <div className="divide-y divide-border">
            {report.rows.map((row) => (
              <details key={row.conversation_id} className="py-2">
                <summary className="cursor-pointer py-1 text-sm">
                  <span className={row.latest_inbound_answered ? "mr-2 text-success" : "mr-2 text-warning"}>
                    {row.latest_inbound_answered ? "ตอบแล้ว" : "รอตอบ"}
                  </span>
                  <span className="font-medium">{row.customer_name || row.conversation_id}</span>
                  <span className="ml-2 text-text-muted">{row.platform ? `${row.platform} · ` : ""}เข้า {row.messages_received.toLocaleString()} · ตอบ {Object.values(row.replies).reduce((sum, n) => sum + n, 0).toLocaleString()}</span>
                </summary>
                <div className="pb-2 pl-3">
                  <p className="break-all text-xs text-text-muted">รหัสแชท {row.conversation_id}{row.shop_id ? ` · ร้าน ${row.shop_id}` : ""}</p>
                  <DashboardReplyBreakdown counts={row.replies} />
                  {row.admins.length > 0 && (
                    <ul className="mt-2 space-y-1 text-xs">
                      {row.admins.map((admin) => (
                        <li key={admin.admin_id}>
                          {admin.name || admin.admin_id} · ตอบเอง {admin.messages.toLocaleString()} · ตรวจร่างบอทแล้วส่ง {admin.reviewed_messages.toLocaleString()}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </details>
            ))}
          </div>
        )}
        {pages > 1 && (
          <nav aria-label="หน้ารายแชท" className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <button className="rounded border border-border px-3 py-2 disabled:opacity-50" disabled={report.page <= 1} onClick={() => onPage(report.page - 1)}>ก่อนหน้า</button>
            <span>หน้า {report.page} / {pages}</span>
            <button className="rounded border border-border px-3 py-2 disabled:opacity-50" disabled={report.page >= pages} onClick={() => onPage(report.page + 1)}>ถัดไป</button>
          </nav>
        )}
      </Card>
    </section>
  );
}
