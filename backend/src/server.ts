import app from "./app";
import { appConfig } from "./config/env";
import { getBavaCore } from "./core/runtime";
import { SearchHistoryService } from "./services/SearchHistoryService";

async function startServer(): Promise<void> {
  await getBavaCore().initialize();
  await new SearchHistoryService().initialize();

  const server = app.listen(appConfig.port, appConfig.host, () => {
    console.log(
      `BavaAtlas Core backend listening on http://${appConfig.host}:${appConfig.port} (browser limit: ${appConfig.maxBrowserPages})`,
    );
    if (typeof process.send === "function") {
      process.send({ type: "ready", host: appConfig.host, port: appConfig.port });
    }
  });

  const shutdown = (signal: string) => {
    console.log(`BavaAtlas Core backend shutting down (${signal})...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

startServer().catch((err) => {
  console.error("Failed to start BavaAtlas Core backend:", err);
  process.exit(1);
});
