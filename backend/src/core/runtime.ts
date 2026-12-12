import { UniversalAcquisitionService } from "../acquisition/UniversalAcquisitionService";
import { AiConnectorClient } from "../gateway/ai/AiConnectorClient";
import { ApiGatewayClient } from "../gateway/api/ApiGatewayClient";
import { HuggingFaceService } from "../gateway/huggingface/HuggingFaceService";
import { BavaDatabase } from "../storage/database";
import { FileStore } from "../storage/fileStore";

export interface BavaCoreRuntime {
  database: BavaDatabase;
  fileStore: FileStore;
  aiConnector: AiConnectorClient;
  apiGateway: ApiGatewayClient;
  acquisition: UniversalAcquisitionService;
  huggingFace: HuggingFaceService;
  initialize: () => Promise<void>;
}

let singleton: BavaCoreRuntime | null = null;

export function getBavaCore(): BavaCoreRuntime {
  if (!singleton) {
    const fileStore = new FileStore();
    const database = new BavaDatabase();
    const aiConnector = new AiConnectorClient();
    const apiGateway = new ApiGatewayClient();
    const acquisition = new UniversalAcquisitionService(database, fileStore);
    const huggingFace = new HuggingFaceService(database, fileStore, apiGateway);

    singleton = {
      database,
      fileStore,
      aiConnector,
      apiGateway,
      acquisition,
      huggingFace,
      initialize: async () => {
        await fileStore.ensureDirectories();
      },
    };
  }

  return singleton;
}
