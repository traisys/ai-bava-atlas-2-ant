import type { NextFunction, Request, Response } from "express";

import { appConfig } from "../config/env";
import { getBavaCore } from "../core/runtime";
import { getBrowserPoolStats } from "../services/BrowserService";

export class HealthController {
  public check = (
    _req: Request,
    res: Response,
    _next: NextFunction,
  ): void => {
    const core = getBavaCore();
    const storage = core.database.getStats();

    res.json({
      status: "ok",
      service: "BavaAtlas Core API",
      authEnabled: appConfig.apiToken.length > 0,
      aiConnectorConfigured: core.aiConnector.isConfigured(),
      browserPool: getBrowserPoolStats(),
      storage: {
        tasksCount: storage.tasksCount,
        documentsCount: storage.documentsCount,
        artifactsCount: storage.artifactsCount,
      },
    });
  };
}
