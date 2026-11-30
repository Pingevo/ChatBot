// MessageContent — render rich media content ของ ChatMessage
// รองรับ: text, image, video, image_with_text, item (product card), variation_card,
//         order, sticker, notification, table
// ใช้ใน ChatWindow, TicketChatPanel, Shadow Inbox
"use client";
import { useState, type ReactNode } from "react";
import { Package, ShoppingBag, Image as ImageIcon, Video, Sticker, Bell, Headset } from "lucide-react";
import { imageViewer } from "@/components/ui/ImageViewer";
import type { ChatMessage, ProductCard } from "@/lib/types";
import { useAuth } from "@/lib/authStore";
import { ProductDetailsModal } from "./ProductDetailsModal";

// ─── Markdown inline parser (image + link + bold) ─────────────
// แปลง ![alt](url), [text](url), **bold** ในข้อความเป็น React elements
// รองรับหลายรูป/link ในข้อความเดียว + text รอบๆ
function renderMarkdownInline(text: string, clickableLinksEnabled: boolean): ReactNode[] {
  const nodes: ReactNode[] = [];
  // pattern (เรียงตาม priority): ![alt](url) | [text](url) | **bold** | bare URL
  const pattern = /(!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\))|(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))|(\*\*(.+?)\*\*)|(https?:\/\/[^\s<>]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    // text ก่อน match
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    if (match[2] !== undefined && match[3]) {
      // ![alt](url) → <img> (click to zoom)
      // capture ค่าไว้ใน const เพื่อป้องกัน closure จับ match ที่เป็น null หลัง loop จบ
      const imgUrl = match[3];
      const imgAlt = match[2] || "รูปภาพ";
      nodes.push(
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={`img-${key++}`}
          src={imgUrl}
          alt={imgAlt}
          className="rounded-lg max-w-[200px] max-h-[200px] object-cover my-1 cursor-pointer hover:opacity-80 transition-opacity"
          loading="lazy"
          onClick={() => imageViewer.show(imgUrl, { type: "image", alt: imgAlt })}
        />
      );
    } else if (match[5] && match[6]) {
      // [text](url) → <a>
      const linkUrl = match[6];
      const linkText = match[5];
      if (clickableLinksEnabled) {
        nodes.push(
          <a
            key={`a-${key++}`}
            href={linkUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:opacity-80"
          >
            {linkText}
          </a>
        );
      } else {
        nodes.push(linkText);
      }
    } else if (match[8]) {
      // **bold** → <strong>
      nodes.push(<strong key={`b-${key++}`}>{match[8]}</strong>);
    } else if (match[9]) {
      const rawUrl = match[9];
      if (!clickableLinksEnabled) {
        nodes.push(rawUrl);
      } else {
        const linkUrl = rawUrl.replace(/[),.!?;:]+$/g, "");
        const trailingText = rawUrl.slice(linkUrl.length);
        nodes.push(
          <a key={`url-${key++}`} href={linkUrl} target="_blank" rel="noopener noreferrer" className="underline hover:opacity-80">
            {linkUrl}
          </a>
        );
        if (trailingText) nodes.push(trailingText);
      }
    }
    lastIndex = match.index + match[0].length;
  }
  // text หลัง match สุดท้าย
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes.length > 0 ? nodes : [text];
}

function _renderMarkdownBlocks(text: string, variant: "user" | "out", clickableLinksEnabled: boolean): ReactNode[] {
  const lines = text.split("\n");
  const nodes: ReactNode[] = [];
  const textColor = variant === "user" ? "text-text" : "text-white";
  let textLines: string[] = [];
  let blockIndex = 0;
  let lineIndex = 0;

  while (lineIndex < lines.length) {
    const headerLine = lines[lineIndex].trim();
    const separatorLine = lines[lineIndex + 1]?.trim() || "";
    let headers = headerLine.split("|").map((cell) => cell.trim());
    let separators = separatorLine.split("|").map((cell) => cell.trim());
    if (headers[0] === "") headers = headers.slice(1);
    if (headers[headers.length - 1] === "") headers = headers.slice(0, -1);
    if (separators[0] === "") separators = separators.slice(1);
    if (separators[separators.length - 1] === "") separators = separators.slice(0, -1);

    let isTable = headerLine.includes("|") && separatorLine.includes("|") && headers.length > 0 && headers.length === separators.length;
    for (const cell of separators) {
      let divider = cell;
      if (divider.startsWith(":")) divider = divider.slice(1);
      if (divider.endsWith(":")) divider = divider.slice(0, -1);
      if (divider.length < 3 || [...divider].some((character) => character !== "-")) {
        isTable = false;
        break;
      }
    }

    if (isTable) {
      if (textLines.length > 0) {
        nodes.push(
          <div key={`text-${blockIndex++}`} className={`chat-message-copy ${textColor} whitespace-pre-wrap break-words`}>
            {renderMarkdownInline(textLines.join("\n"), clickableLinksEnabled)}
          </div>
        );
        textLines = [];
      }

      const rows: string[][] = [];
      lineIndex += 2;
      while (lineIndex < lines.length && lines[lineIndex].trim() && lines[lineIndex].includes("|")) {
        let cells = lines[lineIndex].trim().split("|").map((cell) => cell.trim());
        if (cells[0] === "") cells = cells.slice(1);
        if (cells[cells.length - 1] === "") cells = cells.slice(0, -1);
        rows.push(headers.map((_, index) => cells[index] ?? ""));
        lineIndex += 1;
      }
      nodes.push(<TableView key={`table-${blockIndex++}`} table={{ headers, rows }} variant={variant} />);
      continue;
    }

    textLines.push(lines[lineIndex]);
    lineIndex += 1;
  }

  if (textLines.length > 0) {
    nodes.push(
      <div key={`text-${blockIndex}`} className={`chat-message-copy ${textColor} whitespace-pre-wrap break-words`}>
        {renderMarkdownInline(textLines.join("\n"), clickableLinksEnabled)}
      </div>
    );
  }
  return nodes;
}

