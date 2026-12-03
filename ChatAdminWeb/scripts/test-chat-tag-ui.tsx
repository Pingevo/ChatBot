import nodeAssert from "node:assert/strict";
import Module from "node:module";
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Conversation, ChatMessage } from "../src/lib/types";

type ChatTag = { tag_id: string; name: string; color: string };
type Summary = (props: { tags: ChatTag[]; tagIds: string[]; className?: string }) => ReactNode;
type CreateForm = (props: {
  name: string;
  color: string;
  busy: boolean;
  onNameChange: (name: string) => void;
  onColorChange: (color: string) => void;
  onCreate: (name: string, color: string) => void;
}) => ReactNode;
type AssignmentPanel = (props: {
  tags: ChatTag[];
  tagIds: string[];
  canEdit: boolean;
  busy: boolean;
  error?: string;
  onToggle: (tagId: string, on: boolean) => void;
}) => ReactNode;

const failures: string[] = [];
let passed = 0;
let hookSlots: unknown[] = [];
let hookIndex = 0;
let hookTagRows: ChatTag[] = [];
const tagPatchCalls: Array<{ path: string; body: Record<string, unknown> }> = [];
const moduleLoader = Module as unknown as {
  _load: (request: string, parent: { filename?: string } | undefined, isMain: boolean) => unknown;
};
const originalLoad = moduleLoader._load;

moduleLoader._load = function (request, parent, isMain) {
  if (parent?.filename?.endsWith("useConversationTags.ts") && request === "react") {
    const react = originalLoad(request, parent, isMain) as Record<string, unknown>;
    return {
      ...react,
      useState(initial: unknown) {
        const slot = hookIndex++;
        if (!(slot in hookSlots)) hookSlots[slot] = initial;
        return [hookSlots[slot], (next: unknown) => {
          hookSlots[slot] = typeof next === "function" ? (next as (old: unknown) => unknown)(hookSlots[slot]) : next;
        }];
      },
      useEffect() { hookIndex++; },
      useCallback(callback: unknown) { hookIndex++; return callback; },
    };
  }
  if (parent?.filename?.endsWith("useConversationTags.ts") && request === "@/lib/apiClient") {
    return {
      api: () => ({
        get: async () => ({ data: { rows: hookTagRows, can_edit: true } }),
        patch: async (path: string, body: Record<string, unknown>) => { tagPatchCalls.push({ path, body }); },
      }),
    };
  }
  return originalLoad(request, parent, isMain);
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run();
    passed++;
  } catch (error) {
    failures.push(`${name}: ${(error as Error).message}`);
  }
}

function elements(node: ReactNode, predicate: (element: React.ReactElement) => boolean): React.ReactElement[] {
  if (Array.isArray(node)) return node.flatMap((child) => elements(child, predicate));
  if (!isValidElement(node)) return [];
  const element = node as React.ReactElement<{ children?: ReactNode }>;
  return [...(predicate(element) ? [element] : []), ...elements(element.props.children, predicate)];
}

