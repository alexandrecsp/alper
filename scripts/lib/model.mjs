// The model for an agent: the hub's `models` map entry, or null (the agent uses its own default).
export function modelFor(config, agent) {
  const m = config && config.models;
  if (!m || typeof m !== "object") return null;
  const v = m[agent];
  return typeof v === "string" && v.trim() ? v.trim() : null;
}
