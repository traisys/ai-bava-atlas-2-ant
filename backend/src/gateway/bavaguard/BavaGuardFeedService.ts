import crypto from "node:crypto";

import type {
  BavaDatabase,
  BavaGuardCategory,
  BavaGuardItemRecord,
  BavaGuardRunRecord,
  BavaGuardSeverity,
  BavaGuardSourceRunResult,
} from "../../storage/database";
import { ApiGatewayClient } from "../api/ApiGatewayClient";

export type BavaGuardSourceId =
  | "cisa_kev"
  | "nvd_cve"
  | "github_advisories"
  | "mitre_atlas"
  | "sigmahq"
  | "github_ai_security"
  | "hf_models_compact"
  | "arxiv_security_ai"
  | "ms_security_blog"
  | "ms_msrc"
  | "bleepingcomputer"
  | "thehackernews";

export interface BavaGuardSourceDefinition {
  id: BavaGuardSourceId;
  name: string;
  category: BavaGuardCategory;
  kind: "json" | "rss" | "atom";
  homepageUrl: string;
  description: string;
  defaultEnabled: boolean;
}

export interface RefreshBavaGuardInput {
  windowDays?: number;
  sourceIds?: BavaGuardSourceId[];
}

export interface RefreshBavaGuardResult {
  run: BavaGuardRunRecord;
  items: BavaGuardItemRecord[];
  totalStoredCount: number;
}

type DraftItem = Omit<BavaGuardItemRecord, "fetchedAt">;

export const BAVAGUARD_SOURCES: BavaGuardSourceDefinition[] = [
  {
    id: "cisa_kev",
    name: "CISA KEV",
    category: "threats",
    kind: "json",
    homepageUrl: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
    description: "Known Exploited Vulnerabilities catalog — confirmed active exploitation.",
    defaultEnabled: true,
  },
  {
    id: "nvd_cve",
    name: "NIST NVD (CVE)",
    category: "threats",
    kind: "json",
    homepageUrl: "https://nvd.nist.gov/",
    description: "Recent Critical & High CVEs from the National Vulnerability Database.",
    defaultEnabled: true,
  },
  {
    id: "github_advisories",
    name: "GitHub Advisories",
    category: "threats",
    kind: "json",
    homepageUrl: "https://github.com/advisories",
    description: "Reviewed security advisories across npm, PyPI, NuGet, Go, and Rust.",
    defaultEnabled: true,
  },
  {
    id: "mitre_atlas",
    name: "MITRE ATLAS",
    category: "agents_tools",
    kind: "json",
    homepageUrl: "https://atlas.mitre.org/",
    description: "Adversarial Threat Landscape for AI Systems — releases & updates.",
    defaultEnabled: true,
  },
  {
    id: "sigmahq",
    name: "SigmaHQ Rules",
    category: "agents_tools",
    kind: "json",
    homepageUrl: "https://github.com/SigmaHQ/sigma",
    description: "Open detection rules for Windows, network, and endpoint telemetry.",
    defaultEnabled: true,
  },
  {
    id: "github_ai_security",
    name: "GitHub AI & Sec Tools",
    category: "agents_tools",
    kind: "json",
    homepageUrl: "https://github.com/",
    description: "Active repositories for AI agents, MCP servers, YARA, ETW, IDS, and honeypots.",
    defaultEnabled: true,
  },
  {
    id: "hf_models_compact",
    name: "HF Compact & Sec Models",
    category: "models",
    kind: "json",
    homepageUrl: "https://huggingface.co/models",
    description: "Recently updated GGUF, ONNX, compact, and cybersecurity models on Hugging Face.",
    defaultEnabled: true,
  },
  {
    id: "arxiv_security_ai",
    name: "arXiv Security & AI",
    category: "research_news",
    kind: "atom",
    homepageUrl: "https://arxiv.org/list/cs.CR/recent",
    description: "Fresh research papers in Cryptography & Security (cs.CR) and AI agent security.",
    defaultEnabled: true,
  },
  {
    id: "ms_security_blog",
    name: "Microsoft Security Blog",
    category: "research_news",
    kind: "rss",
    homepageUrl: "https://www.microsoft.com/en-us/security/blog/",
    description: "Threat intelligence, Windows defense, and AI security research from Microsoft.",
    defaultEnabled: true,
  },
  {
    id: "ms_msrc",
    name: "Microsoft MSRC",
    category: "research_news",
    kind: "rss",
    homepageUrl: "https://msrc.microsoft.com/update-guide",
    description: "Official Microsoft Security Response Center advisories & Windows updates.",
    defaultEnabled: true,
  },
  {
    id: "bleepingcomputer",
    name: "BleepingComputer",
    category: "research_news",
    kind: "rss",
    homepageUrl: "https://www.bleepingcomputer.com/",
    description: "Breaking Windows, malware, ransomware, and AI security incidents.",
    defaultEnabled: true,
  },
  {
    id: "thehackernews",
    name: "The Hacker News",
    category: "research_news",
    kind: "rss",
    homepageUrl: "https://thehackernews.com/",
    description: "Daily cybersecurity news, zero-days, and AI threat briefings.",
    defaultEnabled: true,
  },
];

