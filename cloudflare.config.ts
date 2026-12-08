import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "sunday",
    compatibilityDate: "2026-12-08",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint,
    workersDev: true,
    assets: {
      directory: "./public",
      binding: "ASSETS",
      runWorkerFirst: ["/ws", "/api/*", "/health"],
    },
    exports: {
      WorldRoom: exports.durableObject({
        storage: "sqlite",
      }),
    },
    env: {
      WORLD_ROOM: bindings.durableObject({
        worker: "sunday",
        exportName: "WorldRoom",
      }),
    },
    observability: {
      enabled: true,
      logs: {
        enabled: true,
        headSamplingRate: 1,
        persist: true,
        invocationLogs: true,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.1,
        persist: true,
      },
    },
  },
});
