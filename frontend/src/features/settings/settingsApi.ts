import { getApiBaseUrl, getAuthHeaders } from "../../api/config";

export type ExternalApiAuthType = "none" | "bearer" | "header";

export interface PublicExternalApiDto {
  id: string;
  name: string;
  baseUrl: string;
  testPath: string;
  authType: ExternalApiAuthType;
  authHeaderName: string;
  hasApiKey: boolean;
  maskedApiKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface SettingsResponseDto {
  aiConnector: {
    url: string;
    hasApiKey: boolean;
    maskedApiKey: string;
    timeoutMs: number;
  };
  huggingFace: {
    hasToken: boolean;
    maskedToken: string;
    exportDir?: string;
  };
  externalApis: PublicExternalApiDto[];
  limits?: {
    maxBrowserPages: number;
    browserTimeoutMs: number;
    maxHttpResponseBytes: number;
    maxDatasetDownloadBytes: number;
    authEnabled: boolean;
    storageDir: string;
  };
}

export interface ConnectionTestDto {
  reachable: boolean;
  latencyMs?: number;
  message: string;
}

export async function fetchSettings(): Promise<SettingsResponseDto> {
  const response = await fetch(`${getApiBaseUrl()}/api/settings`, {
    headers: { ...getAuthHeaders() },
  });
  const data = (await response.json()) as SettingsResponseDto & {
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Unable to load settings.");
  }
  return data;
}

export async function saveAiConnectorSettings(payload: {
  url: string;
  apiKey?: string;
  clearApiKey?: boolean;
  timeoutMs?: number;
}): Promise<SettingsResponseDto> {
  const response = await fetch(`${getApiBaseUrl()}/api/settings/ai-connector`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders(),
    },
    body: JSON.stringify(payload),
  });
  const data = (await response.json()) as SettingsResponseDto & {
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Unable to save AI Connector settings.");
  }
  return data;
}

export async function saveHuggingFaceSettings(payload: {
  token?: string;
  clearToken?: boolean;
  exportDir?: string;
}): Promise<SettingsResponseDto> {
  const response = await fetch(`${getApiBaseUrl()}/api/settings/huggingface`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders(),
    },
    body: JSON.stringify(payload),
  });
  const data = (await response.json()) as SettingsResponseDto & {
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Unable to save Hugging Face settings.");
  }
  return data;
}

export async function testHuggingFaceConnection(): Promise<ConnectionTestDto> {
  const response = await fetch(
    `${getApiBaseUrl()}/api/settings/huggingface/test`,
    {
      method: "POST",
      headers: { ...getAuthHeaders() },
    },
  );
  return (await response.json()) as ConnectionTestDto;
}

export async function saveExternalApiConnection(payload: {
  name: string;
  baseUrl: string;
  testPath?: string;
  authType: ExternalApiAuthType;
  authHeaderName?: string;
  apiKey?: string;
}): Promise<SettingsResponseDto> {
  const response = await fetch(`${getApiBaseUrl()}/api/settings/apis`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders(),
    },
    body: JSON.stringify(payload),
  });
  const data = (await response.json()) as {
    settings?: SettingsResponseDto;
    message?: string;
  };
  if (!response.ok || !data.settings) {
    throw new Error(data.message ?? "Unable to save API connection.");
  }
  return data.settings;
}

export async function deleteExternalApiConnection(
  id: string,
): Promise<SettingsResponseDto> {
  const response = await fetch(
    `${getApiBaseUrl()}/api/settings/apis/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      headers: { ...getAuthHeaders() },
    },
  );
  const data = (await response.json()) as {
    settings?: SettingsResponseDto;
    message?: string;
  };
  if (!response.ok || !data.settings) {
    throw new Error(data.message ?? "Unable to delete API connection.");
  }
  return data.settings;
}

export async function testExternalApiConnection(
  id: string,
): Promise<ConnectionTestDto> {
  const response = await fetch(
    `${getApiBaseUrl()}/api/settings/apis/${encodeURIComponent(id)}/test`,
    {
      method: "POST",
      headers: { ...getAuthHeaders() },
    },
  );
  return (await response.json()) as ConnectionTestDto;
}
