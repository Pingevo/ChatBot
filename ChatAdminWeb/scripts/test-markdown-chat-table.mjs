import assert from "node:assert/strict";
import Module from "node:module";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const originalLoad = Module._load;
let linksEnabled = false;
Module._load = function (request, parent, isMain) {
  if (parent?.filename?.endsWith("MessageContent.tsx")) {
    if (request === "@/components/ui/ImageViewer") return { imageViewer: { show() {} } };
    if (request === "./ProductDetailsModal") return { ProductDetailsModal: () => null };
    if (request === "@/lib/authStore") return { useAuth: (selector) => selector({ user: { clickable_links_enabled: linksEnabled } }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const { MessageContent } = await import("../src/components/chat/MessageContent.tsx");
Module._load = originalLoad;

const markdownTable = [
  "เปรียบเทียบรุ่น **Black Shark**",
  "",
  "| รายละเอียด | GS3 | GS3 Sport |",
  "| :--- | :--- | :--- |",
  "| หน้าจอ | 1.43 นิ้ว | 1.43 นิ้ว |",
  "| GPS | 5 เครือข่าย | 5 เครือข่าย |",
  "",
  "เลือกตามการใช้งานได้เลยครับ",
].join("\n");

const renderedMarkdown = renderToStaticMarkup(React.createElement(MessageContent, {
  msg: { id: "markdown-1", role: "bot", text: markdownTable, timestamp: "2026-11-27T10:00:00.000Z" },
  variant: "out",
}));
assert.match(renderedMarkdown, /<table/, "pipe tables render as semantic HTML tables");
assert.match(renderedMarkdown, /<th[^>]*>รายละเอียด<\/th>/, "the first Markdown row becomes table headings");
assert.match(renderedMarkdown, /<td[^>]*>5 เครือข่าย<\/td>/, "table body cells remain visible");
assert.match(renderedMarkdown, /<strong>Black Shark<\/strong>/, "inline Markdown outside tables still renders");
assert.match(renderedMarkdown, /เลือกตามการใช้งานได้เลยครับ/, "text after the table remains visible");
assert.doesNotMatch(renderedMarkdown, /\| :--- \|/, "the Markdown separator row is not shown as text");
assert.match(renderedMarkdown, /text-\[10px\].*sm:text-\[11px\]/, "tables use smaller typography on narrow screens");
assert.match(renderedMarkdown, /px-1.*sm:px-2/, "table cells use tighter padding on narrow screens");
assert.match(renderedMarkdown, /py-0\.5.*sm:py-1/, "table rows also use tighter vertical padding on narrow screens");

const renderedStructured = renderToStaticMarkup(React.createElement(MessageContent, {
  msg: {
    id: "structured-1", role: "bot", text: "", timestamp: "2026-11-27T10:00:00.000Z",
    table: { headers: ["รุ่น", "หน้าจอ"], rows: [["GS3", "1.43 นิ้ว"]] },
  },
  variant: "out",
}));
assert.match(renderedStructured, /<th[^>]*>รุ่น<\/th>/, "existing structured tables continue to render");

const escapedSample = renderToStaticMarkup(React.createElement(MessageContent, {
  msg: { id: "escaped-1", role: "bot", text: "ก่อนตาราง&#x20;\n\n| **รายละเอียด** | GS3 |\n| :--- | :--- |\n| แอป | iOS: Shark Wearable \\<br> Android: Shark Sport |\n\n&#x20;หลังตาราง", timestamp: "2026-11-30T00:00:00.000Z" },
  variant: "out",
}));
assert.match(escapedSample, /<strong>รายละเอียด<\/strong>/, "bold table headings render as bold");
assert.doesNotMatch(escapedSample, /&amp;#x20;|\\&lt;br&gt;|\*\*รายละเอียด\*\*/, "encoded layout artifacts are removed");
assert.match(escapedSample, /whitespace-pre-line[^>]*>iOS: Shark Wearable \n Android:/, "table cell line breaks render within the cell");

const linkedTable = { id: "links-1", role: "bot", text: "| รายละเอียด | ข้อมูล |\n| :--- | :--- |\n| คู่มือ | [เปิด](https://example.com) |", timestamp: "2026-11-30T00:00:00.000Z" };
assert.doesNotMatch(renderToStaticMarkup(React.createElement(MessageContent, { msg: linkedTable, variant: "out" })), /href=/, "table links obey disabled profile setting");
linksEnabled = true;
assert.match(renderToStaticMarkup(React.createElement(MessageContent, { msg: linkedTable, variant: "out" })), /href="https:\/\/example.com"/, "table links obey enabled profile setting");

console.log("Markdown chat table behavior: 15 assertions passed");
