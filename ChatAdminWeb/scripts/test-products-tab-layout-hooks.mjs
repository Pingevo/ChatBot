const MOCK_URL = new URL("./test-products-tab-layout-mocks.mjs", import.meta.url).href;

const TARGETS = [
  "/node_modules/react/index.",
  "/react/jsx-runtime.",
  "/react/jsx-dev-runtime.",
  "/react/cjs/",
  "/lucide-react/",
  "/src/components/ui/PlatformIcon.",
  "/src/components/ui/Pagination.",
  "/src/components/chat/ProductDetailsModal.",
  "/src/lib/apiClient.",
];

export async function resolve(specifier, context, nextResolve) {
  const resolved = await nextResolve(specifier, context);
  if (TARGETS.some((target) => resolved.url.includes(target))) {
    return { url: MOCK_URL, shortCircuit: true };
  }
  return resolved;
}