const SOURCE_MAP = new Map<BavaGuardSourceId, BavaGuardSourceDefinition>(
  BAVAGUARD_SOURCES.map((source) => [source.id, source]),
);

function makeDeterministicId(sourceId: string, externalKey: string): string {
  return crypto
    .createHash("sha256")
    .update(`${sourceId}:${externalKey}`)
    .digest("hex")
    .slice(0, 32);
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_m, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10)),
    );
}

function stripHtml(input: string): string {
  return decodeXmlEntities(input)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
}

function truncateText(text: string, maxLen = 360): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function toIsoDate(value: string | undefined | null, fallbackIso: string): string {
  if (!value || !value.trim()) return fallbackIso;
  const parsed = new Date(value.trim());
  if (Number.isNaN(parsed.getTime())) return fallbackIso;
  return parsed.toISOString();
}

function normalizeSeverity(raw: string | undefined | null): BavaGuardSeverity {
  const value = (raw ?? "").toLowerCase();
  if (value.includes("crit")) return "critical";
  if (value.includes("high")) return "high";
  if (value.includes("med") || value.includes("mod")) return "medium";
  if (value.includes("low")) return "low";
  return "info";
}

function extractTag(block: string, tagName: string): string {
  const regex = new RegExp(
    `<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`,
    "i",
  );
  const match = block.match(regex);
  return match ? match[1].trim() : "";
}

function extractAllTags(block: string, tagName: string): string[] {
  const regex = new RegExp(
    `<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`,
    "gi",
  );
  const results: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(block)) !== null) {
    const val = stripHtml(match[1]);
    if (val) results.push(val);
  }
  return results;
}

export interface ParsedFeedEntry {
  title: string;
  url: string;
  summary: string;
  publishedAt: string;
  tags: string[];
  guid: string;
}

/**
 * Lightweight, zero-dependency RSS 2.0 & Atom XML parser.
 */
export function parseRssOrAtomFeed(
  xml: string,
  fallbackIso: string = new Date().toISOString(),
): ParsedFeedEntry[] {
  const entries: ParsedFeedEntry[] = [];

  // RSS 2.0 <item>
  const rssItemRegex = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;
  let rssMatch: RegExpExecArray | null;
  while ((rssMatch = rssItemRegex.exec(xml)) !== null) {
    const block = rssMatch[1];
    const title = stripHtml(extractTag(block, "title"));
    const link = stripHtml(extractTag(block, "link"));
    const guid = stripHtml(extractTag(block, "guid")) || link || title;
    const pubDate =
      extractTag(block, "pubDate") ||
      extractTag(block, "dc:date") ||
      extractTag(block, "updated");
    const desc =
      extractTag(block, "description") ||
      extractTag(block, "content:encoded") ||
      extractTag(block, "summary");
    const categories = extractAllTags(block, "category").slice(0, 6);

    if (title && link) {
      entries.push({
        title,
        url: link,
        summary: truncateText(stripHtml(desc)),
        publishedAt: toIsoDate(pubDate, fallbackIso),
        tags: categories,
        guid,
      });
    }
  }

  if (entries.length > 0) {
    return entries;
  }

  // Atom <entry>
  const atomEntryRegex = /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi;
  let atomMatch: RegExpExecArray | null;
  while ((atomMatch = atomEntryRegex.exec(xml)) !== null) {
    const block = atomMatch[1];
    const title = stripHtml(extractTag(block, "title"));
    const idTag = stripHtml(extractTag(block, "id"));

    // Prefer <link rel="alternate" href="..."/> or first <link href="..."/>
    let link = "";
    const altLinkMatch = block.match(
      /<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i,
    );
    const anyLinkMatch = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
    if (altLinkMatch) {
      link = decodeXmlEntities(altLinkMatch[1]).trim();
    } else if (anyLinkMatch) {
      link = decodeXmlEntities(anyLinkMatch[1]).trim();
    } else if (idTag.startsWith("http")) {
      link = idTag;
    }

    const published =
      extractTag(block, "published") || extractTag(block, "updated");
    const summary =
      extractTag(block, "summary") || extractTag(block, "content");

    const catTags: string[] = [];
    const catAttrRegex = /<category[^>]*term=["']([^"']+)["'][^>]*\/?>/gi;
    let catMatch: RegExpExecArray | null;
    while ((catMatch = catAttrRegex.exec(block)) !== null) {
      const term = decodeXmlEntities(catMatch[1]).trim();
      if (term && !catTags.includes(term)) {
        catTags.push(term);
      }
    }

    if (title && link) {
      entries.push({
        title,
        url: link,
        summary: truncateText(stripHtml(summary)),
        publishedAt: toIsoDate(published, fallbackIso),
        tags: catTags.slice(0, 6),
        guid: idTag || link,
      });
    }
  }

  return entries;
}

