const cells = [];
let cursor = 0;
const apiCalls = [];
let apiGet = async () => ({ data: { products: [], total: 0 } });

export function __beginRender() {
  cursor = 0;
  for (const cell of cells) if (cell?.kind === "effect") cell.pending = false;
}
export function __cells() { return cells; }
export function __reset() {
  for (const cell of cells) if (cell?.kind === "effect") cell.cleanup?.();
  cells.length = 0;
  cursor = 0;
  apiCalls.length = 0;
  apiGet = async () => ({ data: { products: [], total: 0 } });
}
export function __runEffects() {
  for (const cell of cells) {
    if (cell?.kind !== "effect" || !cell.pending) continue;
    cell.cleanup?.();
    cell.cleanup = cell.nextEffect() || null;
    cell.deps = cell.nextDeps;
    cell.initialized = true;
    cell.pending = false;
  }
}
export function __setApiGet(handler) { apiGet = handler; }
export function __apiCalls() { return apiCalls; }

export function useState(initial) {
  const index = cursor++;
  if (cells[index] === undefined) {
    cells[index] = { kind: "state", value: typeof initial === "function" ? initial() : initial };
  }
  const set = (value) => {
    cells[index].value = typeof value === "function" ? value(cells[index].value) : value;
  };
  return [cells[index].value, set];
}

export function useRef(initial) {
  const index = cursor++;
  if (cells[index] === undefined) cells[index] = { kind: "ref", value: { current: initial } };
  return cells[index].value;
}

export function useEffect(effect, deps) {
  const index = cursor++;
  if (cells[index] === undefined) {
    cells[index] = { kind: "effect", cleanup: null, deps: undefined, initialized: false };
  }
  const cell = cells[index];
  const changed = !cell.initialized || !deps || !cell.deps
    || deps.length !== cell.deps.length
    || deps.some((dep, i) => !Object.is(dep, cell.deps[i]));
  cell.nextEffect = effect;
  cell.nextDeps = deps;
  if (changed) cell.pending = true;
}

export function useCallback(fn) { cursor++; return fn; }

export const Fragment = "__fragment__";
const reactNs = { Fragment, useState, useEffect, useCallback };
export default reactNs;

export function jsx(type, props, key) { return { type, props: props || {}, key: key ?? null }; }
export const jsxs = jsx;
export const jsxDEV = jsx;

export const Search = "ic:Search";
export const Send = "ic:Send";
export const Ticket = "ic:Ticket";
export const Package = "ic:Package";
export const Loader2 = "ic:Loader2";
export const PlatformIcon = "ui:PlatformIcon";
export const Pagination = "ui:Pagination";
export const ProductDetailsModal = "ui:ProductDetailsModal";
export const api = () => ({ get: (url, config) => {
  const call = { url, ...(config || {}) };
  apiCalls.push(call);
  return apiGet(url, config || {});
} });
