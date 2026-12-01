import assert from "node:assert/strict";
import React from "react";
import type { ChatSendInput } from "../src/lib/types";

type Element = { type: unknown; props: Record<string, any> };
const originalHooks = { useState: React.useState, useRef: React.useRef, useEffect: React.useEffect };
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: { getComputedStyle: () => ({ maxHeight: "400px" }) },
});
let slots: unknown[] = [];
let hookIndex = 0;
let effects: Array<() => void> = [];

Object.assign(React, {
  useState(initial: unknown) {
    const slot = hookIndex++;
    if (!(slot in slots)) slots[slot] = initial;
    return [slots[slot], (value: unknown) => {
      slots[slot] = typeof value === "function" ? (value as (old: unknown) => unknown)(slots[slot]) : value;
    }];
  },
  useRef(initial: unknown) {
    const slot = hookIndex++;
    if (!(slot in slots)) slots[slot] = { current: initial };
    return slots[slot];
  },
  useEffect(effect: () => void | (() => void)) {
    effects.push(() => { effect(); });
  },
});

const { ShopeeChatComposer } = require("../src/components/chat/ShopeeChatComposer") as typeof import("../src/components/chat/ShopeeChatComposer");

function find(node: unknown, predicate: (element: Element) => boolean): Element | undefined {
  if (Array.isArray(node)) return node.map((child) => find(child, predicate)).find(Boolean);
  if (!node || typeof node !== "object" || !("props" in node)) return undefined;
  const element = node as Element;
  return predicate(element) ? element : find(element.props.children, predicate);
}

const field = {
  style: { height: "", overflowY: "" },
  scrollHeight: 42,
  rectHeight: 44,
  getBoundingClientRect() { return { height: this.rectHeight }; },
};

function render(onSend: (payload: ChatSendInput) => Promise<unknown>) {
  hookIndex = 0;
  effects = [];
  const tree = ShopeeChatComposer({ platform: "shopee", liveSendEnabled: false, onSend }) as Element;
  const textarea = find(tree, (element) => element.type === "textarea")!;
  textarea.props.ref.current = field;
  effects.forEach((effect) => effect());
  return { tree, textarea };
}

async function main() {
  slots = [];
  const sent: ChatSendInput[] = [];
  const onSend = async (payload: ChatSendInput) => { sent.push(payload); };
  let { tree, textarea } = render(onSend);

  assert.match(textarea.props.className, /resize-y/, "textarea exposes a vertical resize handle");
  assert.match(textarea.props.className, /chat-composer-textarea/, "shared textarea uses the viewport-based height cap");
  assert.doesNotMatch(textarea.props.className, /max-h-\[182px\]/, "textarea has no old eight-line height cap");
  assert.equal(typeof textarea.props.onPointerUp, "function", "textarea remembers the chosen height after dragging");

  field.scrollHeight = 1000;
  ({ tree, textarea } = render(onSend));
  assert.equal(field.style.height, "400px", "automatic growth reaches but does not exceed half of an 800px viewport");
  assert.equal(field.style.overflowY, "auto", "text beyond the limit scrolls inside the textarea");

  field.rectHeight = 400;
  textarea.props.onPointerUp({ currentTarget: field });
  field.scrollHeight = 100;
  textarea.props.onChange({ target: { value: "สวัสดี" } });
  ({ tree, textarea } = render(onSend));
  assert.equal(field.style.height, "102px", "clicking without resizing does not disable automatic growth");

  field.rectHeight = 80;
  field.style.height = "80px";
  textarea.props.onPointerUp({ currentTarget: field });
  ({ tree, textarea } = render(onSend));
  assert.equal(field.style.height, "80px", "manual drag can shrink the textarea");

  field.rectHeight = 350;
  field.style.height = "350px";
  textarea.props.onPointerUp({ currentTarget: field });
  ({ tree, textarea } = render(onSend));
  assert.equal(field.style.height, "350px", "manual drag can grow the textarea up to the half-screen cap");

  field.scrollHeight = 1000;
  textarea.props.onChange({ target: { value: "ข้อความที่ยาวเกินช่องที่ลากไว้" } });
  ({ tree, textarea } = render(onSend));
  assert.equal(field.style.height, "350px", "typing does not overwrite the manually chosen height");
  assert.equal(field.style.overflowY, "auto", "long text scrolls inside the resized textarea");

  tree.props.onSubmit({ preventDefault() {} });
  await new Promise((resolve) => setImmediate(resolve));
  field.scrollHeight = 42;
  ({ tree, textarea } = render(onSend));
  assert.equal(sent.length, 1, "existing submit flow still sends the message");
  assert.equal(sent[0].type, "text");
  assert.equal(field.style.height, "350px", "sending keeps the user's chosen height");

  Object.assign(React, originalHooks);
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else delete (globalThis as { window?: unknown }).window;
  console.log("ShopeeChatComposer resize behavior checks passed");
}

void main();
