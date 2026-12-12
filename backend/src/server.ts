import app from "./app";
import { appConfig } from "./config/env";
import { getBavaCore } from "./core/runtime";
import { SearchHistoryService } from "./services/SearchHistoryService";

async function startServer(): Promise<void> {
  await getBavaCore().initialize();
  await new SearchHistoryService().initialize();

  app.listen(appConfig.port, () => {
    console.log(
      `BavaAtlas Core backend listening on port ${appConfig.port} (browser limit: ${appConfig.maxBrowserPages})`,
    );
  });
}

void startServer();