function getSinceDate(windowDays: number): Date {
  const safeDays = Math.max(1, Math.min(windowDays, 90));
  return new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000);
}

export class BavaGuardFeedService {
  public constructor(
    private readonly db: BavaDatabase,
    private readonly apiGateway: ApiGatewayClient,
    private readonly getHfToken: () => string = () => "",
  ) {}

  public listSources(): BavaGuardSourceDefinition[] {
    return BAVAGUARD_SOURCES;
  }

  public listStoredItems(options: {
    category?: BavaGuardCategory;
    sourceIds?: string[];
    severity?: BavaGuardSeverity;
    windowDays?: number;
    query?: string;
    limit?: number;
  } = {}): BavaGuardItemRecord[] {
    const sinceIso =
      typeof options.windowDays === "number" && options.windowDays > 0
        ? getSinceDate(options.windowDays).toISOString()
        : undefined;

    return this.db.listBavaGuardItems({
      category: options.category,
      sourceIds: options.sourceIds,
      severity: options.severity,
      sinceIso,
      query: options.query,
      limit: options.limit ?? 250,
    });
  }

  public listRuns(limit = 15): BavaGuardRunRecord[] {
    return this.db.listBavaGuardRuns(limit);
  }

  public async refreshDigest(
    input: RefreshBavaGuardInput = {},
  ): Promise<RefreshBavaGuardResult> {
    const windowDays = Math.max(1, Math.min(input.windowDays ?? 7, 90));
    const sinceDate = getSinceDate(windowDays);
    const requestedIds =
      input.sourceIds && input.sourceIds.length > 0
        ? input.sourceIds.filter((id) => SOURCE_MAP.has(id))
        : BAVAGUARD_SOURCES.filter((s) => s.defaultEnabled).map((s) => s.id);

    const task = this.db.createTask({
      module: "bavaguard",
      type: "daily_digest_refresh",
      query: `window=${windowDays}d sources=${requestedIds.length}`,
      params: { windowDays, sourceIds: requestedIds },
      status: "running",
    });

    const sourceResults: BavaGuardSourceRunResult[] = [];
    let totalFetched = 0;
    let totalNew = 0;

    // Fetch all selected sources concurrently with per-source fault isolation
    const settled = await Promise.all(
      requestedIds.map(async (sourceId) => {
        const def = SOURCE_MAP.get(sourceId)!;
        const startedAt = Date.now();
        try {
          const items = await this.fetchSource(sourceId, sinceDate, windowDays);
          const { inserted } = this.db.upsertBavaGuardItems(items);
          return {
            sourceId: def.id,
            sourceName: def.name,
            category: def.category,
            ok: true,
            fetchedCount: items.length,
            newCount: inserted,
            durationMs: Date.now() - startedAt,
          } satisfies BavaGuardSourceRunResult;
        } catch (err) {
          return {
            sourceId: def.id,
            sourceName: def.name,
            category: def.category,
            ok: false,
            fetchedCount: 0,
            newCount: 0,
            durationMs: Date.now() - startedAt,
            error: err instanceof Error ? err.message : "Source fetch failed",
          } satisfies BavaGuardSourceRunResult;
        }
      }),
    );

    for (const res of settled) {
      sourceResults.push(res);
      totalFetched += res.fetchedCount;
      totalNew += res.newCount;
    }

    const okCount = sourceResults.filter((r) => r.ok).length;
    const status: "completed" | "partial" | "failed" =
      okCount === 0
        ? "failed"
        : okCount < sourceResults.length
          ? "partial"
          : "completed";

    const run = this.db.createBavaGuardRun({
      windowDays,
      sources: requestedIds,
      totalFetched,
      newItems: totalNew,
      status,
      sourceResults,
    });

    this.db.updateTask(task.id, {
      status: status === "failed" ? "failed" : "completed",
      stats: {
        windowDays,
        sourcesTotal: requestedIds.length,
        sourcesOk: okCount,
        totalFetched,
        newItems: totalNew,
      },
      error:
        status === "failed"
          ? "All BavaGuard sources failed to respond."
          : null,
    });

    const items = this.listStoredItems({
      sourceIds: requestedIds,
      windowDays,
      limit: 300,
    });

    return {
      run,
      items,
      totalStoredCount: this.db.getBavaGuardItemCount(),
    };
  }

