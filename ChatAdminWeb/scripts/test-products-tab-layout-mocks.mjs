const cells = [];
let cursor = 0;

export function __beginRender() { cursor = 0; }
export function __cells() { return cells; }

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

export function useEffect(fn) {
  const index = cursor++;
  if (cells[index] === undefined) cells[index] = { kind: "effect", fn };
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
export const api = () => ({ get: async () => ({ data: { products: [], total: 0 } }) });
