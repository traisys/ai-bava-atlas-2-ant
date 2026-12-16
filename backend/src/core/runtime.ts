import { ResearchBundleService } from "../acquisition/ResearchBundleService";
import { UniversalAcquisitionService } from "../acquisition/UniversalAcquisitionService";
import { GuardrailsService } from "./guardrails";
import { AiConnectorClient } from "../gateway/ai/AiConnectorClient";
import { ApiGatewayClient } from "../gateway/api/ApiGatewayClient";
import { BavaGuardFeedService } from "../gateway/bavaguard/BavaGuardFeedService";
import { HuggingFaceService } from "../gateway/huggingface/HuggingFaceService";
import { ScienceService } from "../gateway/science/ScienceService";
import { BavaDatabase } from "../storage/database";
import { FileStore } from "../storage/fileStore";
import { SettingsStore } from "../storage/settingsStore";
import { VerificationEngine } from "../verification/VerificationEngine";

export interface BavaCoreRuntime {
  database: BavaDatabase;
  fileStore: FileStore;
  settings: SettingsStore;
  guardrails: GuardrailsService;
  verification: VerificationEngine;
  aiConnector: AiConnectorClient;
  apiGateway: ApiGatewayClient;
  acquisition: UniversalAcquisitionService;
  bundles: ResearchBundleService;
  huggingFace: HuggingFaceService;
  science: ScienceService;
  bavaGuard: BavaGuardFeedService;
  initialize: () => Promise<void>;
}

let singleton: BavaCoreRuntime | null = null;

export function getBavaCore(): BavaCoreRuntime {
  if (!singleton) {
    const fileStore = new FileStore();
    const database = new BavaDatabase();
    const settings = new SettingsStore();
    const guardrails = new GuardrailsService(database);
    const apiGateway = new ApiGatewayClient();
    const verification = new VerificationEngine(apiGateway);
    const aiConnector = new AiConnectorClient(() =>
      settings.getAiConnectorConfig(),
    );
    const acquisition = new UniversalAcquisitionService(database, fileStore);
    const bundles = new ResearchBundleService(database, acquisition, aiConnector);
    const huggingFace = new HuggingFaceService(
      database,
      fileStore,
      apiGateway,
      () => settings.getHuggingFaceToken(),
      () => settings.getDatasetsExportDir(),
    );
    const science = new ScienceService(database, fileStore, apiGateway);
    const bavaGuard = new BavaGuardFeedService(database, apiGateway, () =>
      settings.getHuggingFaceToken(),
    );

    singleton = {
      database,
      fileStore,
      settings,
      guardrails,
      verification,
      aiConnector,
      apiGateway,
      acquisition,
      bundles,
      huggingFace,
      science,
      bavaGuard,
      initialize: async () => {
        await fileStore.ensureDirectories();
      },
    };
  }

  return singleton;
}
