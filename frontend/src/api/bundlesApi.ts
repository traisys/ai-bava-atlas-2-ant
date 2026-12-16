import { getApiBaseUrl, getAuthHeaders } from "./config";

export interface ResearchBundleItemSummaryDto {
  title: string;
  url: string;
  sourceName: string;
  publishedAt: string | null;
  fetcher: "summary" | "http" | "browser" | "fallback";
  chars: number;
  ok: boolean;
  error?: string;
}

export interface ResearchBundleSummaryDto {
  id: string;
  module: string;
  title: string;
  topic: string;
  items: ResearchBundleItemSummaryDto[];
  rawChars: number;
  synthesisMarkdown: string | null;
  synthesisTopic: string | null;
  synthesisChunks: number;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchBundleDto extends ResearchBundleSummaryDto {
  rawMarkdown: string;
}

export interface BundleSourceInputDto {
  title: string;
  url: string;
  sourceName?: string;
  publishedAt?: string | null;
  summary?: string;
}

export async function listResearchBundles(
  moduleName?: string,
  limit = 15,
): Promise<ResearchBundleSummaryDto[]> {
  const qs = new URLSearchParams({ limit: String(limit) });
  if (moduleName) qs.set("module", moduleName);

  const response = await fetch(`${getApiBaseUrl()}/api/bundles?${qs.toString()}`, {
    headers: { ...getAuthHeaders() },
  });
  const data = (await response.json()) as {
    bundles?: ResearchBundleSummaryDto[];
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error ?? "Failed to list research bundles.");
  }
  return data.bundles ?? [];
}

export async function fetchResearchBundleById(
  bundleId: string,
): Promise<ResearchBundleDto> {
  const response = await fetch(
    `${getApiBaseUrl()}/api/bundles/${encodeURIComponent(bundleId)}`,
    { headers: { ...getAuthHeaders() } },
  );
  const data = (await response.json()) as {
    bundle?: ResearchBundleDto;
    error?: string;
  };
  if (!response.ok || !data.bundle) {
    throw new Error(data.error ?? "Failed to load research bundle.");
  }
  return data.bundle;
}

export async function buildResearchBundle(params: {
  module: string;
  title?: string;
  topic?: string;
  items: BundleSourceInputDto[];
  fetchFullPages: boolean;
}): Promise<ResearchBundleDto> {
  const response = await fetch(`${getApiBaseUrl()}/api/bundles/build`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders(),
    },
    body: JSON.stringify(params),
  });
  const data = (await response.json()) as {
    bundle?: ResearchBundleDto;
    error?: string;
  };
  if (!response.ok || !data.bundle) {
    throw new Error(data.error ?? "Failed to build raw research bundle.");
  }
  return data.bundle;
}

export async function synthesizeResearchBundle(
  bundleId: string,
  topic: string,
): Promise<ResearchBundleDto> {
  const response = await fetch(
    `${getApiBaseUrl()}/api/bundles/${encodeURIComponent(bundleId)}/synthesize`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ topic }),
    },
  );
  const data = (await response.json()) as {
    bundle?: ResearchBundleDto;
    error?: string;
  };
  if (!response.ok || !data.bundle) {
    throw new Error(data.error ?? "AI synthesis failed.");
  }
  return data.bundle;
}

export async function deleteResearchBundle(bundleId: string): Promise<void> {
  const response = await fetch(
    `${getApiBaseUrl()}/api/bundles/${encodeURIComponent(bundleId)}`,
    {
      method: "DELETE",
      headers: { ...getAuthHeaders() },
    },
  );
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? "Failed to delete research bundle.");
  }
}