async function main() {
  const tags: ChatTag[] = [
    { tag_id: "t1", name: "ติดตาม", color: "#2563eb" },
    { tag_id: "t2", name: "ด่วน", color: "#dc2626" },
    { tag_id: "t3", name: "รอข้อมูล", color: "#16a34a" },
  ];
  const chatList = await import("../src/components/chat/ChatList");
  const infoTab = await import("../src/components/chat/InfoTab");
  const tagsHook = await import("../src/lib/useConversationTags");
  const summary = (chatList as unknown as { ChatTagSummary?: Summary }).ChatTagSummary;
  const createForm = (chatList as unknown as { ChatTagCreateForm?: CreateForm }).ChatTagCreateForm;
  const assignmentPanel = (infoTab as unknown as { ChatTagAssignmentPanel?: AssignmentPanel }).ChatTagAssignmentPanel;

  await test("tickets tag editing follows the page-specific edit permission", async () => {
    hookSlots = [];
    hookIndex = 0;
    hookTagRows = tags;
    tagPatchCalls.length = 0;
    const manager = tagsHook.useConversationTags("tickets", false);
    await manager.reload();
    hookIndex = 0;
    const refreshed = tagsHook.useConversationTags("tickets", false);
    assert(!refreshed.canEdit, "tickets read-only users must not get tag assignment controls");
    await refreshed.toggleTag({ id: "conv-1", tag_ids: ["t1"] } as Conversation, "t2", true);
    assert(tagPatchCalls.length === 0, "read-only users must not send assignment mutations");
  });

  await test("shared assignment state adds, removes, and clears only the selected conversation", async () => {
    hookSlots = [];
    hookIndex = 0;
    hookTagRows = tags;
    tagPatchCalls.length = 0;
    let refreshes = 0;
    const changed = async () => { refreshes++; };
    let manager = tagsHook.useConversationTags("tickets", true, changed);
    await manager.reload();
    hookIndex = 0;
    manager = tagsHook.useConversationTags("tickets", true, changed);
    const conversation = { id: "conv-1", tag_ids: ["t1"] } as Conversation;
    await manager.toggleTag(conversation, "t2", true);
    assert(tagPatchCalls[0]?.path === "/conversation-tags", "assignment should use the existing route");
    nodeAssert.deepEqual(tagPatchCalls[0]?.body, { scope: "tickets", conversation_id: "conv-1", tag_id: "t2", on: true });
    hookIndex = 0;
    manager = tagsHook.useConversationTags("tickets", true, changed);
    nodeAssert.deepEqual(manager.tagIdsOf(conversation), ["t1", "t2"], "add should preserve current tags in shared state");
    await manager.toggleTag(conversation, "t1", false);
    hookIndex = 0;
    manager = tagsHook.useConversationTags("tickets", true, changed);
    nodeAssert.deepEqual(manager.tagIdsOf(conversation), ["t2"], "remove should preserve other tags in shared state");
    await manager.clearTags(conversation);
    hookIndex = 0;
    manager = tagsHook.useConversationTags("tickets", true, changed);
    nodeAssert.deepEqual(manager.tagIdsOf(conversation), [], "clear should update the shared state");
    assert(tagPatchCalls[2]?.body.clear === true, "clear should use the existing clear contract");
    assert(refreshes === 3, "each saved change should refresh the shared conversation list");
  });

  await test("BotWorker loads the same colored tag definitions and uses its existing scope", async () => {
    hookSlots = [];
    hookIndex = 0;
    hookTagRows = tags;
    tagPatchCalls.length = 0;
    let manager = tagsHook.useConversationTags("botworker", true);
    await manager.reload();
    hookIndex = 0;
    manager = tagsHook.useConversationTags("botworker", true);
    nodeAssert.deepEqual(manager.tags, tags, "BotWorker manager should load tag colors from the system list");
    await manager.toggleTag({ id: "conv-bot", tag_ids: [] } as unknown as Conversation, "t3", true);
    assert(tagPatchCalls[0]?.path === "/conversation-tags", "BotWorker assignment should use the existing route");
    assert(tagPatchCalls[0]?.body.scope === "botworker", "BotWorker assignment should retain its scope");
  });

  await test("Inbox row summarizes assigned tags with colors and count", () => {
    assert(typeof summary === "function", "ChatList must expose the tag summary used by Inbox rows");
    const props = { tags, tagIds: ["t1", "t2"], className: "ml-auto" };
    const tree = summary!(props);
    const markup = renderToStaticMarkup(tree as React.ReactElement);
    assert(markup.includes("2 แท็ก"), "row should show the number of assigned tags");
    assert(markup.includes("#2563eb") && markup.includes("#dc2626"), "row should show assigned tag colors");
    assert(markup.includes('aria-label="2 แท็ก: ติดตาม, ด่วน"'), "row count should announce its assigned tag names");
    assert(markup.includes("ml-auto"), "row summary should accept alignment from the Inbox row");
    const dots = elements(tree, (element) => element.type === "span" && !!(element.props as { style?: { backgroundColor?: string } }).style?.backgroundColor);
    assert(dots.length === 2 && dots.every((dot) => {
      const className = (dot.props as { className?: string }).className || "";
      return className.includes("h-2 w-2") && className.includes("border-border");
    }), "Inbox color dots should be visible at 8px with an outline");
  });

  await test("new tag form submits the chosen color with the trimmed name", () => {
    assert(typeof createForm === "function", "ChatList must expose its tag creation form");
    let selectedColor = "#64748b";
    let created: [string, string] | null = null;
    const props = {
      name: "  VIP  ",
      color: selectedColor,
      busy: false,
      onNameChange: () => {},
      onColorChange: (color: string) => { selectedColor = color; },
      onCreate: (name: string, color: string) => { created = [name, color]; },
    };
    const firstTree = createForm!(props);
    const formMarkup = renderToStaticMarkup(createElement(createForm!, props));
    assert(formMarkup.includes(">สี<"), "tag color picker should have a visible label");
    const colorInput = elements(firstTree, (element) => element.type === "input" && (element.props as { type?: string }).type === "color")[0];
    assert(colorInput, "tag creation form should provide a color picker");
    (colorInput.props as { onChange: (event: { target: { value: string } }) => void }).onChange({ target: { value: "#16a34a" } });
    const updatedTree = createForm!({ ...props, color: selectedColor });
    const form = elements(updatedTree, (element) => element.type === "form")[0];
    (form.props as { onSubmit: (event: { preventDefault: () => void }) => void }).onSubmit({ preventDefault() {} });
    nodeAssert.deepEqual(created, ["VIP", "#16a34a"], "create should submit the selected color with a trimmed name");
  });

  await test("Info Panel lists system tags and toggles only the selected assignment", () => {
    assert(typeof assignmentPanel === "function", "InfoTab must expose its tag assignment panel");
    let assigned = ["t1"];
    const changes: Array<[string, boolean]> = [];
    const props = {
      tags,
      tagIds: assigned,
      canEdit: true,
      busy: false,
      onToggle: (tagId: string, on: boolean) => {
        changes.push([tagId, on]);
        assigned = on ? [...new Set([...assigned, tagId])] : assigned.filter((id) => id !== tagId);
      },
    };
    const tree = assignmentPanel!(props);
    const markup = renderToStaticMarkup(createElement(assignmentPanel!, props));
    const colorDots = elements(tree, (element) => element.type === "span" && !!(element.props as { style?: { backgroundColor?: string } }).style?.backgroundColor);
    assert(colorDots.length === 4 && colorDots.every((dot) => {
      const className = (dot.props as { className?: string }).className || "";
      return className.includes("h-2 w-2") && className.includes("border-border");
    }), "Info Panel tag dots should match the visible Inbox dot size and outline");
    assert(markup.includes("ติดตาม") && markup.includes("ด่วน") && markup.includes("รอข้อมูล"), "picker should list every system tag");
    const checkboxes = elements(tree, (element) => element.type === "input" && (element.props as { type?: string }).type === "checkbox");
    assert(checkboxes.length === 3, "picker should render a checkbox for each system tag");
    const selected = checkboxes.find((element) => (element.props as { value?: string }).value === "t1");
    const unselected = checkboxes.find((element) => (element.props as { value?: string }).value === "t2");
    assert(selected && (selected.props as { checked?: boolean }).checked === true, "current assignment should be selected");
    assert(unselected && (unselected.props as { checked?: boolean }).checked === false, "unassigned tag should be unselected");
    (unselected!.props as { onChange: (event: { target: { checked: boolean } }) => void }).onChange({ target: { checked: true } });
    nodeAssert.deepEqual(changes, [["t2", true]], "selecting a tag should request adding only that tag");
    nodeAssert.deepEqual(assigned, ["t1", "t2"], "adding a tag should preserve existing assignments");

    const updatedTree = assignmentPanel!({ ...props, tagIds: assigned });
    const updatedSelected = elements(updatedTree, (element) => element.type === "input" && (element.props as { value?: string }).value === "t1")[0];
    (updatedSelected!.props as { onChange: (event: { target: { checked: boolean } }) => void }).onChange({ target: { checked: false } });
    nodeAssert.deepEqual(changes, [["t2", true], ["t1", false]], "unchecking a tag should request removing only that tag");
    nodeAssert.deepEqual(assigned, ["t2"], "removing a tag should preserve other assignments");
  });

  await test("Info Panel distinguishes an empty tag system from a failed tag-list request", () => {
    const emptyMarkup = renderToStaticMarkup(createElement(assignmentPanel!, {
      tags: [], tagIds: [], canEdit: true, busy: false, error: "", onToggle: () => {},
    }));
    const failedMarkup = renderToStaticMarkup(createElement(assignmentPanel!, {
      tags: [], tagIds: [], canEdit: true, busy: false, error: "โหลดรายการแท็กไม่สำเร็จ กรุณาลองอีกครั้ง", onToggle: () => {},
    }));
    assert(emptyMarkup.includes("ยังไม่มีแท็กในระบบ"), "empty system should say no tags exist");
    assert(failedMarkup.includes("โหลดรายการแท็กไม่สำเร็จ"), "failed load should tell the user the list did not load");
    assert(!failedMarkup.includes("ยังไม่มีแท็กในระบบ"), "failed load must not look like an empty tag system");
  });

  await test("tickets InfoTab renders the selected conversation's tag panel", () => {
    const conversation = {
      id: "conv-1", platform: "shopee", shop_id: "shop-1", shop_name: "ร้านทดสอบ",
      customer_id: "customer-1", customer_name: "ลูกค้าทดสอบ", status: "bot",
      last_message: "สวัสดี", last_timestamp: "2026-12-03T05:00:00.000Z",
      created_at: "2026-12-03T05:00:00.000Z", tag_ids: ["t2"],
    } as Conversation;
    const markup = renderToStaticMarkup(createElement(infoTab.InfoTab, {
      conversation,
      messages: [] as ChatMessage[],
      closeHistory: [],
      chatTagManager: {
        tags,
        canEdit: true,
        busy: false,
        error: "",
        tagIdsOf: (value: Conversation) => value.tag_ids || [],
        toggleTag: async () => {},
        clearTags: async () => {},
        reload: async () => {},
      },
    } as never));
    assert(markup.includes("แท็กแชท"), "InfoTab should include the chat tag section");
    assert(markup.includes("ด่วน"), "InfoTab should show the assigned tag name");
  });

  if (failures.length) throw new Error(`${passed} passed, ${failures.length} failed\n${failures.join("\n")}`);
  console.log(`PASS ${passed} InboxChat tag UI behavior cases`);
}

void main();
