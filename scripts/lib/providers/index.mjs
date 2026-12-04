// The provider is the AI tool that runs Alper. Only a provider that can read its own
// usage can measure cost. With any other provider, `alper cost` reports that it cannot
// measure, and brake 7 (the budget) is off.
//
// Which provider: `provider:` in alper.yaml, else ALPER_PROVIDER, else Claude Code when
// the CLI runs inside it (CLAUDECODE is set), else "unknown".

import { claudeCode } from "./claude-code.mjs";

const ADAPTERS = { "claude-code": claudeCode };

export function getProvider(config = {}, env = process.env) {
  const name = config.provider || env.ALPER_PROVIDER || (env.CLAUDECODE ? "claude-code" : "unknown");
  const make = ADAPTERS[name];
  if (!make) return { name, canMeasure: false, reason: `provider "${name}" cannot measure cost` };
  return { canMeasure: true, ...make(env) };
}
