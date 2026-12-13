import { UniversalAcquisitionService } from "../acquisition/UniversalAcquisitionService";
import { AiConnectorClient } from "../gateway/ai/AiConnectorClient";
import { ApiGatewayClient } from "../gateway/api/ApiGatewayClient";
import { HuggingFaceService } from "../gateway/huggingface/HuggingFaceService";
import { ScienceService } from "../gateway/science/ScienceService";
import { BavaDatabase } from "../storage/database";
import { FileStore } from "../storage/fileStore";
import { SettingsStore } from "../storage/settingsStore";

export interface BavaCoreRuntime {
  database: BavaDatabase;
  fileStore: FileStore;
  settings: SettingsStore;
  aiConnector: AiConnectorClient;
  apiGateway: ApiGatewayClient;
  acquisition: UniversalAcquisitionService;
  huggingFace: HuggingFaceService;
  science: ScienceService;
  initialize: () => Promise<void>;
}

let singleton: BavaCoreRuntime | null = null;

export function getBavaCore(): BavaCoreRuntime {
  if (!singleton) {
    const fileStore = new FileStore();
    const database = new BavaDatabase();
    const settings = new SettingsStore();
    const aiConnector = new AiConnectorClient(() =>
      settings.getAiConnectorConfig(),
    );
    const apiGateway = new ApiGatewayClient();
    const acquisition = new UniversalAcquisitionService(database, fileStore);
    const huggingFace = new HuggingFaceService(
      database,
      fileStore,
      apiGateway,
      () => settings.getHuggingFaceToken(),
      () => settings.getDatasetsExportDir(),
    );
    const science = new ScienceService(database, fileStore, apiGateway);

    singleton = {
      database,
      fileStore,
      settings,
      aiConnector,
      apiGateway,
      acquisition,
      huggingFace,
      science,
      initialize: async () => {
        await fileStore.ensureDirectories();
      },
    };
  }

  return singleton;
}
