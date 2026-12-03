import assert from "node:assert/strict";
import React from "react";
import type { ChatSendInput } from "../src/lib/types";

type Element = { type: unknown; props: Record<string, any> };
const originalHooks = { useState: React.useState, useRef: React.useRef, useEffect: React.useEffect };
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: { innerHeight: 800, visualViewport: { height: 800 }, getComputedStyle: () => ({ maxHeight: "388px" }) },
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
  getBoundingClientRect() {
    const styleHeight = Number.parseFloat(this.style.height);
    return { height: Number.isFinite(styleHeight) ? styleHeight : this.rectHeight };
  },
};

const capturedPointers = new Set<number>();
const handleTarget = {
  setPointerCapture(pointerId: number) { capturedPointers.add(pointerId); },
  hasPointerCapture(pointerId: number) { return capturedPointers.has(pointerId); },
  releasePointerCapture(pointerId: number) { capturedPointers.delete(pointerId); },
};

function pointerEvent(pointerId: number, clientY: number) {
  return { pointerId, button: 0, clientY, currentTarget: handleTarget, preventDefault() {} };
}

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
  let handle = find(tree, (element) => element.props.role === "separator" && element.props["aria-label"] === "ปรับความสูงช่องข้อความ");
  const form = find(tree, (element) => element.type === "form")!;
  const formChildren = Array.isArray(form.props.children) ? form.props.children : [form.props.children];
  const firstFormElement = formChildren.find((child: unknown): child is Element => !!child && typeof child === "object" && "props" in child);
  assert.equal(firstFormElement?.props.role, "separator", "outer composer card edge owns the resize target");
  assert.match(form.props.className, /relative/, "outer composer card positions the edge target");
  assert.ok(handle, "composer keeps an accessible resize target at the card edge");
  assert.match(handle.props.className, /absolute/, "resize target sits on the card edge");
  assert.match(handle.props.className, /inset-x-0/, "resize target spans the outer card edge");
  assert.match(handle.props.className, /-top-px/, "resize target overlaps the card's top border");
  assert.equal(find(handle.props.children, (element) => element.type === "span"), undefined, "card edge has no separate visible grip");
  assert.equal(handle.props["aria-valuetext"], "ลากลงเพื่อลดความสูง ลากขึ้นเพื่อเพิ่มความสูง", "resize handle explains its drag direction to assistive technology");
  assert.match(textarea.props.className, /chat-composer-textarea/, "shared textarea uses the viewport-based height cap");
  assert.match(textarea.props.className, /rounded-xl/, "input keeps its own rounded corners");
  assert.match(textarea.props.className, /border border-border/, "input keeps its own border");
  assert.match(textarea.props.className, /bg-surface-2/, "input keeps its own surface background");
  assert.doesNotMatch(textarea.props.className, /max-h-\[182px\]/, "textarea has no old eight-line height cap");
  assert.match(textarea.props.className, /resize-none/, "native corner resize is disabled in favor of the full-width handle");
  assert.equal(textarea.props.onPointerDown, undefined, "dragging in the textarea remains available for text selection");
  assert.equal(typeof handle.props.onPointerDown, "function", "resize drag starts from the full-width handle");
  assert.equal(typeof handle.props.onPointerMove, "function", "resize handle tracks vertical pointer movement");
  assert.equal(typeof handle.props.onPointerUp, "function", "resize handle ends pointer capture");
  assert.equal(typeof handle.props.onKeyDown, "function", "resize handle can be adjusted with arrow keys");

  field.scrollHeight = 1000;
  ({ tree, textarea } = render(onSend));
  assert.equal(field.style.height, "388px", "textarea and handle together do not exceed half of an 800px viewport");
  assert.equal(field.style.overflowY, "auto", "text beyond the limit scrolls inside the textarea");

  handle.props.onPointerDown(pointerEvent(1, 100));
  handle.props.onPointerMove(pointerEvent(1, 120));
  ({ tree, textarea } = render(onSend));
  assert.equal(field.style.height, "368px", "dragging the top edge down moves it down and shrinks the box");
  handle = find(tree, (element) => element.props.role === "separator" && element.props["aria-label"] === "ปรับความสูงช่องข้อความ")!;
  handle.props.onPointerUp(pointerEvent(1, 120));
  assert.equal(capturedPointers.has(1), false, "pointer capture ends after release");

  ({ tree, textarea } = render(onSend));
  handle = find(tree, (element) => element.props.role === "separator" && element.props["aria-label"] === "ปรับความสูงช่องข้อความ")!;
  handle.props.onPointerDown(pointerEvent(2, 100));
  handle.props.onPointerMove(pointerEvent(2, 80));
  ({ tree, textarea } = render(onSend));
  assert.equal(field.style.height, "388px", "dragging the top edge up grows the box to the half-screen cap");
  handle = find(tree, (element) => element.props.role === "separator" && element.props["aria-label"] === "ปรับความสูงช่องข้อความ")!;
  handle.props.onPointerUp(pointerEvent(2, 80));

  ({ tree, textarea } = render(onSend));
  handle = find(tree, (element) => element.props.role === "separator" && element.props["aria-label"] === "ปรับความสูงช่องข้อความ")!;
  handle.props.onPointerDown(pointerEvent(3, 100));
  handle.props.onPointerMove(pointerEvent(3, 420));
  ({ tree, textarea } = render(onSend));
  assert.equal(field.style.height, "68px", "dragging the top edge down can shrink the box to the chosen height");
  handle = find(tree, (element) => element.props.role === "separator" && element.props["aria-label"] === "ปรับความสูงช่องข้อความ")!;
  let prevented = false;
  handle.props.onKeyDown({ key: "ArrowUp", preventDefault() { prevented = true; } });
  ({ tree, textarea } = render(onSend));
  assert.equal(prevented, true, "keyboard resize prevents page scrolling");
  assert.equal(field.style.height, "84px", "ArrowUp increases the textarea height");

  field.scrollHeight = 1000;
  textarea.props.onChange({ target: { value: "ข้อความที่ยาวเกินช่องที่ลากไว้" } });
  ({ tree, textarea } = render(onSend));
  assert.equal(field.style.height, "84px", "typing does not overwrite the manually chosen height");
  assert.equal(field.style.overflowY, "auto", "long text scrolls inside the resized textarea");

  tree.props.onSubmit({ preventDefault() {} });
  await new Promise((resolve) => setImmediate(resolve));
  field.scrollHeight = 42;
  ({ tree, textarea } = render(onSend));
  assert.equal(sent.length, 1, "existing submit flow still sends the message");
  assert.equal(sent[0].type, "text");
  assert.equal(field.style.height, "84px", "sending keeps the user's chosen height");

  Object.assign(React, originalHooks);
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else delete (globalThis as { window?: unknown }).window;
  console.log("ShopeeChatComposer resize behavior checks passed");
}

void main();
