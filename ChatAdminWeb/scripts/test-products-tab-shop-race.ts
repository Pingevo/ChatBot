import { register } from "node:module";
register(new URL("./test-products-tab-layout-hooks.mjs", import.meta.url));

async function main() {
  const mocks = await import("./test-products-tab-layout-mocks.mjs");
  const { ProductsTab } = await import("../src/components/chat/ProductsTab");
  const deferred: { shop: string; resolve: (value: any) => void }[] = [];
  let failures = 0;

  mocks.__reset();
  mocks.__setApiGet((_url: string, config: any) => new Promise((resolve) => {
    deferred.push({ shop: config.params.shop_name, resolve });
  }));

  function render(shop: string) {
    mocks.__beginRender();
    return ProductsTab({
      conversation: { platform: "shopee", shop_name: shop, shop_id: "" },
      onSendProduct: () => {},
    });
  }

  function findSearchInput(node: any): any {
    if (!node || typeof node !== "object") return undefined;
    if (node.type === "input" && node.props?.placeholder === "ค้นหาสินค้า...") return node;
    const children = node.props?.children;
    for (const child of Array.isArray(children) ? children : [children]) {
      const found = findSearchInput(child);
      if (found) return found;
    }
    return undefined;
  }

  function check(name: string, condition: boolean) {
    if (!condition) {
      failures++;
      console.error(`FAIL ${name}`);
    } else {
      console.log(`PASS ${name}`);
    }
  }

  const settle = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };

  render("Shop A");
  mocks.__runEffects();
  const requestsForA = deferred.filter((request) => request.shop === "Shop A");

  render("Shop B");
  mocks.__runEffects();
  const afterSwitch = mocks.__apiCalls().length;
  const requestForB = deferred.find((request) => request.shop === "Shop B");
  if (!requestForB) throw new Error("FAIL current shop request starts");
  requestForB.resolve({ data: { products: [{ itemid: "b-1", name: "Shop B product" }], total: 1 } });
  await settle();

  for (const request of requestsForA) {
    request.resolve({ data: { products: [{ itemid: "a-1", name: "Shop A product" }], total: 20 } });
  }
  await settle();

  const productState = mocks.__cells().filter((cell: any) => cell.kind === "state")[0];
  check("late Shop A responses do not replace Shop B products",
    productState.value[0]?.itemid === "b-1");

  await new Promise((resolve) => setTimeout(resolve, 350));
  const requestsAfterSwitch = mocks.__apiCalls().slice(afterSwitch);
  check("shop change cancels the old search debounce",
    requestsAfterSwitch.every((request: any) => request.params.shop_name === "Shop B"));

  mocks.__reset();
  const searchRequests: { query: string; resolve: (value: any) => void }[] = [];
  mocks.__setApiGet((_url: string, config: any) => new Promise((resolve) => {
    searchRequests.push({ query: config.params.search || "", resolve });
  }));
  const renderSearch = () => {
    mocks.__beginRender();
    return ProductsTab({
      conversation: { platform: "shopee", shop_name: "Shop A", shop_id: "" },
      onSendProduct: () => {},
    });
  };

  renderSearch();
  mocks.__runEffects();
  for (const request of searchRequests.filter((item) => item.query === "")) {
    request.resolve({ data: { products: [{ itemid: "base-1", name: "Base result" }], total: 1 } });
  }
  await settle();

  findSearchInput(renderSearch())?.props?.onChange({ target: { value: "old" } });
  renderSearch();
  mocks.__runEffects();
  await new Promise((resolve) => setTimeout(resolve, 350));
  const oldSearchRequest = searchRequests.find((request) => request.query === "old");
  if (!oldSearchRequest) throw new Error("FAIL old search request starts after debounce");

  findSearchInput(renderSearch())?.props?.onChange({ target: { value: "new" } });
  oldSearchRequest.resolve({ data: { products: [{ itemid: "old-1", name: "Old result" }], total: 1 } });
  await settle();
  const searchProducts = mocks.__cells().filter((cell: any) => cell.kind === "state")[0];
  check("old search response is ignored as soon as newer text is entered",
    searchProducts.value[0]?.itemid === "base-1");

  renderSearch();
  mocks.__runEffects();
  await new Promise((resolve) => setTimeout(resolve, 350));
  const newSearchRequest = searchRequests.find((request) => request.query === "new");
  if (!newSearchRequest) throw new Error("FAIL new search request starts after debounce");
  newSearchRequest.resolve({ data: { products: [{ itemid: "new-1", name: "New result" }], total: 1 } });
  await settle();
  check("new search response still replaces the previous results",
    searchProducts.value[0]?.itemid === "new-1");

  console.log("PASS product request race behavior");
  if (failures > 0) throw new Error(`${failures} product request race assertion(s) failed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
