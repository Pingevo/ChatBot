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
  console.log("PASS product request race behavior");
  if (failures > 0) throw new Error(`${failures} product request race assertion(s) failed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
