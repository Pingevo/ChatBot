import { register } from "node:module";
register(new URL("./test-products-tab-layout-hooks.mjs", import.meta.url));

async function main() {
const mocks = await import("./test-products-tab-layout-mocks.mjs");
const { ProductsTab } = await import("../src/components/chat/ProductsTab");

function* walk(node: any): Generator<any> {
  if (!node || typeof node !== "object") return;
  yield node;
  const children = node.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) yield* walk(child);
}

function findPath(node: any, predicate: (value: any) => boolean): any[] | undefined {
  if (!node || typeof node !== "object") return undefined;
  if (predicate(node)) return [node];
  const children = node.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const path = findPath(child, predicate);
    if (path) return [node, ...path];
  }
  return undefined;
}

function textContent(node: any): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node !== "object") return "";
  const children = node.props?.children;
  return (Array.isArray(children) ? children : [children]).map(textContent).join("");
}

function check(name: string, condition: boolean) {
  if (!condition) throw new Error(`FAIL ${name}`);
  console.log(`PASS ${name}`);
}

function render() {
  mocks.__beginRender();
  return ProductsTab({
    conversation: { platform: "shopee", shop_name: "BlackShark", shop_id: "" },
    onSendProduct: () => {},
  });
}

const loadingTree = render();
const loadingCount = findPath(loadingTree, (node) => node.type === "div"
  && String(node.props?.className || "").includes("text-[10px]")
  && textContent(node).includes("สินค้า"));
check("product count stays hidden while results are loading", !loadingCount);

const state = mocks.__cells().filter((cell: any) => cell.kind === "state");
state[0].value = [{ itemid: "product-1", name: "Black Shark GS3", price: 3490 }];
state[2].value = 67;
state[4].value = false;
const tree = render();

const scrollPath = findPath(tree, (node) => node.type === "div"
  && String(node.props?.className || "").includes("overflow-y-auto")
  && String(node.props?.className || "").includes("min-h-0"));
const scrollArea = scrollPath?.at(-1);
check("product cards render in a constrained scroll area", !!scrollArea);

const paginationPath = findPath(tree, (node) => node.type === "ui:Pagination");
const footer = paginationPath?.at(-2);
check("pagination renders in a fixed footer outside the product scroller",
  !!footer && String(footer.props?.className || "").includes("shrink-0")
    && !paginationPath?.includes(scrollArea));

const countPath = findPath(tree, (node) => node.type === "div"
  && String(node.props?.className || "").includes("text-[10px]")
  && textContent(node).includes("67 สินค้า · หน้า 1/4"));
check("product count and current page render in the header",
  !!countPath && !countPath.includes(scrollArea));

paginationPath?.at(-1)?.props?.onChange(2);
const pageTwo = render();
const pageTwoPagination = [...walk(pageTwo)].find((node) => node.type === "ui:Pagination");
check("pagination changes the selected page", pageTwoPagination?.props?.page === 2);

state[0].value = [];
state[2].value = 0;
state[3].value = 1;
const emptyTree = render();
const emptyCountPath = findPath(emptyTree, (node) => node.type === "div"
  && String(node.props?.className || "").includes("text-[10px]")
  && textContent(node).includes("0 สินค้า"));
check("empty results show a zero count without a zero-page label",
  !!emptyCountPath && !textContent(emptyCountPath.at(-1)).includes("หน้า 1/0"));

console.log("PASS product panel header/content/footer behavior");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
