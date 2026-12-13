import { getApiBaseUrl, getAuthHeaders } from "../../api/config";
import type { LinkTriageDecisionDto } from "../../api/coreApi";

export type SciencePortalSource =
  | "europepmc"
  | "pubmed"
  | "clinicaltrials"
  | "openalex";

export interface ScienceArticleDto {
  id: string;
  source: string;
  pmid: string | null;
  pmcid: string | null;
  nctId?: string | null;
  doi: string | null;
  title: string;
  authors: string[];
  journal: string;
  pubYear: string;
  isOpenAccess: boolean;
  hasFullTextXml: boolean;
  citedByCount: number;
  abstract: string;
  url: string;
}

export interface ScienceSearchResponseDto {
  hitCount: number;
  effectiveQuery: string;
  items: ScienceArticleDto[];
}

export interface DoiVerificationDto {
  doi: string;
  status: string;
  isRetracted: boolean;
  doiExists: boolean;
  license: string | null;
  citedByCount: number | null;
  reason: string;
}

export async function searchScienceArticles(params: {
  source: SciencePortalSource;
  query: string;
  openAccessOnly: boolean;
  fromYear?: number;
  journal?: string;
  limit: number;
}): Promise<ScienceSearchResponseDto> {
  const qs = new URLSearchParams({
    source: params.source,
    q: params.query.trim(),
    oa: params.openAccessOnly ? "1" : "0",
    limit: String(params.limit),
  });
  if (params.fromYear) {
    qs.set("fromYear", String(params.fromYear));
  }
  if (params.journal?.trim()) {
    qs.set("journal", params.journal.trim());
  }

  const response = await fetch(
    `${getApiBaseUrl()}/api/science/search?${qs.toString()}`,
    { headers: { ...getAuthHeaders() } },
  );
  const data = (await response.json()) as ScienceSearchResponseDto & {
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Europe PMC search failed.");
  }
  return data;
}

export async function verifyScienceDois(
  dois: string[],
): Promise<DoiVerificationDto[]> {
  const response = await fetch(`${getApiBaseUrl()}/api/science/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders(),
    },
    body: JSON.stringify({ dois }),
  });

  const data = (await response.json()) as {
    items?: DoiVerificationDto[];
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "DOI verification failed.");
  }
  return data.items ?? [];
}

export async function triageScienceArticles(
  goal: string,
  articles: ScienceArticleDto[],
): Promise<LinkTriageDecisionDto[]> {
  const response = await fetch(`${getApiBaseUrl()}/api/science/triage`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders(),
    },
    body: JSON.stringify({ goal, articles }),
  });

  const data = (await response.json()) as {
    decisions?: LinkTriageDecisionDto[];
    message?: string;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "AI triage failed.");
  }
  return data.decisions ?? [];
}

export function getScienceExportZipUrl(): string {
  return `${getApiBaseUrl()}/api/science/export-zip`;
}
