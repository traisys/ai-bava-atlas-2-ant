import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  shell,
} from "electron";

const DEFAULT_PORT = 4000;
const HOST = "127.0.0.1";

let mainWindow: BrowserWindow | null = null;
let backendProcess: ChildProcess | null = null;
let isQuitting = false;
let activePort = DEFAULT_PORT;
let baseDataDir = "";
let storageDir = "";
let dataDir = "";

function isPortableMode(): boolean {
  return Boolean(process.env.PORTABLE_EXECUTABLE_DIR);
}

function resolveBaseDataDir(): string {
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR?.trim();
  if (portableDir) {
    return path.resolve(portableDir);
  }

  if (app.isPackaged) {
    return app.getPath("userData");
  }

  return path.resolve(__dirname, "../..");
}

function resolveBackendEntry(): string {
  if (app.isPackaged) {
    return path.join(app.getAppPath(), "backend", "dist", "backend", "src", "server.js");
  }

  return path.resolve(__dirname, "../../backend/dist/backend/src/server.js");
}

function resolveFrontendDistDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "frontend-dist");
  }

  return path.resolve(__dirname, "../../frontend/dist");
}

function resolvePdfWorkerScript(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "workers", "pdf_extractor", "extract_pdf.py");
  }

  return path.resolve(__dirname, "../../workers/pdf_extractor/extract_pdf.py");
}

function resolveAppIcon(): string | undefined {
  const candidates = app.isPackaged
    ? [
        path.join(process.resourcesPath, "assets", "icon.ico"),
        path.join(process.resourcesPath, "assets", "icon.png"),
        path.join(app.getAppPath(), "electron", "assets", "icon.ico"),
        path.join(app.getAppPath(), "electron", "assets", "icon.png"),
      ]
    : [
        path.resolve(__dirname, "../assets/icon.ico"),
        path.resolve(__dirname, "../assets/icon.png"),
        path.resolve(__dirname, "../../frontend/src/assets/web-app-manifest-512x512.png"),
      ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

function isPortAvailable(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, host);
  });
}

async function findAvailablePort(preferredPort: number): Promise<number> {
  for (let candidate = preferredPort; candidate < preferredPort + 25; candidate += 1) {
    if (await isPortAvailable(candidate, HOST)) {
      return candidate;
    }
  }

  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, HOST, () => {
      const address = server.address();
      if (address && typeof address === "object") {
        const picked = address.port;
        server.close(() => resolve(picked));
      } else {
        server.close(() => reject(new Error("Unable to allocate local port.")));
      }
    });
  });
}

async function waitForBackendHealth(
  url: string,
  timeoutMs: number,
  getEarlyExitError: () => string | null,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const earlyError = getEarlyExitError();
    if (earlyError) {
      throw new Error(earlyError);
    }

    try {
      const response = await fetch(`${url}/api/health`, {
        method: "GET",
      });
      if (response.ok) {
        return;
      }
    } catch {
      // Backend still starting up.
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`Timed out waiting for BavaAtlas Core backend at ${url}/api/health`);
}

function startBackendProcess(port: number): {
  proc: ChildProcess;
  getEarlyExitError: () => string | null;
} {
  const backendEntry = resolveBackendEntry();
  if (!existsSync(backendEntry)) {
    throw new Error(`Backend entry not found: ${backendEntry}`);
  }

  const frontendDistDir = resolveFrontendDistDir();
  const pdfWorkerScript = resolvePdfWorkerScript();
  const envFile = path.join(baseDataDir, ".env");

  mkdirSync(storageDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    HOST,
    PORT: String(port),
    STORAGE_DIR: storageDir,
    DATA_DIR: dataDir,
    BAVA_ENV_FILE: envFile,
    FRONTEND_DIST_DIR: frontendDistDir,
    PDF_WORKER_SCRIPT: pdfWorkerScript,
    PLAYWRIGHT_CHANNEL: process.env.PLAYWRIGHT_CHANNEL || "auto",
  };

  const recentLogs: string[] = [];
  const pushLog = (prefix: string, chunk: Buffer) => {
    const text = chunk.toString("utf8").trim();
    if (!text) {
      return;
    }
    for (const line of text.split(/\r?\n/)) {
      recentLogs.push(`${prefix}${line}`);
      if (recentLogs.length > 40) {
        recentLogs.shift();
      }
    }
  };

  let earlyExitError: string | null = null;

  const proc = spawn(process.execPath, [backendEntry], {
    cwd: baseDataDir,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    windowsHide: true,
  });

  proc.stdout?.on("data", (chunk: Buffer) => {
    pushLog("[stdout] ", chunk);
    if (!app.isPackaged) {
      process.stdout.write(chunk);
    }
  });

  proc.stderr?.on("data", (chunk: Buffer) => {
    pushLog("[stderr] ", chunk);
    if (!app.isPackaged) {
      process.stderr.write(chunk);
    }
  });

  proc.on("exit", (code, signal) => {
    if (!isQuitting) {
      earlyExitError = `BavaAtlas Core backend exited unexpectedly (code=${code}, signal=${signal}).\n\n${recentLogs.slice(-15).join("\n")}`;
    }
    if (backendProcess === proc) {
      backendProcess = null;
    }
  });

  backendProcess = proc;

  return {
    proc,
    getEarlyExitError: () => earlyExitError,
  };
}

