import assert from "node:assert/strict";
import Module from "node:module";
import React from "react";

const orderNumber = "260515G4F8PJQD";
const order = {
  order_sn: orderNumber, order_status: "สำเร็จแล้ว", order_status_raw: "COMPLETED",
  create_time: "15 พ.ย. 2569", shopname: "BlackShark", shipping_carrier: "Express Delivery",
  items: [], item_count: 0, total_quantity: 0,
};
const state = [[order], false, null, false, new Set(), null, null];
let stateIndex = 0;
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent?.filename?.endsWith("InfoTab.tsx") && request === "react") {
    return {
      ...originalLoad.call(this, request, parent, isMain),
      useState(initial) {
        const index = stateIndex++;
        if (!(index in state)) state[index] = initial;
        return [state[index], (value) => {
          state[index] = typeof value === "function" ? value(state[index]) : value;
        }];
      },
      useEffect() {},
    };
  }
  if (parent?.filename?.endsWith("InfoTab.tsx")) {
    const mocks = {
      "@/components/ui/PlatformIcon": { PlatformIcon: () => null },
      "@/components/ui/Badge": { Badge: () => null },
      "@/components/ui/Button": { Button: () => null },
      "@/components/ui/ConfirmDialog": { confirm: async () => true },
      "@/lib/bubbleColors": { ZAAPI_COLOR: "", BOT_COLOR: "", ADMIN_COLOR: "" },
    };
    if (mocks[request]) return mocks[request];
  }
  return originalLoad.call(this, request, parent, isMain);
};

const { InfoTab } = await import("../src/components/chat/InfoTab.tsx");
function find(node, predicate) {
  if (Array.isArray(node)) return node.map((child) => find(child, predicate)).find(Boolean);
  if (!React.isValidElement(node)) return null;
  return predicate(node) ? node : find(node.props?.children, predicate);
}
const info = InfoTab({ conversation: { id: "conv_order", platform: "shopee", status: "bot" }, messages: [], closeHistory: [] });
const section = find(info, (element) => element.type?.name === "OrderHistorySection");
assert.ok(section, "InfoBar renders order history");
const renderSection = () => {
  stateIndex = 0;
  return section.type(section.props);
};
const getButton = (tree, label) => find(tree, (element) => element.type === "button" && element.props["aria-label"]?.startsWith(label));
const copyButton = getButton(renderSection(), "คัดลอกเลขออเดอร์");
assert.ok(copyButton, "order number has a copy button");
assert.ok(getButton(renderSection(), "ขยายรายละเอียดออเดอร์"), "expansion has a separate button");
const clipboardWrites = [];
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async (text) => { clipboardWrites.push(text); } } } });
global.window = { innerWidth: 800 };
await copyButton.props.onClick({ detail: 1, clientX: 120, clientY: 80, currentTarget: { getBoundingClientRect: () => ({ left: 100, top: 70, width: 130 }) } });
assert.deepEqual(clipboardWrites, [orderNumber], "click copies exactly the order number");
assert.equal(state[4].size, 0, "copy does not expand the order");
assert.equal(state[6]?.text, "คัดลอกแล้ว", "copy confirms success");
assert.equal(state[6]?.x, 120, "confirmation appears at click position");
const feedback = find(renderSection(), (element) => element.props?.role === "status");
assert.equal(feedback?.props?.children, "คัดลอกแล้ว", "copy confirmation renders in the UI");
getButton(renderSection(), "ขยายรายละเอียดออเดอร์").props.onClick();
assert.ok(state[4].has(orderNumber), "arrow expands the order independently");
console.log("PASS InfoBar order copy and separate expansion behavior");