interface Props {
  msg: ChatMessage;
  /** "user" = ลูกค้าส่งเข้า (bubble ซ้าย, สีอ่อน) | "out" = ร้าน/bot ตอบ (bubble ขวา, สีเข้ม) */
  variant: "user" | "out";
}

export function MessageContent({ msg, variant }: Props) {
  const isUser = variant === "user";
  const clickableLinksEnabled = useAuth((state) => state.user?.clickable_links_enabled === true);
  const bubbleText = isUser ? "text-text" : "text-white";
  const subBg = isUser ? "bg-surface-2" : "bg-white/10";

  // ── notification → system-style ──
  if (msg.message_type === "notification" || msg.notification_text) {
    return (
      <div className="flex items-center gap-1.5 text-xs">
        <Bell size={11} className="text-text-muted" />
        <span className="chat-message-copy text-text-muted">{msg.notification_text || msg.text}</span>
      </div>
    );
  }

  // ── faq_liveagent → system-style (โอนไปเจ้าหน้าที่) ──
  if (msg.message_type === "faq_liveagent") {
    return (
      <div className="flex items-center gap-1.5 text-xs">
        <Headset size={11} className="text-warning" />
        <span className="chat-message-copy text-warning/90">{msg.text || "โอนไปยังเจ้าหน้าที่"}</span>
      </div>
    );
  }

  // ── sticker ──
  if (msg.message_type === "sticker") {
    // ⚡ ถ้ามี media.url → แสดงเป็นรูปสติกเกอร์
    if (msg.media?.url) {
      return (
        <div className="space-y-1">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={msg.media.url}
            alt={msg.text || "สติกเกอร์"}
            className="rounded-lg max-w-[160px] max-h-[160px] object-contain cursor-pointer hover:opacity-80 transition-opacity"
            loading="lazy"
            onClick={() => imageViewer.show(msg.media!.url!, { type: "image", alt: msg.text || "สติกเกอร์" })}
          />
          {msg.text && msg.text !== "(สติกเกอร์)" && !msg.text.startsWith("(สติกเกอร์") && (
            <div className={`chat-message-copy ${bubbleText} opacity-60`}>{msg.text}</div>
          )}
        </div>
      );
    }
    // ไม่มี URL → แสดงเป็น icon + text
    return (
      <div className={`flex items-center gap-1.5 ${bubbleText}`}>
        <Sticker size={16} />
        <span className="chat-message-copy">{msg.text}</span>
      </div>
    );
  }

  // ── order card ──
  if (msg.message_type === "order" && msg.order_sn) {
    return (
      <div className={`flex items-center gap-2 rounded-lg ${subBg} p-2.5 ${bubbleText}`}>
        <ShoppingBag size={18} className={isUser ? "text-brand" : "text-white/80"} />
        <div>
          <div className="text-xs opacity-70">คำสั่งซื้อ</div>
          <div className="font-mono text-sm font-medium">{msg.order_sn}</div>
        </div>
      </div>
    );
  }

  // ── image ──
  if (msg.message_type === "image") {
    if (msg.media?.url) {
      return (
        <div className="space-y-1">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={msg.media.url}
            alt={msg.text || "รูปภาพ"}
            className="rounded-lg max-w-[240px] max-h-[240px] object-cover cursor-pointer hover:opacity-80 transition-opacity"
            loading="lazy"
            onClick={() => imageViewer.show(msg.media!.url!, { type: "image", alt: msg.text || "รูปภาพ" })}
          />
          {msg.text && msg.text !== "(รูปภาพ)" && (
            <div className="space-y-1">{_renderMarkdownBlocks(msg.text, variant, clickableLinksEnabled)}</div>
          )}
        </div>
      );
    }
    // image แต่ไม่มี url → แสดง placeholder
    return (
      <div className={`flex items-center gap-1.5 ${bubbleText}`}>
        <ImageIcon size={16} className={isUser ? "text-text-muted" : "text-white/60"} />
        <span className="chat-message-copy opacity-80">{msg.text && msg.text !== "(รูปภาพ)" ? msg.text : "รูปภาพ"}</span>
      </div>
    );
  }

  // ── video ──
  if (msg.message_type === "video") {
    if (msg.media?.url) {
      return (
        <div className="space-y-1">
          <div
            className="relative cursor-pointer rounded-lg overflow-hidden group"
            onClick={() => imageViewer.show(msg.media!.url!, { type: "video", alt: msg.text || "วิดีโอ" })}
          >
            <video
              src={msg.media.url}
              poster={msg.media.thumb_url}
              className="rounded-lg max-w-[240px] max-h-[240px]"
              preload="metadata"
            />
            {/* Play overlay */}
            <div className="absolute inset-0 flex items-center justify-center bg-black/30 group-hover:bg-black/40 transition-colors">
              <div className="w-12 h-12 rounded-full bg-white/80 flex items-center justify-center">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="black"><path d="M8 5v14l11-7z" /></svg>
              </div>
            </div>
          </div>
          {msg.text && msg.text !== "(วิดีโอ)" && (
            <div className="space-y-1">{_renderMarkdownBlocks(msg.text, variant, clickableLinksEnabled)}</div>
          )}
        </div>
      );
    }
    // video แต่ไม่มี url → แสดง placeholder
    return (
      <div className={`flex items-center gap-1.5 ${bubbleText}`}>
        <Video size={16} className={isUser ? "text-text-muted" : "text-white/60"} />
        <span className="chat-message-copy opacity-80">{msg.text && msg.text !== "(วิดีโอ)" ? msg.text : "วิดีโอ"}</span>
      </div>
    );
  }

  // ── image_with_text ──
  if (msg.message_type === "image_with_text" && msg.media?.url) {
    return (
      <div className="space-y-1">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={msg.media.url}
          alt={msg.text || "รูปภาพ"}
          className="rounded-lg max-w-[240px] max-h-[240px] object-cover cursor-pointer hover:opacity-80 transition-opacity"
          loading="lazy"
          onClick={() => imageViewer.show(msg.media!.url!, { type: "image", alt: msg.text || "รูปภาพ" })}
        />
        {msg.text && (
          <div className="space-y-1">{_renderMarkdownBlocks(msg.text, variant, clickableLinksEnabled)}</div>
        )}
      </div>
    );
  }

  // ── item / variation_card → product card ──
  if (msg.message_type === "item" || msg.message_type === "variation_card") {
    // มี products → แสดง product card
    if (msg.products && msg.products.length > 0) {
      return (
        <div className="space-y-1.5">
          {msg.text && msg.text !== "(สินค้า)" && msg.text !== "(สินค้าพร้อมตัวเลือก)" && msg.text !== "[item]" && msg.text !== "[variation_card]" && (
            <div className="space-y-1">{_renderMarkdownBlocks(msg.text, variant, clickableLinksEnabled)}</div>
          )}
          {msg.products.map((p, i) => (
            <ProductCardView key={`${p.item_id}-${i}`} product={p} variant={variant} />
          ))}
          {msg.table && <TableView table={msg.table} variant={variant} />}
        </div>
      );
    }
    // เป็น item แต่ไม่มี products (lookup ไม่เจอ) → แสดง placeholder สวยๆ
    return (
      <div className={`flex items-center gap-2 ${bubbleText}`}>
        <Package size={16} className={isUser ? "text-text-muted" : "text-white/60"} />
        <span className="text-sm opacity-80">สินค้า{msg.products === undefined ? "" : " (ไม่พบข้อมูล)"}</span>
      </div>
    );
  }

  // ── bundle_message → แสดง sub-messages ทั้งหมด ──
  if (msg.message_type === "bundle_message" || msg.message_type === "bundle_deal") {
    if (msg.bundle && msg.bundle.length > 0) {
      return (
        <div className="space-y-2">
          {msg.bundle.map((sub, i) => (
            <MessageContent key={i} msg={sub} variant={variant} />
          ))}
        </div>
      );
    }
    // bundle แต่ไม่มี sub-messages → แสดง text ธรรมดา
    return (
      <div className={`flex items-center gap-1.5 ${bubbleText}`}>
        <Package size={16} className={isUser ? "text-text-muted" : "text-white/60"} />
        <span className="chat-message-copy opacity-80">{msg.text && msg.text !== "[bundle_message]" ? msg.text : "Bundle"}</span>
      </div>
    );
  }

  // ── fallback: text + product cards (กรณี bot/admin ตอบพร้อม product) ──
  return (
    <div className="space-y-1.5">
      {msg.text && _renderMarkdownBlocks(msg.text, variant, clickableLinksEnabled)}
      {msg.products && msg.products.length > 0 && (
        <div className="space-y-1.5">
          {msg.products.map((p, i) => (
            <ProductCardView key={`${p.item_id}-${i}`} product={p} variant={variant} />
          ))}
        </div>
      )}
      {msg.table && <TableView table={msg.table} variant={variant} />}
    </div>
  );
}