  public formatDigestMarkdown(
    items: BavaGuardItemRecord[],
    windowDays: number,
  ): string {
    const generatedAt = new Date().toISOString();
    const lines: string[] = [
      `# BavaGuard Security Intelligence Digest`,
      ``,
      `- **Generated:** ${generatedAt}`,
      `- **Window:** Last ${windowDays} day(s)`,
      `- **Total items:** ${items.length}`,
      ``,
    ];

    const categoryOrder: Array<{ id: BavaGuardCategory; title: string }> = [
      { id: "threats", title: "1. Threats & Vulnerabilities" },
      { id: "agents_tools", title: "2. AI Agents, MCP & Security Tools" },
      { id: "models", title: "3. Compact & Security AI Models" },
      { id: "research_news", title: "4. Research & Security News" },
    ];

    for (const cat of categoryOrder) {
      const catItems = items.filter((item) => item.category === cat.id);
      if (catItems.length === 0) continue;
      lines.push(`## ${cat.title} (${catItems.length})`, ``);
      for (const item of catItems) {
        const dateStr = item.publishedAt.slice(0, 10);
        const sev =
          item.severity !== "info" ? ` **[${item.severity.toUpperCase()}]**` : "";
        const tagsStr =
          item.tags.length > 0 ? ` · _${item.tags.slice(0, 5).join(", ")}_` : "";
        lines.push(`- **${item.title}**${sev} (${item.sourceName}, ${dateStr})${tagsStr}`);
        if (item.summary) {
          lines.push(`  - ${item.summary}`);
        }
        lines.push(`  - Source: ${item.url}`);
      }
      lines.push(``);
    }

    return lines.join("\n");
  }

  private async fetchSource(
    sourceId: BavaGuardSourceId,
    sinceDate: Date,
    windowDays: number,
  ): Promise<DraftItem[]> {
    switch (sourceId) {
      case "cisa_kev":
        return this.fetchCisaKev(sinceDate);
      case "nvd_cve":
        return this.fetchNvdCves(sinceDate);
      case "github_advisories":
        return this.fetchGitHubAdvisories(sinceDate);
      case "mitre_atlas":
        return this.fetchMitreAtlas();
      case "sigmahq":
        return this.fetchSigmaHq();
      case "github_ai_security":
        return this.fetchGitHubAiSecurity(sinceDate);
      case "hf_models_compact":
        return this.fetchHfModels(sinceDate);
      case "arxiv_security_ai":
        return this.fetchArxivSecurityAi(sinceDate);
      case "ms_security_blog":
        return this.fetchRssSource(
          "ms_security_blog",
          "https://www.microsoft.com/en-us/security/blog/feed/",
          sinceDate,
        );
      case "ms_msrc":
        return this.fetchRssSource(
          "ms_msrc",
          "https://api.msrc.microsoft.com/update-guide/rss",
          sinceDate,
        );
      case "bleepingcomputer":
        return this.fetchRssSource(
          "bleepingcomputer",
          "https://www.bleepingcomputer.com/feed/",
          sinceDate,
        );
      case "thehackernews":
        return this.fetchRssSource(
          "thehackernews",
          "https://feeds.feedburner.com/TheHackersNews",
          sinceDate,
        );
      default: {
        const _exhaustive: never = sourceId;
        void windowDays;
        return _exhaustive;
      }
    }
  }

