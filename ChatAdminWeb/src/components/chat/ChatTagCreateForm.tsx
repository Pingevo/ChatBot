"use client";

export function ChatTagCreateForm({
  name,
  color,
  busy,
  onNameChange,
  onColorChange,
  onCreate,
  layout = "inline",
}: {
  name: string;
  color: string;
  busy: boolean;
  onNameChange: (name: string) => void;
  onColorChange: (color: string) => void;
  onCreate: (name: string, color: string) => void;
  layout?: "inline" | "stacked";
}) {
  const stacked = layout === "stacked";
  return (
    <form
      className={stacked ? "space-y-2" : "flex items-center gap-2"}
      onSubmit={(event) => { event.preventDefault(); if (name.trim()) onCreate(name.trim(), color); }}
    >
      <input
        value={name}
        onChange={(event) => onNameChange(event.target.value)}
        maxLength={30}
        placeholder="สร้างแท็กใหม่"
        disabled={busy}
        className={`${stacked ? "w-full" : "min-w-0 flex-1"} h-9 rounded-lg border border-border bg-surface px-2 text-sm`}
      />
      <div className={`flex items-center gap-2 ${stacked ? "justify-between" : ""}`}>
        <label className="flex h-9 shrink-0 items-center rounded-lg border border-border px-2" title="สีแท็ก">
          <span className="mr-1 text-[11px] text-text-muted">สี</span>
          <input
            type="color"
            aria-label="สีแท็ก"
            value={color}
            disabled={busy}
            onChange={(event) => onColorChange(event.target.value)}
            className="h-6 w-6 cursor-pointer border-0 bg-transparent p-0"
          />
        </label>
        <button type="submit" disabled={busy || !name.trim()} className="h-9 rounded-lg bg-brand px-3 text-sm text-white disabled:opacity-40">เพิ่ม</button>
      </div>
    </form>
  );
}
