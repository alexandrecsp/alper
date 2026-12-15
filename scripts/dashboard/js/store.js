// The hub's state. The server embeds the first state in the page (window.__ALPER). Each
// load of the server's state.js gives a new state to setState. This page never writes it.

const BOOT = window.__ALPER;
export const STATE = BOOT.state;
export let HUB, SPECS, REPOS, LIM, HANDOFFS;
// New state replaces the old one in place: the page does not reload, so the live view keeps running.
export function setState(s) { HUB = s.hub; SPECS = s.specs; REPOS = s.repos; LIM = HUB.limits; HANDOFFS = s.handoffs || []; }
setState(STATE);