  private async fetchCisaKev(sinceDate: Date): Promise<DraftItem[]> {
    const def = SOURCE_MAP.get("cisa_kev")!;
    const data = await this.apiGateway.getJson<{
      vulnerabilities?: Array<{
        cveID?: string;
        vendorProject?: string;
        product?: string;
        vulnerabilityName?: string;
        dateAdded?: string;
        shortDescription?: string;
        requiredAction?: string;
        knownRansomwareCampaignUse?: string;
      }>;
    }>(
      "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json",
      { timeoutMs: 20_000 },
    );

    const rows = Array.isArray(data.vulnerabilities) ? data.vulnerabilities : [];
    const sinceMs = sinceDate.getTime();
    const fallbackIso = new Date().toISOString();

    return rows
      .filter((v) => {
        if (!v.dateAdded) return false;
        const t = new Date(v.dateAdded).getTime();
        return !Number.isNaN(t) && t >= sinceMs;
      })
      .slice(0, 30)
      .map((v) => {
        const cve = v.cveID ?? "CVE-UNKNOWN";
        const vendor = v.vendorProject ?? "";
        const product = v.product ?? "";
        const title = `${cve}: ${v.vulnerabilityName ?? `${vendor} ${product}`.trim()}`;
        const ransomware =
          (v.knownRansomwareCampaignUse ?? "").toLowerCase() === "known";
        const tags = [vendor, product, ransomware ? "ransomware" : "exploited"]
          .map((t) => t.trim())
          .filter(Boolean);

        return {
          id: makeDeterministicId(def.id, cve),
          sourceId: def.id,
          sourceName: def.name,
          category: def.category,
          title,
          url: `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(cve)}`,
          summary: truncateText(
            `${v.shortDescription ?? ""} ${v.requiredAction ? `Action: ${v.requiredAction}` : ""}`.trim(),
          ),
          severity: ransomware ? "critical" : "high",
          publishedAt: toIsoDate(v.dateAdded, fallbackIso),
          tags,
          metadata: {
            cveId: cve,
            vendor,
            product,
            ransomwareUse: v.knownRansomwareCampaignUse ?? "Unknown",
          },
        };
      });
  }

  private async fetchNvdCves(sinceDate: Date): Promise<DraftItem[]> {
    const def = SOURCE_MAP.get("nvd_cve")!;
    const endDate = new Date();
    const startIso = sinceDate.toISOString().replace("Z", "");
    const endIso = endDate.toISOString().replace("Z", "");
    const url =
      `https://services.nvd.nist.gov/rest/json/cves/2.0?pubStartDate=${encodeURIComponent(startIso)}` +
      `&pubEndDate=${encodeURIComponent(endIso)}&resultsPerPage=35`;

    const data = await this.apiGateway.getJson<{
      vulnerabilities?: Array<{
        cve?: {
          id?: string;
          published?: string;
          descriptions?: Array<{ lang?: string; value?: string }>;
          metrics?: {
            cvssMetricV31?: Array<{
              cvssData?: { baseScore?: number; baseSeverity?: string };
            }>;
            cvssMetricV40?: Array<{
              cvssData?: { baseScore?: number; baseSeverity?: string };
            }>;
          };
        };
      }>;
    }>(url, { timeoutMs: 25_000 });

    const vulns = Array.isArray(data.vulnerabilities) ? data.vulnerabilities : [];
    const fallbackIso = endDate.toISOString();
    const items: DraftItem[] = [];

    for (const entry of vulns) {
      const cve = entry.cve;
      if (!cve?.id) continue;

      const metric =
        cve.metrics?.cvssMetricV40?.[0]?.cvssData ??
        cve.metrics?.cvssMetricV31?.[0]?.cvssData;
      const baseScore = metric?.baseScore;
      const severity = normalizeSeverity(metric?.baseSeverity);

      // Keep Critical, High, or newly published CVEs (prioritize high/critical)
      if (severity === "low") continue;

      const enDesc =
        cve.descriptions?.find((d) => d.lang === "en")?.value ??
        cve.descriptions?.[0]?.value ??
        "";

      const tags = [cve.id];
      if (typeof baseScore === "number") {
        tags.push(`CVSS ${baseScore.toFixed(1)}`);
      }

      items.push({
        id: makeDeterministicId(def.id, cve.id),
        sourceId: def.id,
        sourceName: def.name,
        category: def.category,
        title: `${cve.id}${typeof baseScore === "number" ? ` (CVSS ${baseScore.toFixed(1)})` : ""}`,
        url: `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(cve.id)}`,
        summary: truncateText(enDesc),
        severity,
        publishedAt: toIsoDate(cve.published, fallbackIso),
        tags,
        metadata: {
          cveId: cve.id,
          cvssScore: baseScore ?? null,
        },
      });
    }

    return items.slice(0, 25);
  }

