// Scroll memory. The page scrolls inside panels, not the window, so a reload loses the
// position unless the page keeps it.
import { $ } from "./util.js";

const PANES = ["main"];
export const readScroll = () => {
  const o = {};
  PANES.forEach(k => { const e = $(k); o[k] = [e.scrollTop, e.scrollLeft]; });
  const g = document.querySelector(".graph-wrap"); if (g) o.graph = [g.scrollTop, g.scrollLeft];
  return o;
};
export const writeScroll = o => {
  if (!o) return;
  PANES.forEach(k => { if (o[k]) { $(k).scrollTop = o[k][0]; $(k).scrollLeft = o[k][1]; } });
  const g = document.querySelector(".graph-wrap"); if (g && o.graph) { g.scrollTop = o.graph[0]; g.scrollLeft = o.graph[1]; }
};
export const saveForReload = () => sessionStorage.setItem("alper.scroll", JSON.stringify({ hash: location.hash, s: readScroll() }));
export const loadAfterReload = () => {
  const o = JSON.parse(sessionStorage.getItem("alper.scroll") || "null");
  return o && o.hash === location.hash ? o.s : null;
};
