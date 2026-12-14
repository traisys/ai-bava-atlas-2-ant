declare global {
  interface Window {
    __BAVA_ATLAS_CONFIG__?: {
      apiBaseUrl?: string;
      apiToken?: string;
    };
    __BAVA_ATLAS_DESKTOP__?: {
      isDesktop: boolean;
      openStorageFolder: () => Promise<void>;
      openDataFolder: () => Promise<void>;
      openExternal: (url: string) => Promise<void>;
      getDesktopInfo: () => Promise<{
        version: string;
        isPortable: boolean;
        isPackaged: boolean;
        apiBaseUrl: string;
        storageDir: string;
        dataDir: string;
      }>;
    };
  }
}

export function getApiBaseUrl(): string {
  const runtimeUrl = window.__BAVA_ATLAS_CONFIG__?.apiBaseUrl?.trim();
  if (runtimeUrl) {
    return runtimeUrl.replace(/\/+$/, "");
  }

  const envUrl = import.meta.env.VITE_API_BASE_URL?.trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, "");
  }

  return "http://localhost:4000";
}

export function getAuthHeaders(): Record<string, string> {
  const token =
    window.__BAVA_ATLAS_CONFIG__?.apiToken?.trim() ||
    import.meta.env.VITE_BAVA_API_TOKEN?.trim() ||
    "";

  return token ? { Authorization: `Bearer ${token}` } : {};
}

export interface BackendHealthStatus {
  online: boolean;
  checkedAt: Date;
  apiBaseUrl: string;
  service?: string;
  authEnabled?: boolean;
  aiConnectorConfigured?: boolean;
  browserPool?: {
    active: number;
    queued: number;
    limit: number;
  };
  storage?: {
    tasksCount: number;
    documentsCount: number;
    artifactsCount: number;
  };
}

export interface AiConnectorTestResult {
  configured: boolean;
  reachable: boolean;
  latencyMs?: number;
  message: string;
}

export async function checkBackendHealth(): Promise<BackendHealthStatus> {
  const apiBaseUrl = getApiBaseUrl();

  try {
    const response = await fetch(`${apiBaseUrl}/api/health`, {
      method: "GET",
    });

    if (!response.ok) {
      return {
        online: false,
        checkedAt: new Date(),
        apiBaseUrl,
      };
    }

    const payload = (await response.json()) as {
      service?: string;
      authEnabled?: boolean;
      aiConnectorConfigured?: boolean;
      browserPool?: { active: number; queued: number; limit: number };
      storage?: {
        tasksCount: number;
        documentsCount: number;
        artifactsCount: number;
      };
    };

    return {
      online: true,
      checkedAt: new Date(),
      apiBaseUrl,
      service: payload.service,
      authEnabled: payload.authEnabled,
      aiConnectorConfigured: payload.aiConnectorConfigured,
      browserPool: payload.browserPool,
      storage: payload.storage,
    };
  } catch {
    return {
      online: false,
      checkedAt: new Date(),
      apiBaseUrl,
    };
  }
}

export async function testAiConnector(): Promise<AiConnectorTestResult> {
  const apiBaseUrl = getApiBaseUrl();

  try {
    const response = await fetch(`${apiBaseUrl}/api/core/ai/test`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...getAuthHeaders(),
      },
    });

    const data = (await response.json()) as AiConnectorTestResult;
    return data;
  } catch {
    return {
      configured: false,
      reachable: false,
      message: "Unable to connect to BavaAtlas backend.",
    };
  }
}