  private async fetchGitHubAdvisories(sinceDate: Date): Promise<DraftItem[]> {
    const def = SOURCE_MAP.get("github_advisories")!;
    const rows = await this.apiGateway.getJson<
      Array<{
        ghsa_id?: string;
        cve_id?: string | null;
        summary?: string;
        description?: string;
        severity?: string;
        html_url?: string;
        published_at?: string;
        vulnerabilities?: Array<{
          package?: { ecosystem?: string; name?: string };
        }>;
      }>
    >("https://api.github.com/advisories?per_page=25&type=reviewed", {
      timeoutMs: 20_000,
      headers: { Accept: "application/vnd.github+json" },
    });

    const sinceMs = sinceDate.getTime();
    const fallbackIso = new Date().toISOString();

    return (Array.isArray(rows) ? rows : [])
      .filter((row) => {
        if (!row.published_at) return true;
        const t = new Date(row.published_at).getTime();
        return !Number.isNaN(t) && t >= sinceMs;
      })
      .slice(0, 25)
      .map((row) => {
        const ghsa = row.ghsa_id ?? row.html_url ?? "GHSA";
        const pkg = row.vulnerabilities?.[0]?.package;
        const tags = [
          pkg?.ecosystem,
          pkg?.name,
          row.cve_id ?? undefined,
        ].filter((t): t is string => Boolean(t && t.trim()));

        return {
          id: makeDeterministicId(def.id, ghsa),
          sourceId: def.id,
          sourceName: def.name,
          category: def.category,
          title: row.summary || `${ghsa}${row.cve_id ? ` (${row.cve_id})` : ""}`,
          url: row.html_url || `https://github.com/advisories/${encodeURIComponent(ghsa)}`,
          summary: truncateText(stripHtml(row.description ?? row.summary ?? "")),
          severity: normalizeSeverity(row.severity),
          publishedAt: toIsoDate(row.published_at, fallbackIso),
          tags: tags.slice(0, 5),
          metadata: {
            ghsaId: ghsa,
            cveId: row.cve_id ?? null,
            ecosystem: pkg?.ecosystem ?? null,
            packageName: pkg?.name ?? null,
          },
        };
      });
  }

  private async fetchMitreAtlas(): Promise<DraftItem[]> {
    const def = SOURCE_MAP.get("mitre_atlas")!;
    const fallbackIso = new Date().toISOString();

    const releases = await this.apiGateway.getJson<
      Array<{
        id?: number;
        tag_name?: string;
        name?: string;
        body?: string;
        html_url?: string;
        published_at?: string;
      }>
    >("https://api.github.com/repos/mitre-atlas/atlas-data/releases?per_page=8", {
      timeoutMs: 20_000,
      headers: { Accept: "application/vnd.github+json" },
    });

    if (Array.isArray(releases) && releases.length > 0) {
      return releases.slice(0, 8).map((rel) => ({
        id: makeDeterministicId(def.id, String(rel.id ?? rel.tag_name ?? rel.html_url)),
        sourceId: def.id,
        sourceName: def.name,
        category: def.category,
        title: `MITRE ATLAS ${rel.name || rel.tag_name || "Release"}`,
        url: rel.html_url || def.homepageUrl,
        summary: truncateText(stripHtml(rel.body ?? "MITRE ATLAS dataset & AI threat matrix update.")),
        severity: "info",
        publishedAt: toIsoDate(rel.published_at, fallbackIso),
        tags: ["mitre-atlas", "ai-threats", rel.tag_name ?? "release"].filter(Boolean),
        metadata: { tag: rel.tag_name ?? null },
      }));
    }

    return [];
  }

