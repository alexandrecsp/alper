// The reader's view choices for this tab: the ticket view (graph or table) and whether the
// milestone details are open. Each setter keeps the choice in sessionStorage.

export let view = sessionStorage.getItem("alper.view") || "graph";
export let msOpen = sessionStorage.getItem("alper.msopen") === "1";
export function setView(v) { view = v; sessionStorage.setItem("alper.view", v); }
export function setMsOpen(open) { msOpen = open; sessionStorage.setItem("alper.msopen", open ? "1" : "0"); }
