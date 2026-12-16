import { coletar } from "./lib/radar/service";
const g = globalThis as typeof globalThis & { __radarTimer?: ReturnType<typeof setInterval> };
if (!g.__radarTimer) g.__radarTimer = setInterval(() => {
  coletar().catch(e => console.error("[radar]", e));
}, 15 * 60_000);
