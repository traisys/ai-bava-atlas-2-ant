import { UniversalAcquisitionService } from "../acquisition/UniversalAcquisitionService";
import { AiConnectorClient } from "../gateway/ai/AiConnectorClient";
import { BavaDatabase } from "../storage/database";
import { FileStore } from "../storage/fileStore";

export interface BavaCoreRuntime {
  database: BavaDatabase;
  fileStore: FileStore;
  aiConnector: AiConnectorClient;
  acquisition: UniversalAcquisitionService;
  initialize: () => Promise<void>;
}

let singleton: BavaCoreRuntime | null = null;

export function getBavaCore(): BavaCoreRuntime {
  if (!singleton) {
    const fileStore = new FileStore();
    const database = new BavaDatabase();
    const aiConnector = new AiConnectorClient();
    const acquisition = new UniversalAcquisitionService(database, fileStore);

    singleton = {
      database,
      fileStore,
      aiConnector,
      acquisition,
      initialize: async () => {
        await fileStore.ensureDirectories();
      },
    };
  }

  return singleton;
}
