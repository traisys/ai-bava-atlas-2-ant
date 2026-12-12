import { getApiBaseUrl, getAuthHeaders } from "../../api/config";
import type { LinkTriageDecisionDto } from "../../api/coreApi";

export type HfSortField = "downloads" | "likes" | "lastModified";

export interface HfDatasetSummaryDto {
  id: string;
  author: string;
  downloads: number;
  likes: number;
  lastModified: string | null;
  gated: boolean;
  license: string | null;
  tags: string[];
  description: string;
  url: string;
}

export interface HfDatasetFileDto {
  path: string;
  size: number;
  oid: string | null;
  lfs: boolean;
}

export interface HfDatasetDetailDto {
  id: string;
  sha: string | null;
  author: string;
  downloads: number;
  likes: number;
  lastModified: string | null;
  gated: boolean;
  license: string | null;
  tags: string[];
  url: string;
  readme: string;
  files: HfDatasetFileDto[];
}

export interface HfDownloadResultDto {
  taskId: string;
  repoId: string;
  filePath: string;
  document: {
    id: string;
    title: string;
  };
  artifact: {
    id: string;
    sha256: string;
    sizeBytes: number;
    rawPath: string;
  };
  deduplicated: boolean;
  durationMs: number;
  previewText: string;
}

export async function searchHfDatasets(params: {
  query: string;
  sort: HfSortField;
  limit: number;
}): Promise<HfDatasetSummaryDto[]> {
  const qs = new URLSearchParams({
    q: params.query.trim(),
    sort: params.sort,
    limit: String(params.limit),
  });

  const response = await fetch(
    `${getApiBaseUrl()}/api/huggingface/datasets?${qs.toString()}`,
    { headers: { ...getAuthHeaders() } },
  );

  const data = (await response.json()) as {
    items?: HfDatasetSummaryDto[];
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Hugging Face dataset search failed.");
  }

  return data.items ?? [];
}

export async function fetchHfDatasetDetail(
  repoId: string,
): Promise<HfDatasetDetailDto> {
  const qs = new URLSearchParams({ id: repoId });
  const response = await fetch(
    `${getApiBaseUrl()}/api/huggingface/dataset?${qs.toString()}`,
    { headers: { ...getAuthHeaders() } },
  );

  const data = (await response.json()) as HfDatasetDetailDto & {
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Unable to load dataset details.");
  }

  return data;
}

export async function triageHfDatasets(
  goal: string,
  datasets: HfDatasetSummaryDto[],
): Promise<LinkTriageDecisionDto[]> {
  const response = await fetch(`${getApiBaseUrl()}/api/huggingface/triage`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders(),
    },
    body: JSON.stringify({ goal, datasets }),
  });

  const data = (await response.json()) as {
    decisions?: LinkTriageDecisionDto[];
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "AI Connector triage failed.");
  }

  return data.decisions ?? [];
}

export async function downloadHfDatasetFile(
  repoId: string,
  filePath: string,
): Promise<HfDownloadResultDto> {
  const response = await fetch(`${getApiBaseUrl()}/api/huggingface/download`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders(),
    },
    body: JSON.stringify({ repoId, filePath }),
  });

  const data = (await response.json()) as HfDownloadResultDto & {
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Dataset file download failed.");
  }

  return data;
}
