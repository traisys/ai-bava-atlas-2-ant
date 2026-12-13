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
  isDataFile: boolean;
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
  dataFilesCount: number;
  dataFilesTotalBytes: number;
}

export interface HfDatasetPreviewDto {
  repoId: string;
  config: string;
  split: string;
  columns: string[];
  rows: Array<Record<string, string>>;
}

export interface HfDownloadResultDto {
  taskId: string;
  repoId: string;
  filePath: string;
  exportedPath: string;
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

export interface HfBundleDownloadResultDto {
  repoId: string;
  exportFolder: string;
  manifestPath: string;
  totalDownloaded: number;
  totalBytes: number;
  files: Array<{
    filePath: string;
    exportedPath: string;
    documentId: string;
    artifactId: string;
    sizeBytes: number;
    sha256: string;
  }>;
}

export function getArtifactDownloadUrl(
  artifactId: string,
  filename: string,
): string {
  const qs = new URLSearchParams({
    download: "1",
    filename,
  });
  return `${getApiBaseUrl()}/api/artifacts/${encodeURIComponent(artifactId)}/raw?${qs.toString()}`;
}

export function getHfStreamFileUrl(repoId: string, filePath: string): string {
  const qs = new URLSearchParams({ repoId, filePath });
  return `${getApiBaseUrl()}/api/huggingface/stream-file?${qs.toString()}`;
}

export function getHfStreamBundleUrl(repoId: string): string {
  const qs = new URLSearchParams({ repoId });
  return `${getApiBaseUrl()}/api/huggingface/stream-bundle?${qs.toString()}`;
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

export async function fetchHfDatasetPreview(
  repoId: string,
): Promise<HfDatasetPreviewDto> {
  const qs = new URLSearchParams({ id: repoId });
  const response = await fetch(
    `${getApiBaseUrl()}/api/huggingface/preview?${qs.toString()}`,
    { headers: { ...getAuthHeaders() } },
  );

  const data = (await response.json()) as HfDatasetPreviewDto & {
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Preview is not available for this dataset.");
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

export async function downloadHfDatasetBundle(
  repoId: string,
): Promise<HfBundleDownloadResultDto> {
  const response = await fetch(
    `${getApiBaseUrl()}/api/huggingface/download-bundle`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ repoId }),
    },
  );

  const data = (await response.json()) as HfBundleDownloadResultDto & {
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Dataset bundle download failed.");
  }

  return data;
}
