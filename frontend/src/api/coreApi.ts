import { getApiBaseUrl, getAuthHeaders } from "./config";

export type AcquireMode = "auto" | "http" | "browser";

export interface DocumentSectionDto {
  sectionId: string;
  title: string;
  level: number;
  charCount: number;
  estimatedTokens: number;
  content: string;
}

export interface DocumentDto {
  id: string;
  taskId: string | null;
  sourceModule: string;
  url: string;
  canonicalUrl: string;
  doi: string | null;
  title: string;
  authorsJson: string;
  publishedAt: string | null;
  language: string | null;
  license: string | null;
  verificationStatus: string;
  summary: string | null;
  sectionsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ArtifactDto {
  id: string;
  documentId: string;
  rawPath: string;
  extractedPath: string | null;
  sectionsPath: string | null;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
}

export interface ExtractedLinkDto {
  url: string;
  title: string;
  kind?: "page" | "pdf" | "archive" | "dataset" | "image" | "video" | "audio";
}

export interface CleaningStatsDto {
  rawCharCount: number;
  cleanedCharCount: number;
  reductionPercent: number;
  removedNoiseLines: number;
  removedDuplicateLines: number;
  rawLinksCount: number;
  keptLinksCount: number;
  filteredLinksCount: number;
  qualityFlag: "ok" | "low_text" | "suspected_block";
}

export interface AcquireResponseDto {
  taskId: string;
  document: DocumentDto;
  artifact: ArtifactDto;
  contentKind?: string;
  fetcher: "http" | "browser";
  extractor: string;
  deduplicated: boolean;
  durationMs: number;
  cleanText?: string;
  markdown: string;
  sections: DocumentSectionDto[];
  links: ExtractedLinkDto[];
  cleaningStats?: CleaningStatsDto;
}

export interface AiProcessResponseDto {
  summary: string;
  keyPoints: string[];
  topics: string[];
  relevanceScore: number;
}

export interface LinkTriageDecisionDto {
  url: string;
  keep: boolean;
  score: number;
  reason: string;
}

export interface DocumentListItemDto {
  documentId: string;
  title: string;
  url: string;
  doi: string | null;
  sourceModule: string;
  verificationStatus: string;
  snippet: string;
  createdAt?: string;
  sectionsCount?: number;
}

export interface DocumentDetailDto {
  document: DocumentDto;
  artifact: ArtifactDto | null;
  verifications: Array<{
    id: string;
    level: string;
    tool: string;
    verdict: string;
    detailsJson: string;
    checkedAt: string;
  }>;
  cleanText?: string;
  markdown: string;
  sections: DocumentSectionDto[];
}

export function getRawArtifactUrl(artifactId: string): string {
  return `${getApiBaseUrl()}/api/artifacts/${encodeURIComponent(artifactId)}/raw`;
}

export async function acquireUrl(
  url: string,
  mode: AcquireMode,
): Promise<AcquireResponseDto> {
  const response = await fetch(`${getApiBaseUrl()}/api/core/acquire`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders(),
    },
    body: JSON.stringify({ url, mode }),
  });

  const data = (await response.json()) as AcquireResponseDto & {
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Failed to acquire URL.");
  }
  return data;
}

export async function processDocumentWithAi(
  documentId: string,
  goal: string,
): Promise<AiProcessResponseDto> {
  const response = await fetch(
    `${getApiBaseUrl()}/api/core/documents/${encodeURIComponent(documentId)}/ai-process`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ goal }),
    },
  );

  const data = (await response.json()) as AiProcessResponseDto & {
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "AI processing failed.");
  }
  return data;
}

export async function triageLinksWithAi(
  goal: string,
  links: ExtractedLinkDto[],
): Promise<LinkTriageDecisionDto[]> {
  const response = await fetch(`${getApiBaseUrl()}/api/core/ai/triage-links`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders(),
    },
    body: JSON.stringify({ goal, links }),
  });

  const data = (await response.json()) as {
    decisions?: LinkTriageDecisionDto[];
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "AI link triage failed.");
  }
  return data.decisions ?? [];
}

export async function fetchDocuments(
  query = "",
): Promise<DocumentListItemDto[]> {
  const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
  const response = await fetch(`${getApiBaseUrl()}/api/core/documents${qs}`, {
    headers: {
      ...getAuthHeaders(),
    },
  });

  if (!response.ok) {
    throw new Error("Unable to load documents from local library.");
  }

  const data = (await response.json()) as { items?: DocumentListItemDto[] };
  return data.items ?? [];
}

export async function fetchDocumentDetail(
  documentId: string,
): Promise<DocumentDetailDto> {
  const response = await fetch(
    `${getApiBaseUrl()}/api/core/documents/${encodeURIComponent(documentId)}`,
    {
      headers: {
        ...getAuthHeaders(),
      },
    },
  );

  const data = (await response.json()) as DocumentDetailDto & {
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Unable to load document details.");
  }
  return data;
}
