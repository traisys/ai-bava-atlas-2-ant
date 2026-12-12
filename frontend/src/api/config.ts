declare global {
  interface Window {
    __BAVA_ATLAS_CONFIG__?: {
      apiBaseUrl?: string;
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

export interface BackendHealthStatus {
  online: boolean;
  checkedAt: Date;
  apiBaseUrl: string;
}

export async function checkBackendHealth(): Promise<BackendHealthStatus> {
  const apiBaseUrl = getApiBaseUrl();

  try {
    const response = await fetch(`${apiBaseUrl}/api/health`, {
      method: "GET",
    });

    return {
      online: response.ok,
      checkedAt: new Date(),
      apiBaseUrl,
    };
  } catch {
    return {
      online: false,
      checkedAt: new Date(),
      apiBaseUrl,
    };
  }
}