function stopBackendProcess(): void {
  const proc = backendProcess;
  if (!proc || proc.killed) {
    return;
  }

  backendProcess = null;
  try {
    proc.kill("SIGTERM");
  } catch {
    // Ignore if already exited.
  }

  setTimeout(() => {
    if (proc.exitCode === null) {
      try {
        proc.kill("SIGKILL");
      } catch {
        // Ignore if already exited.
      }
    }
  }, 2000).unref();
}

function buildLoadingDataUrl(): string {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>BavaAtlas</title>
  <style>
    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      background: radial-gradient(circle at top left, #fff2d8 0%, #f7f2e8 36%, #eef4f7 100%);
      color: #172033;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      -webkit-app-region: drag;
      user-select: none;
    }
    .card {
      text-align: center;
      padding: 32px 44px;
      border-radius: 16px;
      background: rgba(255, 255, 255, 0.88);
      border: 1px solid #d5e0e5;
      box-shadow: 0 12px 34px rgba(34, 55, 92, 0.08);
    }
    .logo {
      width: 48px;
      height: 48px;
      margin: 0 auto 14px;
      filter: drop-shadow(0 6px 14px rgba(15, 118, 110, 0.24));
    }
    .spinner {
      width: 24px;
      height: 24px;
      margin: 14px auto 0;
      border: 2.5px solid rgba(15, 118, 110, 0.18);
      border-top-color: #0f766e;
      border-radius: 50%;
      animation: spin 0.85s linear infinite;
    }
    h1 {
      font-size: 19px;
      font-weight: 700;
      margin: 0 0 4px;
      letter-spacing: -0.02em;
    }
    p {
      font-size: 13px;
      color: #526173;
      margin: 0;
    }
    @keyframes spin {
      to { transform: rotate(360deg); }
    }
  </style>
</head>
<body>
  <div class="card">
    <svg class="logo" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="#0f766e" />
      <circle cx="16" cy="16" r="9" fill="none" stroke="#ffffff" stroke-width="1.8" opacity="0.9" />
      <path d="M16 9.5L19.2 16L16 22.5L12.8 16L16 9.5Z" fill="#ffffff" />
      <circle cx="16" cy="16" r="1.8" fill="#0f766e" />
    </svg>
    <h1>BavaAtlas</h1>
    <p>Starting local core service...</p>
    <div class="spinner"></div>
  </div>
</body>
</html>`;

  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function setupApplicationMenu(): void {
  // Remove the classic Windows File/Edit/View/Help bar for a clean modern desktop look.
  Menu.setApplicationMenu(null);
}

function registerIpcHandlers(apiBaseUrl: string): void {
  ipcMain.handle("bava:open-storage", async () => {
    await shell.openPath(storageDir);
  });

  ipcMain.handle("bava:open-data", async () => {
    await shell.openPath(dataDir);
  });

  ipcMain.handle("bava:open-external", async (_event, targetUrl: string) => {
    if (typeof targetUrl === "string" && /^https?:\/\//i.test(targetUrl)) {
      await shell.openExternal(targetUrl);
    }
  });

  ipcMain.handle("bava:get-info", () => ({
    version: app.getVersion(),
    isPortable: isPortableMode(),
    isPackaged: app.isPackaged,
    apiBaseUrl,
    storageDir,
    dataDir,
  }));
}

function createMainWindow(apiBaseUrl: string): BrowserWindow {
  const preloadPath = path.join(__dirname, "preload.js");
  const iconPath = resolveAppIcon();

  const win = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    title: "BavaAtlas",
    backgroundColor: "#f7f2e8",
    autoHideMenuBar: true,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#00000000",
      symbolColor: "#172033",
      height: 38,
    },
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      additionalArguments: [
        `--bava-api-url=${apiBaseUrl}`,
        ...(process.env.BAVA_API_TOKEN
          ? [`--bava-api-token=${process.env.BAVA_API_TOKEN}`]
          : []),
      ],
    },
  });

  win.setMenuBarVisibility(false);

  // Keep useful keyboard shortcuts (Reload, DevTools, Zoom) without showing a classic menu bar.
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") {
      return;
    }

    if (input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i")) {
      win.webContents.toggleDevTools();
      event.preventDefault();
    } else if (input.key === "F5" || (input.control && input.key.toLowerCase() === "r")) {
      win.webContents.reload();
      event.preventDefault();
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(apiBaseUrl)) {
      void shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });

  win.on("closed", () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  mainWindow = win;
  return win;
}

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }
  });

  app.on("before-quit", () => {
    isQuitting = true;
    stopBackendProcess();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  void app.whenReady().then(async () => {
    baseDataDir = resolveBaseDataDir();
    storageDir = path.join(baseDataDir, "storage");
    dataDir = path.join(baseDataDir, "data");

    try {
      const externalViteUrl = process.env.ELECTRON_RENDERER_URL?.trim();
      const preferredPort = Number.parseInt(process.env.PORT ?? "", 10) || DEFAULT_PORT;
      activePort = await findAvailablePort(preferredPort);

      const apiBaseUrl = `http://${HOST}:${activePort}`;
      setupApplicationMenu();
      registerIpcHandlers(apiBaseUrl);

      const win = createMainWindow(apiBaseUrl);
      await win.loadURL(buildLoadingDataUrl());

      const { getEarlyExitError } = startBackendProcess(activePort);
      await waitForBackendHealth(apiBaseUrl, 25_000, getEarlyExitError);

      const targetUrl = externalViteUrl || apiBaseUrl;
      await win.loadURL(targetUrl);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      dialog.showErrorBox("BavaAtlas Startup Error", message);
      isQuitting = true;
      stopBackendProcess();
      app.quit();
    }
  });
}
