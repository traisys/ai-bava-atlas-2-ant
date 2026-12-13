import { extractJatsXml } from "../../extraction/jatsXmlExtractor";
import { splitMarkdownIntoSections } from "../../extraction/sectionSplitter";
import { cleanTextContent, markdownToCleanText } from "../../processing";
import type {
  BavaDatabase,
  DocumentRecord,
  VerificationStatus,
} from "../../storage/database";
import type { DocumentSection, FileStore } from "../../storage/fileStore";
import {
  VerificationEngine,
  type DoiVerificationResult,
} from "../../verification/VerificationEngine";
import { ApiGatewayClient } from "../api/ApiGatewayClient";

const EPMC_BASE_URL = "https://www.ebi.ac.uk/europepmc/webservices/rest";
const PUBMED_BASE_URL = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
const CLINICAL_TRIALS_BASE_URL = "https://clinicaltrials.gov/api/v2";
const OPENALEX_BASE_URL = "https://api.openalex.org";

export type SciencePortalSource =
  | "europepmc"
  | "pubmed"
  | "clinicaltrials"
  | "openalex";

export interface ScienceSearchParams {
  source?: SciencePortalSource;
  query: string;
  openAccessOnly?: boolean;
  fromYear?: number;
  journal?: string;
  limit?: number;
}

export interface ScienceArticleItem {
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

export interface CollectedScienceArticle {
  article: ScienceArticleItem;
  document: DocumentRecord;
  verification: DoiVerificationResult | null;
  cleanText: string;
  markdown: string;
  sections: DocumentSection[];
  fullTextFetched: boolean;
  sha256: string;
}

interface RawEpmcResult {
  id?: string;
  source?: string;
  pmid?: string;
  pmcid?: string;
  doi?: string;
  title?: string;
  authorString?: string;
  journalInfo?: {
    journal?: {
      title?: string;
    };
  };
  journalTitle?: string;
  pubYear?: string;
  isOpenAccess?: string;
  inEPMC?: string;
  citedByCount?: number;
  abstractText?: string;
}

interface RawEpmcSearchResponse {
  hitCount?: number;
  resultList?: {
    result?: RawEpmcResult[];
  };
}

interface RawClinicalTrialStudy {
  protocolSection?: {
    identificationModule?: {
      nctId?: string;
      briefTitle?: string;
      officialTitle?: string;
      organization?: { fullName?: string };
    };
    statusModule?: {
      overallStatus?: string;
      startDateStruct?: { date?: string };
    };
    descriptionModule?: {
      briefSummary?: string;
      detailedDescription?: string;
    };
    conditionsModule?: {
      conditions?: string[];
    };
    designModule?: {
      phases?: string[];
      studyType?: string;
    };
    eligibilityModule?: {
      eligibilityCriteria?: string;
    };
    armsInterventionsModule?: {
      interventions?: Array<{ type?: string; name?: string; description?: string }>;
    };
  };
}

interface RawOpenAlexWork {
  id?: string;
  doi?: string;
  title?: string;
  publication_year?: number;
  cited_by_count?: number;
  is_retracted?: boolean;
  open_access?: {
    is_oa?: boolean;
    oa_url?: string | null;
  };
  primary_location?: {
    landing_page_url?: string | null;
    source?: { display_name?: string };
  };
  authorships?: Array<{
    author?: { display_name?: string };
  }>;
  abstract_inverted_index?: Record<string, number[]>;
}

export function buildEuropePmcQuery(params: ScienceSearchParams): string {
  const parts: string[] = [];
  const baseQuery = params.query.trim();
  if (baseQuery) {
    parts.push(`(${baseQuery})`);
  }

  if (params.openAccessOnly !== false) {
    parts.push("OPEN_ACCESS:Y");
  }

  if (params.fromYear && Number.isFinite(params.fromYear)) {
    const year = Math.max(1900, Math.min(2100, Math.round(params.fromYear)));
    parts.push(`PUB_YEAR:[${year} TO 2099]`);
  }

  if (params.journal && params.journal.trim()) {
    const cleanJournal = params.journal.trim().replace(/"/g, "");
    parts.push(`JOURNAL:"${cleanJournal}"`);
  }

  return parts.join(" AND ") || "OPEN_ACCESS:Y";
}

export function reconstructOpenAlexAbstract(
  invertedIndex?: Record<string, number[]>,
): string {
  if (!invertedIndex || typeof invertedIndex !== "object") {
    return "";
  }

  const words: string[] = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === "number" && pos >= 0 && pos < 5000) {
        words[pos] = word;
      }
    }
  }

  return words.filter(Boolean).join(" ").trim();
}

