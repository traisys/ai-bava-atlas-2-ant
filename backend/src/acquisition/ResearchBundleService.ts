import type { AiConnectorClient } from "../gateway/ai/AiConnectorClient";
import type {
  BavaDatabase,
  ResearchBundleItemSummary,
  ResearchBundleRecord,
} from "../storage/database";
import type {
  AcquireMode,
  UniversalAcquisitionService,
} from "./UniversalAcquisitionService";

export interface BundleSourceInput {
  title: string;
  url: string;
  sourceName?: string;
  publishedAt?: string | null;
  summary?: string;
}

export interface BuildResearchBundleInput {
  module?: string;
  title?: string;
  topic?: string;
  items: BundleSourceInput[];
  fetchFullPages?: boolean;
  acquireMode?: AcquireMode;
  maxCharsPerItem?: number;
}

const MAX_ITEMS_PER_BUNDLE = 25;
const FETCH_CONCURRENCY = 3;

function clampText(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars).trimEnd()}\n\n[... truncated at ${maxChars} chars ...]`;
}

/**
 * Universal Research Bundle Service:
 * 1. Collects a list of selected URLs/items (either via fast summary mode or full HTTP/Playwright extraction).
 * 2. Assembles a single clean, deduplicated raw Markdown block stored in SQLite.
 * 3. Runs thematic AI synthesis (single-shot or automatic Map-Reduce) over the saved raw block.
 */
export class ResearchBundleService {
  public constructor(
    private readonly db: BavaDatabase,
    private readonly acquisition: UniversalAcquisitionService,
    private readonly aiConnector: AiConnectorClient,
  ) {}

  public async buildBundle(
    input: BuildResearchBundleInput,
  ): Promise<ResearchBundleRecord> {
    const moduleName = (input.module ?? "universal").trim() || "universal";
    const topic = (input.topic ?? "").trim();
    const fetchFullPages = input.fetchFullPages !== false;
    const acquireMode: AcquireMode = input.acquireMode ?? "auto";
    const maxCharsPerItem = Math.max(
      1_500,
      Math.min(input.maxCharsPerItem ?? 10_000, 25_000),
    );

    // Deduplicate incoming URLs and enforce safety cap
    const seenUrls = new Set<string>();
    const uniqueItems: BundleSourceInput[] = [];
    for (const item of input.items ?? []) {
      const url = (item?.url ?? "").trim();
      if (!url || seenUrls.has(url)) continue;
      seenUrls.add(url);
      uniqueItems.push({
        title: (item.title ?? url).trim() || url,
        url,
        sourceName: (item.sourceName ?? moduleName).trim(),
        publishedAt: item.publishedAt ?? null,
        summary: (item.summary ?? "").trim(),
      });
      if (uniqueItems.length >= MAX_ITEMS_PER_BUNDLE) break;
    }

    if (uniqueItems.length === 0) {
      throw new Error("Select at least one valid item with a URL to build a bundle.");
    }

    const task = this.db.createTask({
      module: moduleName,
      type: "build_research_bundle",
      query: topic || `${uniqueItems.length} items`,
      params: {
        itemCount: uniqueItems.length,
        fetchFullPages,
        acquireMode,
      },
      status: "running",
    });

    try {
      const collected: Array<{
        meta: ResearchBundleItemSummary;
        bodyText: string;
      }> = new Array(uniqueItems.length);

      let cursor = 0;
      const workerCount = fetchFullPages
        ? Math.min(FETCH_CONCURRENCY, uniqueItems.length)
        : 1;

      const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < uniqueItems.length) {
          const index = cursor;
          cursor += 1;
          const item = uniqueItems[index];

          if (!fetchFullPages) {
            const text = clampText(
              item.summary || item.title,
              maxCharsPerItem,
            );
            collected[index] = {
              meta: {
                title: item.title,
                url: item.url,
                sourceName: item.sourceName ?? moduleName,
                publishedAt: item.publishedAt ?? null,
                fetcher: "summary",
                chars: text.length,
                ok: true,
              },
              bodyText: text,
            };
            continue;
          }

          try {
            const acquired = await this.acquisition.acquireUrl({
              url: item.url,
              mode: acquireMode,
              sourceModule: `${moduleName}_bundle`,
            });

            const extractedText =
              acquired.cleanText.trim() ||
              acquired.markdown.trim() ||
              item.summary ||
              item.title;
            const bodyText = clampText(extractedText, maxCharsPerItem);

            collected[index] = {
              meta: {
                title: item.title || acquired.document.title,
                url: item.url,
                sourceName: item.sourceName ?? moduleName,
                publishedAt: item.publishedAt ?? acquired.document.publishedAt,
                fetcher: acquired.fetcher,
                chars: bodyText.length,
                ok: true,
              },
              bodyText,
            };
          } catch (err) {
            // Graceful fallback to feed summary so one blocked/timeout URL never breaks the bundle
            const fallbackText = clampText(
              item.summary || "(Full page could not be fetched; only title/URL available.)",
              maxCharsPerItem,
            );
            collected[index] = {
              meta: {
                title: item.title,
                url: item.url,
                sourceName: item.sourceName ?? moduleName,
                publishedAt: item.publishedAt ?? null,
                fetcher: "fallback",
                chars: fallbackText.length,
                ok: false,
                error:
                  err instanceof Error ? err.message : "Failed to fetch URL",
              },
              bodyText: fallbackText,
            };
          }
        }
      });

      await Promise.all(workers);

      const dateStamp = new Date().toISOString().slice(0, 10);
      const bundleTitle =
        (input.title ?? "").trim() ||
        `${moduleName.toUpperCase()} Raw Bundle (${dateStamp}, ${collected.length} items)`;

      const markdownLines: string[] = [
        `# ${bundleTitle}`,
        ``,
        `- **Module:** ${moduleName}`,
        `- **Created:** ${new Date().toISOString()}`,
        `- **Sources included:** ${collected.length}`,
        topic ? `- **Initial focus:** ${topic}` : "",
        ``,
        `---`,
      ].filter((line) => line !== undefined);

      for (let i = 0; i < collected.length; i += 1) {
        const entry = collected[i];
        markdownLines.push(
          ``,
          `## [${i + 1}] ${entry.meta.title}`,
          `- **Source:** ${entry.meta.sourceName}`,
          entry.meta.publishedAt
            ? `- **Published:** ${entry.meta.publishedAt}`
            : "",
          `- **URL:** ${entry.meta.url}`,
          `- **Extraction:** ${entry.meta.fetcher}${entry.meta.error ? ` (fallback: ${entry.meta.error})` : ""}`,
          ``,
          entry.bodyText,
          ``,
          `---`,
        );
      }

      const rawMarkdown = markdownLines
        .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
        .join("\n")
        .trim();

      const bundle = this.db.createResearchBundle({
        module: moduleName,
        title: bundleTitle,
        topic,
        items: collected.map((c) => c.meta),
        rawMarkdown,
      });

      const okCount = collected.filter((c) => c.meta.ok).length;
      this.db.updateTask(task.id, {
        status: "completed",
        stats: {
          bundleId: bundle.id,
          totalItems: collected.length,
          fetchedOk: okCount,
          rawChars: bundle.rawChars,
        },
      });

      return bundle;
    } catch (err) {
      this.db.updateTask(task.id, {
        status: "failed",
        error: err instanceof Error ? err.message : "Failed to build bundle",
      });
      throw err;
    }
  }

  public async synthesizeBundle(
    bundleId: string,
    topic: string,
  ): Promise<ResearchBundleRecord> {
    const cleanTopic = topic.trim();
    if (!cleanTopic) {
      throw new Error("Provide a topic or question for AI synthesis.");
    }

    const bundle = this.db.getResearchBundleById(bundleId);
    if (!bundle) {
      throw new Error("Research bundle not found.");
    }

    const task = this.db.createTask({
      module: bundle.module,
      type: "synthesize_research_bundle",
      query: cleanTopic,
      params: { bundleId, rawChars: bundle.rawChars },
      status: "running",
    });

    try {
      const { reportMarkdown, chunksProcessed } =
        await this.aiConnector.synthesizeResearchBundle(
          cleanTopic,
          bundle.rawMarkdown,
        );

      const updated = this.db.updateResearchBundleSynthesis(bundleId, {
        synthesisMarkdown: reportMarkdown,
        synthesisTopic: cleanTopic,
        synthesisChunks: chunksProcessed,
      });

      this.db.updateTask(task.id, {
        status: "completed",
        stats: {
          bundleId,
          chunksProcessed,
          reportChars: reportMarkdown.length,
        },
      });

      return updated ?? bundle;
    } catch (err) {
      this.db.updateTask(task.id, {
        status: "failed",
        error:
          err instanceof Error ? err.message : "Bundle AI synthesis failed",
      });
      throw err;
    }
  }

  public listBundles(module?: string, limit = 20) {
    return this.db.listResearchBundles({ module, limit });
  }

  public getBundle(bundleId: string): ResearchBundleRecord | null {
    return this.db.getResearchBundleById(bundleId);
  }

  public deleteBundle(bundleId: string): boolean {
    return this.db.deleteResearchBundle(bundleId);
  }
}