  private async fetchSigmaHq(): Promise<DraftItem[]> {
    const def = SOURCE_MAP.get("sigmahq")!;
    const fallbackIso = new Date().toISOString();

    const releases = await this.apiGateway.getJson<
      Array<{
        id?: number;
        tag_name?: string;
        name?: string;
        body?: string;
        html_url?: string;
        published_at?: string;
      }>
    >("https://api.github.com/repos/SigmaHQ/sigma/releases?per_page=8", {
      timeoutMs: 20_000,
      headers: { Accept: "application/vnd.github+json" },
    });

    return (Array.isArray(releases) ? releases : []).slice(0, 8).map((rel) => ({
      id: makeDeterministicId(def.id, String(rel.id ?? rel.tag_name ?? rel.html_url)),
      sourceId: def.id,
      sourceName: def.name,
      category: def.category,
      title: `SigmaHQ ${rel.name || rel.tag_name || "Rules Release"}`,
      url: rel.html_url || def.homepageUrl,
      summary: truncateText(stripHtml(rel.body ?? "SigmaHQ detection rule package release.")),
      severity: "info",
      publishedAt: toIsoDate(rel.published_at, fallbackIso),
      tags: ["sigma", "detection-rules", "windows", rel.tag_name ?? ""].filter(Boolean),
      metadata: { tag: rel.tag_name ?? null },
    }));
  }