function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export class ScienceService {
  public constructor(
    private readonly db: BavaDatabase,
    private readonly fileStore: FileStore,
    private readonly apiClient: ApiGatewayClient = new ApiGatewayClient(),
    private readonly verifier: VerificationEngine = new VerificationEngine(apiClient),
  ) {}

  public async searchArticles(params: ScienceSearchParams): Promise<{
    source: SciencePortalSource;
    hitCount: number;
    effectiveQuery: string;
    items: ScienceArticleItem[];
  }> {
    const source: SciencePortalSource = params.source ?? "europepmc";

    switch (source) {
      case "pubmed":
        return this.searchPubMed(params);
      case "clinicaltrials":
        return this.searchClinicalTrials(params);
      case "openalex":
        return this.searchOpenAlex(params);
      case "europepmc":
      default:
        return this.searchEuropePmc(params);
    }
  }

  private async searchEuropePmc(params: ScienceSearchParams): Promise<{
    source: SciencePortalSource;
    hitCount: number;
    effectiveQuery: string;
    items: ScienceArticleItem[];
  }> {
    const effectiveQuery = buildEuropePmcQuery(params);
    const limit = Math.max(1, Math.min(50, params.limit ?? 20));

    // Avoid heavy CITED sort when filtering by journal/abstract to prevent EPMC timeouts
    const qs = new URLSearchParams({
      query: effectiveQuery,
      format: "json",
      resultType: "core",
      pageSize: String(limit),
    });

    const url = `${EPMC_BASE_URL}/search?${qs.toString()}`;
    const payload = await this.apiClient.getJson<RawEpmcSearchResponse>(url, {
      timeoutMs: 30_000,
    });

    const rawList = payload.resultList?.result ?? [];
    const items: ScienceArticleItem[] = rawList
      .filter((item) => typeof item.title === "string" && item.title.trim().length > 0)
      .map((item) => {
        const id = item.id ?? item.pmid ?? item.pmcid ?? "";
        const pmcid = item.pmcid?.trim() || null;
        const pmid = item.pmid?.trim() || null;
        const doi = item.doi?.trim() || null;
        const isOpenAccess = item.isOpenAccess === "Y";
        const hasFullTextXml = Boolean(pmcid && (isOpenAccess || item.inEPMC === "Y"));

        const articleUrl = pmcid
          ? `https://europepmc.org/article/PMC/${pmcid.replace(/^PMC/i, "")}`
          : pmid
            ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`
            : doi
              ? `https://doi.org/${doi}`
              : `https://europepmc.org/article/MED/${id}`;

        const authors = (item.authorString ?? "")
          .split(",")
          .map((a) => a.trim().replace(/\.$/, ""))
          .filter(Boolean)
          .slice(0, 10);

        const journal =
          item.journalInfo?.journal?.title ??
          item.journalTitle ??
          "Europe PMC";

        return {
          id: id || doi || articleUrl,
          source: "Europe PMC",
          pmid,
          pmcid,
          doi,
          title: stripHtmlTags(item.title!),
          authors,
          journal,
          pubYear: item.pubYear ?? "",
          isOpenAccess,
          hasFullTextXml,
          citedByCount: Number(item.citedByCount ?? 0),
          abstract: item.abstractText ? stripHtmlTags(item.abstractText) : "",
          url: articleUrl,
        };
      });

    return {
      source: "europepmc",
      hitCount: Number(payload.hitCount ?? items.length),
      effectiveQuery,
      items,
    };
  }

  private async searchPubMed(params: ScienceSearchParams): Promise<{
    source: SciencePortalSource;
    hitCount: number;
    effectiveQuery: string;
    items: ScienceArticleItem[];
  }> {
    const limit = Math.max(1, Math.min(40, params.limit ?? 20));
    const termParts = [params.query.trim()];
    if (params.journal?.trim()) {
      termParts.push(`"${params.journal.trim()}"[Journal]`);
    }
    if (params.openAccessOnly !== false) {
      termParts.push("free full text[sb]");
    }
    const effectiveQuery = termParts.filter(Boolean).join(" AND ");

    const searchQs = new URLSearchParams({
      db: "pubmed",
      term: effectiveQuery,
      retmode: "json",
      retmax: String(limit),
      sort: "relevance",
    });
    if (params.fromYear && Number.isFinite(params.fromYear)) {
      searchQs.set("mindate", `${Math.round(params.fromYear)}/01/01`);
      searchQs.set("maxdate", "2099/12/31");
      searchQs.set("datetype", "pdat");
    }

    const searchData = await this.apiClient.getJson<{
      esearchresult?: { count?: string; idlist?: string[] };
    }>(`${PUBMED_BASE_URL}/esearch.fcgi?${searchQs.toString()}`, {
      timeoutMs: 25_000,
    });

    const ids = searchData.esearchresult?.idlist ?? [];
    const hitCount = Number(searchData.esearchresult?.count ?? ids.length);
    if (ids.length === 0) {
      return { source: "pubmed", hitCount, effectiveQuery, items: [] };
    }

    const summaryQs = new URLSearchParams({
      db: "pubmed",
      id: ids.join(","),
      retmode: "json",
    });
    const summaryData = await this.apiClient.getJson<{
      result?: Record<string, Record<string, unknown>>;
    }>(`${PUBMED_BASE_URL}/esummary.fcgi?${summaryQs.toString()}`, {
      timeoutMs: 25_000,
    });

    const resultMap = summaryData.result ?? {};
    const items: ScienceArticleItem[] = [];

    for (const pmid of ids) {
      const rec = resultMap[pmid];
      if (!rec || typeof rec.title !== "string") continue;

      const articleIds = Array.isArray(rec.articleids)
        ? (rec.articleids as Array<{ idtype?: string; value?: string }>)
        : [];
      const doi =
        articleIds.find((a) => a.idtype === "doi")?.value?.trim() || null;
      const pmcid =
        articleIds.find((a) => a.idtype === "pmc")?.value?.trim() || null;

      const authors = Array.isArray(rec.authors)
        ? (rec.authors as Array<{ name?: string }>)
            .map((a) => a.name?.trim() ?? "")
            .filter(Boolean)
            .slice(0, 10)
        : [];

      const pubDate = typeof rec.pubdate === "string" ? rec.pubdate : "";
      const yearMatch = pubDate.match(/\b(19|20)\d{2}\b/);

      items.push({
        id: `PMID:${pmid}`,
        source: "PubMed",
        pmid,
        pmcid,
        doi,
        title: stripHtmlTags(rec.title),
        authors,
        journal:
          typeof rec.fulljournalname === "string"
            ? rec.fulljournalname
            : typeof rec.source === "string"
              ? rec.source
              : "PubMed",
        pubYear: yearMatch ? yearMatch[0] : "",
        isOpenAccess: Boolean(pmcid),
        hasFullTextXml: Boolean(pmcid),
        citedByCount: 0,
        abstract: "",
        url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      });
    }

    return { source: "pubmed", hitCount, effectiveQuery, items };
  }

  private async searchClinicalTrials(params: ScienceSearchParams): Promise<{
    source: SciencePortalSource;
    hitCount: number;
    effectiveQuery: string;
    items: ScienceArticleItem[];
  }> {
    const limit = Math.max(1, Math.min(40, params.limit ?? 20));
    const effectiveQuery = params.query.trim();

    const qs = new URLSearchParams({
      "query.term": effectiveQuery,
      pageSize: String(limit),
      countTotal: "true",
    });

    const payload = await this.apiClient.getJson<{
      totalCount?: number;
      studies?: RawClinicalTrialStudy[];
    }>(`${CLINICAL_TRIALS_BASE_URL}/studies?${qs.toString()}`, {
      timeoutMs: 25_000,
    });

    const studies = payload.studies ?? [];
    const items: ScienceArticleItem[] = studies
      .map((study): ScienceArticleItem | null => {
        const idMod = study.protocolSection?.identificationModule;
        const statusMod = study.protocolSection?.statusModule;
        const descMod = study.protocolSection?.descriptionModule;
        const designMod = study.protocolSection?.designModule;
        const condMod = study.protocolSection?.conditionsModule;

        const nctId = idMod?.nctId ?? "";
        if (!nctId) return null;

        const startDate = statusMod?.startDateStruct?.date ?? "";
        const yearMatch = startDate.match(/\b(19|20)\d{2}\b/);
        const phases = (designMod?.phases ?? []).join(", ");
        const status = statusMod?.overallStatus ?? "";

        const summaryParts = [
          descMod?.briefSummary?.trim() ?? "",
          condMod?.conditions?.length
            ? `Conditions: ${condMod.conditions.join(", ")}`
            : "",
          phases ? `Phase: ${phases}` : "",
          status ? `Status: ${status}` : "",
        ].filter(Boolean);

        return {
          id: nctId,
          source: "ClinicalTrials.gov",
          pmid: null,
          pmcid: null,
          nctId,
          doi: null,
          title: idMod?.briefTitle || idMod?.officialTitle || nctId,
          authors: idMod?.organization?.fullName
            ? [idMod.organization.fullName]
            : [],
          journal: `ClinicalTrials.gov${status ? ` · ${status}` : ""}`,
          pubYear: yearMatch ? yearMatch[0] : "",
          isOpenAccess: true,
          hasFullTextXml: true,
          citedByCount: 0,
          abstract: summaryParts.join("\n\n"),
          url: `https://clinicaltrials.gov/study/${nctId}`,
        } satisfies ScienceArticleItem;
      })
      .filter((item): item is ScienceArticleItem => item !== null);

    return {
      source: "clinicaltrials",
      hitCount: Number(payload.totalCount ?? items.length),
      effectiveQuery,
      items,
    };
  }

  private async searchOpenAlex(params: ScienceSearchParams): Promise<{
    source: SciencePortalSource;
    hitCount: number;
    effectiveQuery: string;
    items: ScienceArticleItem[];
  }> {
    const limit = Math.max(1, Math.min(40, params.limit ?? 20));
    const effectiveQuery = params.query.trim();

    const filters: string[] = [];
    if (params.openAccessOnly !== false) {
      filters.push("is_oa:true");
    }
    if (params.fromYear && Number.isFinite(params.fromYear)) {
      filters.push(`from_publication_date:${Math.round(params.fromYear)}-01-01`);
    }

    const qs = new URLSearchParams({
      search: effectiveQuery,
      "per-page": String(limit),
    });
    if (filters.length > 0) {
      qs.set("filter", filters.join(","));
    }

    const payload = await this.apiClient.getJson<{
      meta?: { count?: number };
      results?: RawOpenAlexWork[];
    }>(`${OPENALEX_BASE_URL}/works?${qs.toString()}`, {
      timeoutMs: 25_000,
    });

    const works = payload.results ?? [];
    const items: ScienceArticleItem[] = works
      .filter((w) => typeof w.title === "string" && w.title.trim().length > 0)
      .map((w) => {
        const rawDoi = w.doi?.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "") || null;
        const authors = (w.authorships ?? [])
          .map((a) => a.author?.display_name?.trim() ?? "")
          .filter(Boolean)
          .slice(0, 10);

        return {
          id: w.id ?? rawDoi ?? w.title!,
          source: "OpenAlex",
          pmid: null,
          pmcid: null,
          doi: rawDoi,
          title: stripHtmlTags(w.title!),
          authors,
          journal: w.primary_location?.source?.display_name ?? "OpenAlex",
          pubYear: w.publication_year ? String(w.publication_year) : "",
          isOpenAccess: Boolean(w.open_access?.is_oa),
          hasFullTextXml: false,
          citedByCount: Number(w.cited_by_count ?? 0),
          abstract: reconstructOpenAlexAbstract(w.abstract_inverted_index),
          url:
            w.open_access?.oa_url ||
            w.primary_location?.landing_page_url ||
            (rawDoi ? `https://doi.org/${rawDoi}` : w.id ?? ""),
        };
      });

    return {
      source: "openalex",
      hitCount: Number(payload.meta?.count ?? items.length),
      effectiveQuery,
      items,
    };
  }

  public async verifyArticleDoi(doi: string): Promise<DoiVerificationResult> {
    return this.verifier.verifyDoi(doi);
  }

  /**
   * Fetches full structured text (JATS XML for PMC/Europe PMC, full trial record
   * for ClinicalTrials.gov, or structured abstract for PubMed/OpenAlex),
   * verifies DOI, saves immutable originals, and indexes in SQLite FTS5.
   */
  public async collectArticle(
    article: ScienceArticleItem,
    taskId?: string | null,
  ): Promise<CollectedScienceArticle> {
    let verification: DoiVerificationResult | null = null;
    if (article.doi) {
      verification = await this.verifier.verifyDoi(article.doi);
    }

    let rawBuffer: Buffer;
    let rawExt = "md";
    let rawCategory: "xml" | "html" = "html";
    let mimeType = "text/markdown";
    let markdown = "";
    let cleanText = "";
    let sections: DocumentSection[] = [];
    let fullTextFetched = false;

    // 1. ClinicalTrials.gov full protocol study JSON
    if (article.nctId) {
      try {
        const study = await this.apiClient.getJson<RawClinicalTrialStudy>(
          `${CLINICAL_TRIALS_BASE_URL}/studies/${encodeURIComponent(article.nctId)}`,
          { timeoutMs: 20_000 },
        );
        const p = study.protocolSection;
        const interventions = (p?.armsInterventionsModule?.interventions ?? [])
          .map((i) => `- ${i.type ?? "Intervention"}: ${i.name ?? ""}${i.description ? ` — ${i.description}` : ""}`)
          .join("\n");

        const trialMd = [
          `# ${article.title}`,
          "",
          `- **NCT ID:** ${article.nctId}`,
          `- **Status:** ${p?.statusModule?.overallStatus ?? "Unknown"}`,
          `- **Sponsor:** ${p?.identificationModule?.organization?.fullName ?? "Unknown"}`,
          `- **Conditions:** ${(p?.conditionsModule?.conditions ?? []).join(", ") || "Unspecified"}`,
          `- **Study Type / Phases:** ${p?.designModule?.studyType ?? ""} ${(p?.designModule?.phases ?? []).join(", ")}`.trim(),
          "",
          "## Brief Summary",
          p?.descriptionModule?.briefSummary ?? article.abstract,
          p?.descriptionModule?.detailedDescription
            ? `\n## Detailed Description\n${p.descriptionModule.detailedDescription}`
            : "",
          interventions ? `\n## Interventions\n${interventions}` : "",
          p?.eligibilityModule?.eligibilityCriteria
            ? `\n## Eligibility Criteria\n${p.eligibilityModule.eligibilityCriteria}`
            : "",
        ]
          .filter(Boolean)
          .join("\n");

        const cleaned = cleanTextContent(trialMd, true);
        markdown = cleaned.cleanedText;
        cleanText = markdownToCleanText(markdown);
        sections = splitMarkdownIntoSections(markdown, article.title);
        rawBuffer = Buffer.from(JSON.stringify(study, null, 2), "utf8");
        rawExt = "json";
        rawCategory = "xml";
        mimeType = "application/json";
        fullTextFetched = true;
      } catch {
        // fall through to abstract
      }
    }

    // 2. Europe PMC / PubMed Central JATS XML full text
    if (!fullTextFetched && article.pmcid) {
      const cleanPmcid = article.pmcid.toUpperCase().startsWith("PMC")
        ? article.pmcid.toUpperCase()
        : `PMC${article.pmcid}`;
      const xmlUrl = `${EPMC_BASE_URL}/${encodeURIComponent(cleanPmcid)}/fullTextXML`;

      try {
        const xmlText = await this.apiClient.getText(xmlUrl, {
          timeoutMs: 25_000,
          maxBytes: 15 * 1024 * 1024,
        });

        if (xmlText && xmlText.includes("<article")) {
          const extracted = extractJatsXml(xmlText, article.title);
          if (extracted.cleanText.length > 200) {
            rawBuffer = Buffer.from(xmlText, "utf8");
            rawExt = "xml";
            rawCategory = "xml";
            mimeType = "application/xml";
            markdown = extracted.markdown;
            cleanText = extracted.cleanText;
            sections = extracted.sections;
            fullTextFetched = true;
          }
        }
      } catch {
        // Fall back to abstract below if fullTextXML is unavailable
      }
    }

    // 3. Structured abstract fallback
    if (!fullTextFetched) {
      const fallbackMd = [
        `# ${article.title}`,
        "",
        `- **Source:** ${article.source}`,
        `- **Journal:** ${article.journal} (${article.pubYear || "n.d."})`,
        `- **Authors:** ${article.authors.join(", ") || "Unknown"}`,
        article.doi ? `- **DOI:** ${article.doi}` : "",
        article.pmcid ? `- **PMCID:** ${article.pmcid}` : "",
        article.pmid ? `- **PMID:** ${article.pmid}` : "",
        "",
        "## Abstract",
        "",
        article.abstract || "No abstract text available.",
      ]
        .filter((line) => line !== "")
        .join("\n");

      const cleaned = cleanTextContent(fallbackMd, true);
      markdown = cleaned.cleanedText;
      cleanText = markdownToCleanText(markdown);
      sections = splitMarkdownIntoSections(markdown, article.title);
      rawBuffer = Buffer.from(markdown, "utf8");
      rawExt = "md";
      rawCategory = "html";
      mimeType = "text/markdown";
    }

    const savedRaw = await this.fileStore.saveRawArtifact(
      rawCategory,
      rawExt,
      rawBuffer!,
    );

    const verificationStatus: VerificationStatus = verification
      ? verification.status
      : fullTextFetched
        ? "partially_verified"
        : "unverified";

    const doc = this.db.createDocument({
      taskId: taskId ?? null,
      sourceModule: "science",
      url: article.url,
      canonicalUrl: article.doi ? `https://doi.org/${article.doi}` : article.url,
      doi: article.doi,
      title: article.title,
      authors: article.authors,
      publishedAt: article.pubYear || null,
      language: "en",
      license: verification?.license ?? (article.isOpenAccess ? "open-access" : null),
      verificationStatus,
      summary: article.abstract
        ? article.abstract.slice(0, 400)
        : `${article.journal} (${article.pubYear})`,
      sectionsCount: sections.length,
    });

    const savedExtracted = await this.fileStore.saveExtractedDocument(
      doc.id,
      markdown,
      sections,
    );

    this.db.addArtifact({
      documentId: doc.id,
      rawPath: savedRaw.relativePath,
      extractedPath: savedExtracted.markdownRelativePath,
      sectionsPath: savedExtracted.sectionsRelativePath,
      mimeType,
      sizeBytes: savedRaw.sizeBytes,
      sha256: savedRaw.sha256,
    });

    this.db.addVerification({
      documentId: doc.id,
      level: "L1",
      tool: `${article.source.toLowerCase()}-integrity`,
      verdict: fullTextFetched ? "full_text_extracted" : "abstract_only",
      details: {
        sha256: savedRaw.sha256,
        pmcid: article.pmcid,
        nctId: article.nctId ?? null,
        sectionsCount: sections.length,
      },
    });

    if (verification) {
      for (const check of verification.checks) {
        this.db.addVerification({
          documentId: doc.id,
          level: check.level,
          tool: check.tool,
          verdict: check.verdict,
          details: check.details,
        });
      }
    }

    this.db.indexDocumentContent({
      documentId: doc.id,
      title: doc.title,
      summary: doc.summary,
      content: cleanText,
      doi: doc.doi,
      authors: article.authors,
    });

    return {
      article,
      document: doc,
      verification,
      cleanText,
      markdown,
      sections,
      fullTextFetched,
      sha256: savedRaw.sha256,
    };
  }
}
