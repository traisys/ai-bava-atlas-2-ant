import { getApiBaseUrl, getAuthHeaders } from "../../api/config";

export type BavaGuardCategory =
  | "threats"
  | "agents_tools"
  | "models"
  | "research_news";

export type BavaGuardSeverity = "critical" | "high" | "medium" | "low" | "info";

export interface BavaGuardSourceDto {
  id: string;
  name: string;
  category: BavaGuardCategory;
  kind: "json" | "rss" | "atom";
  homepageUrl: string;
  description: string;
  defaultEnabled: boolean;
}

export interface BavaGuardItemDto {
  id: string;
  sourceId: string;
  sourceName: string;
  category: BavaGuardCategory;
  title: string;
  url: string;
  summary: string;
  severity: BavaGuardSeverity;
  publishedAt: string;
  fetchedAt: string;
  tags: string[];
  metadata: Record<string, unknown>;
}

export interface BavaGuardSourceRunDto {
  sourceId: string;
  sourceName: string;
  category: BavaGuardCategory;
  ok: boolean;
  fetchedCount: number;
  newCount: number;
  durationMs: number;
  error?: string;
}

export interface BavaGuardRunDto {
  id: string;
  windowDays: number;
  sources: string[];
  totalFetched: number;
  newItems: number;
  status: "completed" | "partial" | "failed";
  sourceResults: BavaGuardSourceRunDto[];
  createdAt: string;
}

export interface BavaGuardItemsResponseDto {
  items: BavaGuardItemDto[];
  runs: BavaGuardRunDto[];
  totalStoredCount: number;
}

export interface BavaGuardRefreshResponseDto {
  run: BavaGuardRunDto;
  items: BavaGuardItemDto[];
  totalStoredCount: number;
}

export async function fetchBavaGuardSources(): Promise<BavaGuardSourceDto[]> {
  const response = await fetch(`${getApiBaseUrl()}/api/bavaguard/sources`, {
    headers: { ...getAuthHeaders() },
  });
  const data = (await response.json()) as {
    sources?: BavaGuardSourceDto[];
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error ?? "Failed to load BavaGuard sources.");
  }
  return data.sources ?? [];
}

export async function fetchBavaGuardItems(params: {
  category?: BavaGuardCategory;
  sourceIds?: string[];
  severity?: BavaGuardSeverity;
  windowDays?: number;
  query?: string;
  limit?: number;
} = {}): Promise<BavaGuardItemsResponseDto> {
  const qs = new URLSearchParams();
  if (params.category) qs.set("category", params.category);
  if (params.sourceIds && params.sourceIds.length > 0) {
    qs.set("sources", params.sourceIds.join(","));
  }
  if (params.severity) qs.set("severity", params.severity);
  if (params.windowDays) qs.set("windowDays", String(params.windowDays));
  if (params.query?.trim()) qs.set("q", params.query.trim());
  if (params.limit) qs.set("limit", String(params.limit));

  const response = await fetch(
    `${getApiBaseUrl()}/api/bavaguard/items?${qs.toString()}`,
    { headers: { ...getAuthHeaders() } },
  );
  const data = (await response.json()) as BavaGuardItemsResponseDto & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error ?? "Failed to load BavaGuard feed items.");
  }
  return data;
}

export async function refreshBavaGuardDigest(params: {
  windowDays: number;
  sourceIds: string[];
}): Promise<BavaGuardRefreshResponseDto> {
  const response = await fetch(`${getApiBaseUrl()}/api/bavaguard/refresh`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders(),
    },
    body: JSON.stringify(params),
  });
  const data = (await response.json()) as BavaGuardRefreshResponseDto & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error ?? "Failed to refresh BavaGuard digest.");
  }
  return data;
}

export function getBavaGuardExportUrl(params: {
  format: "md" | "json";
  category?: BavaGuardCategory;
  sourceIds?: string[];
  windowDays: number;
  query?: string;
}): string {
  const qs = new URLSearchParams({
    format: params.format,
    windowDays: String(params.windowDays),
  });
  if (params.category) qs.set("category", params.category);
  if (params.sourceIds && params.sourceIds.length > 0) {
    qs.set("sources", params.sourceIds.join(","));
  }
  if (params.query?.trim()) qs.set("q", params.query.trim());
  return `${getApiBaseUrl()}/api/bavaguard/export?${qs.toString()}`;
}