  private async fetchGitHubAiSecurity(sinceDate: Date): Promise<DraftItem[]> {
    const def = SOURCE_MAP.get("github_ai_security")!;
    const sinceYmd = sinceDate.toISOString().slice(0, 10);
    const q = `(mcp-server OR "ai agent" OR yara OR etw OR honeypot OR "prompt injection") pushed:>=${sinceYmd}`;
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=18`;

    const data = await this.apiGateway.getJson<{
      items?: Array<{
        id?: number;
        full_name?: string;
        html_url?: string;
        description?: string | null;
        stargazers_count?: number;
        language?: string | null;
        pushed_at?: string;
        topics?: string[];
        license?: { spdx_id?: string } | null;
      }>;
    }>(url, {
      timeoutMs: 20_000,
      headers: { Accept: "application/vnd.github+json" },
    });

    const fallbackIso = new Date().toISOString();
    const repos = Array.isArray(data.items) ? data.items : [];

    return repos.slice(0, 18).map((repo) => {
      const stars = repo.stargazers_count ?? 0;
      const license = repo.license?.spdx_id && repo.license.spdx_id !== "NOASSERTION"
        ? repo.license.spdx_id
        : "unknown";
      const tags = [
        repo.language ?? "",
        license !== "unknown" ? license : "",
        `★${stars}`,
        ...(repo.topics ?? []).slice(0, 3),
      ].filter(Boolean);

      return {
        id: makeDeterministicId(def.id, String(repo.id ?? repo.full_name)),
        sourceId: def.id,
        sourceName: def.name,
        category: def.category,
        title: repo.full_name || "GitHub Repository",
        url: repo.html_url || def.homepageUrl,
        summary: truncateText(repo.description || "Active AI / security repository on GitHub."),
        severity: "info",
        publishedAt: toIsoDate(repo.pushed_at, fallbackIso),
        tags: tags.slice(0, 6),
        metadata: {
          stars,
          language: repo.language ?? null,
          license,
        },
      };
    });
  }

  private async fetchHfModels(sinceDate: Date): Promise<DraftItem[]> {
    const def = SOURCE_MAP.get("hf_models_compact")!;
    const token = this.getHfToken().trim();
    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    // Query recently updated GGUF/ONNX and security-relevant models
    const urls = [
      "https://huggingface.co/api/models?search=security&sort=lastModified&direction=-1&limit=12",
      "https://huggingface.co/api/models?filter=onnx&sort=downloads&direction=-1&limit=10",
      "https://huggingface.co/api/models?filter=gguf&sort=lastModified&direction=-1&limit=10",
    ];

    const settled = await Promise.allSettled(
      urls.map((u) =>
        this.apiGateway.getJson<
          Array<{
            id?: string;
            modelId?: string;
            pipeline_tag?: string;
            library_name?: string;
            downloads?: number;
            likes?: number;
            lastModified?: string;
            tags?: string[];
          }>
        >(u, { timeoutMs: 20_000, headers }),
      ),
    );

    const seen = new Set<string>();
    const results: DraftItem[] = [];
    const fallbackIso = new Date().toISOString();
    const sinceMs = sinceDate.getTime();

    for (const res of settled) {
      if (res.status !== "fulfilled" || !Array.isArray(res.value)) continue;
      for (const m of res.value) {
        const modelId = m.id || m.modelId;
        if (!modelId || seen.has(modelId)) continue;
        seen.add(modelId);

        const pubIso = toIsoDate(m.lastModified, fallbackIso);
        const pubMs = new Date(pubIso).getTime();
        // Keep models updated within window, or popular ONNX/security models
        const isOnnxOrSec =
          (m.tags ?? []).some((t) =>
            ["onnx", "gguf", "security", "cybersecurity"].includes(t.toLowerCase()),
          ) || modelId.toLowerCase().includes("sec");
        if (pubMs < sinceMs && !isOnnxOrSec) continue;

        const licenseTag = (m.tags ?? []).find((t) => t.startsWith("license:"));
        const license = licenseTag ? licenseTag.replace("license:", "") : "unknown";
        const tags = [
          m.pipeline_tag ?? "",
          m.library_name ?? "",
          license !== "unknown" ? license : "",
          ...(m.tags ?? []).filter((t) =>
            ["gguf", "onnx", "security", "cybersecurity", "cpu"].includes(t.toLowerCase()),
          ),
        ].filter(Boolean);

        results.push({
          id: makeDeterministicId(def.id, modelId),
          sourceId: def.id,
          sourceName: def.name,
          category: def.category,
          title: modelId,
          url: `https://huggingface.co/${modelId}`,
          summary: truncateText(
            `Pipeline: ${m.pipeline_tag ?? "unspecified"} · Library: ${m.library_name ?? "unknown"} · License: ${license} · Downloads: ${m.downloads ?? 0} · Likes: ${m.likes ?? 0}`,
          ),
          severity: "info",
          publishedAt: pubIso,
          tags: Array.from(new Set(tags)).slice(0, 6),
          metadata: {
            modelId,
            pipelineTag: m.pipeline_tag ?? null,
            library: m.library_name ?? null,
            license,
            downloads: m.downloads ?? 0,
            likes: m.likes ?? 0,
          },
        });
      }
    }

    return results.slice(0, 24);
  }

  private async fetchArxivSecurityAi(sinceDate: Date): Promise<DraftItem[]> {
    const def = SOURCE_MAP.get("arxiv_security_ai")!;
    const query =
      "cat:cs.CR OR (cat:cs.AI AND (abs:security OR abs:malware OR abs:\"prompt injection\" OR abs:agent))";
    const url = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(query)}&sortBy=submittedDate&sortOrder=descending&max_results=20`;

    const xml = await this.apiGateway.getText(url, { timeoutMs: 25_000 });
    const parsed = parseRssOrAtomFeed(xml);
    const sinceMs = sinceDate.getTime();

    return parsed
      .filter((entry) => new Date(entry.publishedAt).getTime() >= sinceMs)
      .slice(0, 20)
      .map((entry) => ({
        id: makeDeterministicId(def.id, entry.guid),
        sourceId: def.id,
        sourceName: def.name,
        category: def.category,
        title: entry.title,
        url: entry.url,
        summary: entry.summary,
        severity: "info",
        publishedAt: entry.publishedAt,
        tags: entry.tags.length > 0 ? entry.tags : ["arXiv", "cs.CR"],
        metadata: { guid: entry.guid },
      }));
  }

  private async fetchRssSource(
    sourceId: BavaGuardSourceId,
    feedUrl: string,
    sinceDate: Date,
  ): Promise<DraftItem[]> {
    const def = SOURCE_MAP.get(sourceId)!;
    const xml = await this.apiGateway.getText(feedUrl, {
      timeoutMs: 20_000,
      headers: {
        Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
      },
    });
    const parsed = parseRssOrAtomFeed(xml);
    const sinceMs = sinceDate.getTime();

    return parsed
      .filter((entry) => new Date(entry.publishedAt).getTime() >= sinceMs)
      .slice(0, 20)
      .map((entry) => ({
        id: makeDeterministicId(def.id, entry.guid),
        sourceId: def.id,
        sourceName: def.name,
        category: def.category,
        title: entry.title,
        url: entry.url,
        summary: entry.summary,
        severity: "info",
        publishedAt: entry.publishedAt,
        tags: entry.tags.slice(0, 5),
        metadata: { guid: entry.guid },
      }));
  }
}
