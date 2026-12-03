export type ChatAcceptanceState = "accepting" | "paused" | "unknown";

export interface ChatStatusPresentationInput {
  is_online: boolean;
  current_state: ChatAcceptanceState;
  accepting_ms: number;
  paused_ms: number;
}

export function formatChatDuration(ms: number): string {
  if (ms <= 0) return "0 นาที";
  const totalMinutes = Math.floor(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours} ชม. ${minutes} นาที`;
  return `${minutes} นาที`;
}

export function presentChatStatus(row: ChatStatusPresentationInput) {
  return {
    onlineLabel: row.is_online ? "ออนไลน์" : "ออฟไลน์",
    acceptanceLabel: row.current_state === "accepting"
      ? "รับแชท"
      : row.current_state === "paused" ? "พักรับแชท" : "ไม่ทราบสถานะ",
    acceptingDuration: formatChatDuration(row.accepting_ms),
    pausedDuration: formatChatDuration(row.paused_ms),
  };
}
