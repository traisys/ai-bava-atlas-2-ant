import express from "express";

import { appConfig } from "./config/env";
import artifactsRouter from "./routes/artifacts.routes";
import collectorRouter from "./routes/collector.routes";
import coreRouter from "./routes/core.routes";
import healthRouter from "./routes/health.routes";
import huggingFaceRouter from "./routes/huggingface.routes";
import jobDetailExtractionRouter from "./routes/jobDetailExtraction.routes";
import manualUrlExtractionRouter from "./routes/manualUrlExtraction.routes";
import scienceRouter from "./routes/science.routes";
import searchHistoryRouter from "./routes/searchHistory.routes";
import settingsRouter from "./routes/settings.routes";
import srealityRouter from "./routes/sreality.routes";
import { createAuthMiddleware } from "./security/authMiddleware";

const app = express();

app.use((req, res, next) => {
  const requestOrigin = req.header("origin");
  const allowedOrigin =
    requestOrigin && appConfig.corsOrigins.includes(requestOrigin)
      ? requestOrigin
      : appConfig.corsOrigins[0] ?? "http://localhost:5173";

  res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");

  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }

  next();
});

app.use(express.json({ limit: "2mb" }));
app.use(createAuthMiddleware());

app.use("/api/health", healthRouter);
app.use("/api/core", coreRouter);
app.use("/api/artifacts", artifactsRouter);
app.use("/api/huggingface", huggingFaceRouter);
app.use("/api/science", scienceRouter);
app.use("/api/settings", settingsRouter);
app.use("/api/collect", collectorRouter);
app.use("/api/extract-details", jobDetailExtractionRouter);
app.use("/api/extract-manual-urls", manualUrlExtractionRouter);
app.use("/api/search-history", searchHistoryRouter);
app.use("/api/sreality", srealityRouter);

export default app;
