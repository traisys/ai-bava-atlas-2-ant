import type { NextFunction, Request, Response } from "express";

import { appConfig } from "../config/env";

const PUBLIC_PATHS = new Set(["/api/health"]);

export function createAuthMiddleware(token: string = appConfig.apiToken) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!token || req.method === "OPTIONS" || PUBLIC_PATHS.has(req.path)) {
      next();
      return;
    }

    const header = req.header("authorization") ?? "";
    const expected = `Bearer ${token}`;

    if (header !== expected) {
      res.status(401).json({
        error: "unauthorized",
        message: "Valid Bearer token is required.",
      });
      return;
    }

    next();
  };
}
