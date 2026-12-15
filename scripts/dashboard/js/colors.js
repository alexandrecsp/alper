// The live view's colors, as values for canvas drawing. Gold stays for stops.

export const OC = {
  ink: "#ece6da", ink2: "#a89f90", ink3: "#6e6556", todo: "#7a7264", run: "#9aa8ff", done: "#7fd9c4", stop: "#f5c46a", ver: "#8f7d5a",
  /* Live view only. Gold stays for stops. */
  find: "#e39b7b", follow: "#b9a3e3", file: "#cfc6b6", fileEdge: "#6f8f88", wire: "#4a4238", tree: "#8a7f6e"
};
export const tColor = st => st === "done" ? OC.done : st === "in-progress" ? OC.run : st === "blocked" ? OC.stop : OC.todo;
export const mColor = m => m.stopReason ? OC.stop : m.phase === "done" ? OC.done : m.phase !== "pending" ? OC.run : OC.todo;
