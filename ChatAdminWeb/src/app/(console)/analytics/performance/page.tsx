"use client";
import { useEffect, useState, useMemo } from "react";
import { EmptyState } from "@/components/ui/EmptyState";
import { statsService, type PerformanceStats } from "@/lib/services";
import { TrendingUp } from "lucide-react";
import {
  ConnectedChannelsHeader,
  KpiCard,
  DonutCenterChart,
  StackedChannelBarChart,
  MultiLineChart,
  Heatmap,
} from "@/components/charts/ZaapiStats";
import { rangeToParams, type DateRangeValue } from "@/components/ui/UnifiedDateRangePicker";
import { AnalyticsSkeleton } from "@/components/ui/StatsSkeleton";
import { AnalyticsPageHeading } from "@/components/charts/AnalyticsPageHeading";

function fmtDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

const CHANNEL_COLORS = ["#ee4d2d", "var(--color-platform-tiktok-contrast)", "var(--color-platform-lazada-contrast)"];
const CHANNEL_KEYS = ["shopee", "tiktok", "lazada"];

export default function PerformanceStatsPage() {
  const [data, setData] = useState<PerformanceStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dateRange, setDateRange] = useState<DateRangeValue>({
    preset: "weekly",
    startDate: null,
    endDate: null,
  });

  const params = useMemo(() => rangeToParams(dateRange), [dateRange]);

  useEffect(() => {
    setLoading(true);
    statsService
      .performance(params)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e?.message || "โหลดข้อมูลไม่สำเร็จ"))
      .finally(() => setLoading(false));
  }, [params]);

  const pageHeading = (
    <AnalyticsPageHeading
      icon={TrendingUp}
      title="ภาพรวม Performance"
      description="แนวโน้มการตอบกลับและปริมาณบทสนทนา"
      value={dateRange}
      onChange={setDateRange}
    />
  );

  if (loading && !data) return <div className="analytics-page-body min-w-0 space-y-5">{pageHeading}<AnalyticsSkeleton hideHeading /></div>;
  if (error && !data) return <div className="analytics-page-body min-w-0 space-y-5">{pageHeading}<EmptyState icon={TrendingUp} title="โหลดข้อมูลไม่สำเร็จ" description={error} /></div>;
  if (!data) return null;

  const maxHeat = Math.max(...data.heatmap.values.flat(), 1);

  return (
    <div className="analytics-page-body min-w-0 space-y-5">
      {pageHeading}

      <ConnectedChannelsHeader connectedCount={data.connected_shops} />
      {!data.has_real_data && <p className="text-xs text-text-subtle -mt-2">ยังไม่มีข้อมูลจริง — แสดงค่า 0</p>}

      <div className={loading ? "min-w-0 opacity-50 pointer-events-none transition-opacity" : "min-w-0 transition-opacity"}>
      {/* ---- Overview KPI grid ---- */}
      <div className="min-w-0">
        <h3 className="text-base font-semibold text-text mb-3">ภาพรวม</h3>
        <div className="analytics-performance-kpi-grid grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="min-w-0 rounded-xl border border-border bg-surface p-4">
            <div className="flex items-center gap-1 mb-2">
              <span className="text-xs text-text-muted">ลูกค้าใหม่และลูกค้าเก่าที่ทักในช่วงนี้</span>
            </div>
            <DonutCenterChart
              data={[
                { name: "ลูกค้าใหม่", value: data.overview.new_vs_existing.new },
                { name: "ลูกค้าเก่า", value: data.overview.new_vs_existing.existing },
              ]}
              centerLabel=""
              colors={["#3b82c4", "#c8912b"]}
            />
            {!!data.overview.new_vs_existing.unidentified_conversations && <p className="text-xs text-text-muted">ระบุลูกค้าไม่ได้ {data.overview.new_vs_existing.unidentified_conversations} บทสนทนา</p>}
          </div>
          <div className="rounded-xl border border-border bg-surface p-4">
            <p className="text-xs text-text-muted">อัตราตอบข้อความล่าสุด</p>
            <p className="mt-2 text-xl font-semibold">{data.overview.latest_chat_status.rate == null ? "—" : `${data.overview.latest_chat_status.rate}%`}</p>
            <p className="text-xs text-text-muted">{data.overview.latest_chat_status.answered.toLocaleString()} จาก {data.overview.latest_chat_status.total.toLocaleString()} ห้องที่ลูกค้าทัก</p>
          </div>
          <KpiCard title="จำนวนห้องที่สร้างในช่วง" value={String(data.overview.conversations.value)} sparklineData={data.overview.conversations.spark} />
          <KpiCard title="จำนวนรอบลูกค้าที่ไม่ได้รับคำตอบภายใน 12 ชั่วโมง" value={String(data.overview.unanswered_12h.value)} sparklineData={data.overview.unanswered_12h.spark} />
          <KpiCard title="อัตราการตอบกลับภายใน 12 ชั่วโมง" value={data.overview.response_rate_12h.value === null ? "—" : `${data.overview.response_rate_12h.value}%`} sparklineData={data.overview.response_rate_12h.spark} />
          <KpiCard title="อัตราการตอบกลับภายใน 10 นาที" value={data.overview.response_rate_10min.value === null ? "—" : `${data.overview.response_rate_10min.value}%`} sparklineData={data.overview.response_rate_10min.spark} />
          <KpiCard title="ระยะเวลาการตอบกลับเฉลี่ย" value={data.overview.avg_response_time_seconds.value === null ? "—" : fmtDuration(data.overview.avg_response_time_seconds.value)} sparklineData={data.overview.avg_response_time_seconds.spark} />
          <KpiCard title="จำนวนข้อความที่ได้รับ" value={String(data.overview.messages_received.value)} sparklineData={data.overview.messages_received.spark} />
          <KpiCard title="จำนวนข้อความที่ส่งออกไป" value={String(data.overview.messages_sent.value)} sparklineData={data.overview.messages_sent.spark} />
        </div>
      </div>

      {/* ---- Insight charts ---- */}
      <div className="min-w-0 mt-5">
        <h3 className="text-base font-semibold text-text mb-3">อินไซต์</h3>
        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4">
          <div className="min-w-0 rounded-xl border border-border bg-surface p-4">
            <h4 className="mb-2 text-sm font-medium text-text">จำนวนลูกค้าของแต่ละช่องทาง</h4>
            <StackedChannelBarChart data={data.insight.customers_by_channel} seriesKeys={CHANNEL_KEYS} colors={CHANNEL_COLORS} />
          </div>
          <div className="min-w-0 rounded-xl border border-border bg-surface p-4">
            <h4 className="mb-2 text-sm font-medium text-text">จำนวนรอบลูกค้าที่ไม่ได้รับคำตอบภายใน 12 ชั่วโมงของแต่ละช่องทาง</h4>
            <StackedChannelBarChart data={data.insight.unanswered_by_channel} seriesKeys={CHANNEL_KEYS} colors={CHANNEL_COLORS} />
          </div>
          <div className="min-w-0 rounded-xl border border-border bg-surface p-4">
            <h4 className="mb-2 text-sm font-medium text-text">อัตราการตอบกลับภายใน 12 ชั่วโมง</h4>
            <MultiLineChart data={data.insight.response_rate_12h_by_channel} seriesKeys={CHANNEL_KEYS} colors={CHANNEL_COLORS} unit="%" />
          </div>
          <div className="min-w-0 rounded-xl border border-border bg-surface p-4">
            <h4 className="mb-2 text-sm font-medium text-text">อัตราการตอบกลับภายใน 10 นาที</h4>
            <MultiLineChart data={data.insight.response_rate_10min_by_channel} seriesKeys={CHANNEL_KEYS} colors={CHANNEL_COLORS} unit="%" />
          </div>
          <div className="min-w-0 rounded-xl border border-border bg-surface p-4">
            <h4 className="mb-2 text-sm font-medium text-text">ระยะเวลาการตอบกลับเฉลี่ย</h4>
            <MultiLineChart data={data.insight.avg_response_time_by_channel} seriesKeys={CHANNEL_KEYS} colors={CHANNEL_COLORS} unit="s" />
          </div>
          <div className="min-w-0 rounded-xl border border-border bg-surface p-4">
            <h4 className="mb-2 text-sm font-medium text-text">ปริมาณข้อความเข้าตามช่วงเวลา</h4>
            <Heatmap rows={data.heatmap.rows} cols={data.heatmap.cols} values={data.heatmap.values} maxValue={maxHeat} />
          </div>
        </div>
        <p className="text-[11px] text-text-subtle mt-3">
          เวลาตอบและ SLA รวมคำตอบจากประวัติ Zaapi ในช่วงที่เลือก ลูกค้าใหม่อิงวันที่พบครั้งแรกในประวัติที่มี
        </p>
      </div>
      </div>
    </div>
  );
}
