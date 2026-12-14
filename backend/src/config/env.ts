import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export interface AppConfig {
  port: number;
  host: string;
  corsOrigins: string[];
  apiToken: string;
  maxBrowserPages: number;
  browserTimeoutMs: number;
  maxHttpResponseBytes: number;
  storageDir: string;
  dataDir: string;
  frontendDistDir: string;
  playwrightChannel: string;
  aiConnectorUrl: string;
  aiConnectorApiKey: string;
  aiConnectorTimeoutMs: number;
  hfToken: string;
  maxDatasetDownloadBytes: number;
}

function findProjectRoot(): string {
  const candidates = [
    path.resolve(__dirname, "../../.."),
    path.resolve(__dirname, "../../../.."),
    process.cwd(),
    path.resolve(process.cwd(), ".."),
  ];

  for (const dir of candidates) {
    if (existsSync(path.join(dir, "package.json")) && existsSync(path.join(dir, "backend"))) {
      return dir;
    }
  }

  return process.cwd();
}

function loadDotEnvIfPresent(rootDir: string): void {
  const explicitEnv = process.env.BAVA_ENV_FILE?.trim();
  const envPath = explicitEnv ? path.resolve(explicitEnv) : path.join(rootDir, ".env");
  if (!existsSync(envPath)) {
    return;
  }

  try {
    const content = readFileSync(envPath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) {
        continue;
      }

      const eqIndex = line.indexOf("=");
      if (eqIndex <= 0) {
        continue;
      }

      const key = line.slice(0, eqIndex).trim();
      let value = line.slice(eqIndex + 1).trim();
      if (
        (value.startsWith("\"") && value.endsWith("\"")) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }

      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  } catch {
    // Ignore unreadable .env and fall back to process.env defaults.
  }
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const projectRoot = findProjectRoot();
loadDotEnvIfPresent(projectRoot);

export function loadConfig(): AppConfig {
  const corsRaw =
    process.env.CORS_ORIGINS ??
    "http://localhost:5173,http://127.0.0.1:5173";

  const storageDirEnv = process.env.STORAGE_DIR?.trim();
  const storageDir = storageDirEnv
    ? path.resolve(storageDirEnv)
    : path.join(projectRoot, "storage");

  const dataDirEnv = process.env.DATA_DIR?.trim();
  const dataDir = dataDirEnv
    ? path.resolve(dataDirEnv)
    : path.join(projectRoot, "data");

  const frontendDistEnv = process.env.FRONTEND_DIST_DIR?.trim();
  const frontendDistDir = frontendDistEnv ? path.resolve(frontendDistEnv) : "";

  return {
    port: parsePositiveInt(process.env.PORT, 4000),
    host: (process.env.HOST ?? "127.0.0.1").trim() || "127.0.0.1",
    corsOrigins: corsRaw
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
    apiToken: (process.env.BAVA_API_TOKEN ?? "").trim(),
    maxBrowserPages: parsePositiveInt(process.env.MAX_BROWSER_PAGES, 2),
    browserTimeoutMs: parsePositiveInt(process.env.BROWSER_TIMEOUT_MS, 30_000),
    maxHttpResponseBytes: parsePositiveInt(
      process.env.MAX_HTTP_RESPONSE_BYTES,
      15 * 1024 * 1024,
    ),
    storageDir,
    dataDir,
    frontendDistDir,
    playwrightChannel: (process.env.PLAYWRIGHT_CHANNEL ?? "").trim(),
    aiConnectorUrl: (process.env.AI_CONNECTOR_URL ?? "").trim(),
    aiConnectorApiKey: (process.env.AI_CONNECTOR_API_KEY ?? "").trim(),
    aiConnectorTimeoutMs: parsePositiveInt(
      process.env.AI_CONNECTOR_TIMEOUT_MS,
      45_000,
    ),
    hfToken: (process.env.HF_TOKEN ?? "").trim(),
    maxDatasetDownloadBytes: parsePositiveInt(
      process.env.MAX_DATASET_DOWNLOAD_BYTES,
      500 * 1024 * 1024,
    ),
  };
}

export const appConfig = loadConfig();