// ─── Product card ──────────────────────────────────────────
function ProductCardView({ product, variant }: { product: ProductCard; variant: "user" | "out" }) {
  const isUser = variant === "user";
  // ⚡ รองรับทั้ง url (Next.js) และ short_link (Python bot) — กัน url เป็น object หรือค่าผิดประเภท
  const rawUrl = (product.url ?? (product as unknown as { short_link?: string }).short_link) as unknown;
  const safeUrl = typeof rawUrl === "string" && rawUrl.startsWith("http") ? rawUrl : undefined;
  const [detailsOpen, setDetailsOpen] = useState(false);
  // ⚡ รองรับทั้ง image (Next.js) และ image_url (Python bot)
  const rawImage = (product.image ?? (product as unknown as { image_url?: string }).image_url) as unknown;
  const safeImage = typeof rawImage === "string" && rawImage.startsWith("http") ? rawImage : undefined;
  const cardClass = `flex items-center gap-2.5 rounded-lg p-2 transition-colors ${
    isUser ? "bg-surface-2 hover:bg-pale-sky-soft" : "bg-white/10 hover:bg-white/15"
  }`;
  const cardContent = (
    <>
      {safeImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={safeImage}
          alt={product.name}
          className="w-14 h-14 rounded object-cover shrink-0"
          loading="lazy"
        />
      ) : (
        <span className={`w-14 h-14 rounded flex items-center justify-center shrink-0 ${
          isUser ? "bg-surface" : "bg-white/10"
        }`}>
          <Package size={20} className={isUser ? "text-text-subtle" : "text-white/60"} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm font-medium ${isUser ? "text-text" : "text-white"}`}>
          {product.name}
        </span>
        <span className="mt-0.5 flex items-center gap-2">
          {product.price > 0 && (
            <span className={`text-xs font-medium ${isUser ? "text-brand" : "text-white/90"}`}>
              ฿{product.price.toLocaleString()}
            </span>
          )}
          {product.shop && (
            <span className={`truncate text-[10px] ${isUser ? "text-text-muted" : "text-white/60"}`}>
              {product.shop}
            </span>
          )}
        </span>
      </span>
    </>
  );

  return (
    <>
      {product.item_id ? (
        <button
          type="button"
          onClick={() => setDetailsOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={detailsOpen}
          aria-label={`ดูรายละเอียดสินค้า ${product.name}`}
          className={`w-full text-left ${cardClass}`}
        >
          {cardContent}
        </button>
      ) : safeUrl ? (
        <a href={safeUrl} target="_blank" rel="noopener noreferrer" className={cardClass}>
          {cardContent}
        </a>
      ) : (
        <div className={cardClass}>{cardContent}</div>
      )}
      {detailsOpen && (
        <ProductDetailsModal
          product={product}
          platform={product.platform || "shopee"}
          onClose={() => setDetailsOpen(false)}
        />
      )}
    </>
  );
}

// ─── Table view (structured content) ───────────────────────
function TableView({ table, variant }: { table: NonNullable<ChatMessage["table"]>; variant: "user" | "out" }) {
  const isUser = variant === "user";
  return (
    <div className={`min-w-0 max-w-full overflow-x-auto rounded-lg border text-[10px] leading-4 sm:text-[11px] sm:leading-5 ${isUser ? "border-border/70 bg-surface-2" : "border-white/10 bg-white/10"}`}>
      <table className="w-full max-w-full table-fixed">
        <thead>
          <tr className={isUser ? "bg-surface" : "bg-white/10"}>
            {table.headers.map((h, i) => (
              <th key={i} scope="col" className={`break-words px-1 py-1 text-left align-top font-medium sm:px-2 ${isUser ? "text-text-muted" : "text-white/80"}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, ri) => (
            <tr key={ri} className="border-t border-white/5">
              {row.map((cell, ci) => (
                <td key={ci} className={`break-words px-1 py-1 align-top sm:px-2 ${isUser ? "text-text" : "text-white/90"}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
