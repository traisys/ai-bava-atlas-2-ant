import { ApiGatewayClient } from "../gateway/api/ApiGatewayClient";
import type { VerificationStatus } from "../storage/database";

export interface SourceVerificationCheck {
  level: "L2";
  tool: "openalex" | "crossref";
  verdict: string;
  details: Record<string, unknown>;
}

export interface DoiVerificationResult {
  doi: string;
  status: VerificationStatus;
  isRetracted: boolean;
  doiExists: boolean;
  license: string | null;
  citedByCount: number | null;
  openAccessUrl: string | null;
  checks: SourceVerificationCheck[];
  reason: string;
}

interface OpenAlexWork {
  id?: string;
  title?: string;
  is_retracted?: boolean;
  cited_by_count?: number;
  open_access?: {
    is_oa?: boolean;
    oa_url?: string | null;
  };
  primary_location?: {
    license?: string | null;
  };
}

interface CrossrefWorkResponse {
  message?: {
    DOI?: string;
    title?: string[];
    "update-to"?: Array<{ type?: string; label?: string }>;
    relation?: Record<string, unknown>;
  };
}

export class VerificationEngine {
  public constructor(
    private readonly apiClient: ApiGatewayClient = new ApiGatewayClient(),
  ) {}

  public async verifyDoi(rawDoi: string): Promise<DoiVerificationResult> {
    const doi = rawDoi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
    if (!doi) {
      return {
        doi: "",
        status: "unverified",
        isRetracted: false,
        doiExists: false,
        license: null,
        citedByCount: null,
        openAccessUrl: null,
        checks: [],
        reason: "No DOI available for external verification.",
      };
    }

    const checks: SourceVerificationCheck[] = [];
    let isRetracted = false;
    let doiExists = false;
    let license: string | null = null;
    let citedByCount: number | null = null;
    let openAccessUrl: string | null = null;

    // 1. OpenAlex (retraction flag, OA status, license, citations)
    try {
      const oaUrl = `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}`;
      const oa = await this.apiClient.getJson<OpenAlexWork>(oaUrl, {
        timeoutMs: 10_000,
      });

      doiExists = true;
      if (oa.is_retracted) {
        isRetracted = true;
      }
      license = oa.primary_location?.license ?? null;
      citedByCount =
        typeof oa.cited_by_count === "number" ? oa.cited_by_count : null;
      openAccessUrl = oa.open_access?.oa_url ?? null;

      checks.push({
        level: "L2",
        tool: "openalex",
        verdict: oa.is_retracted ? "retracted" : "verified",
        details: {
          openAlexId: oa.id ?? null,
          isRetracted: Boolean(oa.is_retracted),
          isOpenAccess: Boolean(oa.open_access?.is_oa),
          license,
          citedByCount,
        },
      });
    } catch (err) {
      checks.push({
        level: "L2",
        tool: "openalex",
        verdict: "lookup_failed",
        details: {
          error: err instanceof Error ? err.message : "OpenAlex lookup failed",
        },
      });
    }

    // 2. Crossref (authoritative DOI registry + retraction update markers)
    try {
      const crUrl = `https://api.crossref.org/works/${encodeURIComponent(doi)}`;
      const cr = await this.apiClient.getJson<CrossrefWorkResponse>(crUrl, {
        timeoutMs: 10_000,
      });

      if (cr.message?.DOI) {
        doiExists = true;
        const updates = cr.message["update-to"] ?? [];
        const hasRetractionNotice = updates.some((u) =>
          (u.type ?? u.label ?? "").toLowerCase().includes("retract"),
        );
        if (hasRetractionNotice) {
          isRetracted = true;
        }

        checks.push({
          level: "L2",
          tool: "crossref",
          verdict: hasRetractionNotice ? "retracted" : "verified",
          details: {
            doi: cr.message.DOI,
            hasRetractionNotice,
          },
        });
      }
    } catch (err) {
      checks.push({
        level: "L2",
        tool: "crossref",
        verdict: "lookup_failed",
        details: {
          error: err instanceof Error ? err.message : "Crossref lookup failed",
        },
      });
    }

    let status: VerificationStatus = "unverified";
    let reason = "DOI could not be confirmed via OpenAlex or Crossref.";

    if (isRetracted) {
      status = "retracted";
      reason = "Article is marked as RETRACTED in external registries.";
    } else if (doiExists) {
      status = "verified";
      reason = "DOI confirmed via OpenAlex/Crossref; no retraction found.";
    }

    return {
      doi,
      status,
      isRetracted,
      doiExists,
      license,
      citedByCount,
      openAccessUrl,
      checks,
      reason,
    };
  }
}
