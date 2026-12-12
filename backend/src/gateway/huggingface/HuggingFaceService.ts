import path from "node:path";

import { appConfig } from "../../config/env";
import { splitMarkdownIntoSections } from "../../extraction/sectionSplitter";
import type {
  ArtifactRecord,
  BavaDatabase,
  DocumentRecord,
} from "../../storage/database";
import type { FileStore } from "../../storage/fileStore";
import { ApiGatewayClient } from "../api/ApiGatewayClient";

const HF_BASE_URL = "https://huggingface.co";
const REPO_ID_PATTERN = /^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)?$/;

export type HfSortField = "downloads" | "likes" | "lastModified";

export interface HfDatasetSummary {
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

export interface HfDatasetFile {
  path: string;
  size: number;
  oid: string | null;
  lfs: boolean;
}

export interface HfDatasetDetail {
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
  files: HfDatasetFile[];
}

export interface HfDownloadResult {
  taskId: string;
  repoId: string;
  filePath: string;
  document: DocumentRecord;
  artifact: ArtifactRecord;
  deduplicated: boolean;
  durationMs: number;
  previewText: string;
}

interface RawHfDatasetItem {
  id?: string;
  author?: string;
  sha?: string;
  downloads?: number;
  likes?: number;
  lastModified?: string;
  gated?: boolean | string;
  tags?: string[];
  description?: string;
}

interface RawHfTreeEntry {
  type?: string;
  path?: string;
  size?: number;
  oid?: string;
  lfs?: { size?: number; oid?: string };
}

export function validateHfRepoId(repoId: string): string {
  const trimmed = repoId.trim();
  if (!trimmed || !REPO_ID_PATTERN.test(trimmed) || trimmed.includes("..")) {
    throw new Error(`Invalid Hugging Face dataset ID: "${repoId}"`);
  }
  return trimmed;
}

export function validateHfFilePath(filePath: string): string {
  const normalized = filePath.trim().replace(/^\/+/, "");
  if (
    !normalized ||
    normalized.includes("..") ||
    normalized.includes("\\") ||
    normalized.includes("\0")
  ) {
    throw new Error(`Invalid dataset file path: "${filePath}"`);
  }
  return normalized;
}

export function extractLicenseFromTags(tags: string[] = []): string | null {
  for (const tag of tags) {
    if (tag.startsWith("license:")) {
      return tag.slice("license:".length);
    }
  }
  return null;
}

function encodeRepoPath(filePath: string): string {
  return filePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function isTextPreviewable(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return [
    ".json",
    ".jsonl",
    ".csv",
    ".tsv",
    ".txt",
    ".md",
    ".yaml",
    ".yml",
    ".xml",
  ].includes(ext);
}

function inferMimeType(filePath: string, contentType: string): string {
  if (contentType && !contentType.includes("octet-stream")) {
    return contentType.split(";")[0].trim();
  }

  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".json":
    case ".jsonl":
      return "application/json";
    case ".csv":
      return "text/csv";
    case ".tsv":
      return "text/tab-separated-values";
    case ".md":
      return "text/markdown";
    case ".txt":
      return "text/plain";
    case ".parquet":
      return "application/vnd.apache.parquet";
    case ".zip":
      return "application/zip";
    default:
      return "application/octet-stream";
  }
}

export class HuggingFaceService {
  private readonly getToken: () => string;

  public constructor(
    private readonly db: BavaDatabase,
    private readonly fileStore: FileStore,
    private readonly apiClient: ApiGatewayClient = new ApiGatewayClient(),
    tokenProvider: string | (() => string) = appConfig.hfToken,
  ) {
    this.getToken =
      typeof tokenProvider === "function"
        ? tokenProvider
        : () => tokenProvider;
  }

  private buildHeaders(): Record<string, string> {
    const token = this.getToken().trim();
    if (token) {
      return { Authorization: `Bearer ${token}` };
    }
    return {};
  }

  public async searchDatasets(input: {
    query: string;
    sort?: HfSortField;
    limit?: number;
  }): Promise<HfDatasetSummary[]> {
    const query = input.query.trim();
    const sort: HfSortField = input.sort ?? "downloads";
    const limit = Math.max(1, Math.min(50, input.limit ?? 20));

    const params = new URLSearchParams({
      sort,
      direction: "-1",
      limit: String(limit),
    });

    if (query) {
      params.set("search", query);
    }

    const url = `${HF_BASE_URL}/api/datasets?${params.toString()}`;
    const rawItems = await this.apiClient.getJson<RawHfDatasetItem[]>(url, {
      headers: this.buildHeaders(),
    });

    if (!Array.isArray(rawItems)) {
      return [];
    }

    return rawItems
      .filter((item) => typeof item?.id === "string" && item.id.length > 0)
      .map((item) => {
        const id = item.id!;
        const tags = Array.isArray(item.tags) ? item.tags : [];
        return {
          id,
          author: item.author ?? (id.includes("/") ? id.split("/")[0] : "community"),
          downloads: Number(item.downloads ?? 0),
          likes: Number(item.likes ?? 0),
          lastModified: item.lastModified ?? null,
          gated: Boolean(item.gated),
          license: extractLicenseFromTags(tags),
          tags: tags.slice(0, 12),
          description: (item.description ?? "").trim().slice(0, 400),
          url: `${HF_BASE_URL}/datasets/${id}`,
        };
      });
  }

  public async getDatasetDetail(rawRepoId: string): Promise<HfDatasetDetail> {
    const repoId = validateHfRepoId(rawRepoId);
    const headers = this.buildHeaders();

    const metaUrl = `${HF_BASE_URL}/api/datasets/${repoId}`;
    const treeUrl = `${HF_BASE_URL}/api/datasets/${repoId}/tree/main?recursive=true`;
    const readmeUrl = `${HF_BASE_URL}/datasets/${repoId}/raw/main/README.md`;

    const [meta, treeEntries, readme] = await Promise.all([
      this.apiClient.getJson<RawHfDatasetItem>(metaUrl, { headers }),
      this.apiClient
        .getJson<RawHfTreeEntry[]>(treeUrl, { headers })
        .catch(() => [] as RawHfTreeEntry[]),
      this.apiClient
        .getText(readmeUrl, { headers, maxBytes: 128 * 1024 })
        .catch(() => ""),
    ]);

    const tags = Array.isArray(meta.tags) ? meta.tags : [];
    const files: HfDatasetFile[] = (Array.isArray(treeEntries) ? treeEntries : [])
      .filter((entry) => entry.type === "file" && typeof entry.path === "string")
      .map((entry) => ({
        path: entry.path!,
        size: Number(entry.lfs?.size ?? entry.size ?? 0),
        oid: entry.lfs?.oid ?? entry.oid ?? null,
        lfs: Boolean(entry.lfs),
      }))
      .sort((a, b) => a.path.localeCompare(b.path));

    return {
      id: repoId,
      sha: meta.sha ?? null,
      author:
        meta.author ?? (repoId.includes("/") ? repoId.split("/")[0] : "community"),
      downloads: Number(meta.downloads ?? 0),
      likes: Number(meta.likes ?? 0),
      lastModified: meta.lastModified ?? null,
      gated: Boolean(meta.gated),
      license: extractLicenseFromTags(tags),
      tags: tags.slice(0, 20),
      url: `${HF_BASE_URL}/datasets/${repoId}`,
      readme: readme.slice(0, 64_000),
      files,
    };
  }

  public async downloadDatasetFile(input: {
    repoId: string;
    filePath: string;
  }): Promise<HfDownloadResult> {
    const startedAt = Date.now();
    const repoId = validateHfRepoId(input.repoId);
    const filePath = validateHfFilePath(input.filePath);

    const task = this.db.createTask({
      module: "huggingface",
      type: "download_dataset_file",
      query: `${repoId}/${filePath}`,
      params: { repoId, filePath },
      limits: { maxBytes: appConfig.maxDatasetDownloadBytes },
      status: "running",
    });

    try {
      const headers = this.buildHeaders();
      const meta = await this.apiClient
        .getJson<RawHfDatasetItem>(`${HF_BASE_URL}/api/datasets/${repoId}`, {
          headers,
        })
        .catch(() => ({} as RawHfDatasetItem));

      const license = extractLicenseFromTags(
        Array.isArray(meta.tags) ? meta.tags : [],
      );
      const commitSha = meta.sha ?? "main";

      const downloadUrl = `${HF_BASE_URL}/datasets/${repoId}/resolve/main/${encodeRepoPath(filePath)}`;
      const downloaded = await this.apiClient.downloadBinary(downloadUrl, {
        headers,
        maxBytes: appConfig.maxDatasetDownloadBytes,
      });

      const ext = path.extname(filePath).replace(/^\./, "") || "bin";
      const savedRaw = await this.fileStore.saveRawArtifact(
        "datasets",
        ext,
        downloaded.body,
      );

      const previewText = isTextPreviewable(filePath)
        ? downloaded.body.subarray(0, 8192).toString("utf8")
        : `Binary dataset file (${filePath}, ${savedRaw.sizeBytes} bytes). Original preserved at ${savedRaw.relativePath}.`;

      const title = `${repoId} :: ${filePath}`;
      const markdown = [
        `# ${title}`,
        "",
        `- **Source:** Hugging Face Datasets`,
        `- **Repository:** ${HF_BASE_URL}/datasets/${repoId}`,
        `- **File:** \`${filePath}\``,
        `- **Revision SHA:** \`${commitSha}\``,
        `- **License:** ${license ?? "unspecified"}`,
        `- **Size:** ${savedRaw.sizeBytes} bytes`,
        `- **SHA-256:** \`${savedRaw.sha256}\``,
        "",
        "## Preview",
        "",
        "```",
        previewText,
        "```",
      ].join("\n");

      const sections = splitMarkdownIntoSections(markdown, title);
      const doc = this.db.createDocument({
        taskId: task.id,
        sourceModule: "huggingface",
        url: downloadUrl,
        canonicalUrl: `${HF_BASE_URL}/datasets/${repoId}/blob/main/${filePath}`,
        title,
        authors: [meta.author ?? (repoId.includes("/") ? repoId.split("/")[0] : "community")],
        publishedAt: meta.lastModified ?? null,
        license,
        verificationStatus: "verified",
        summary: `Hugging Face dataset file from ${repoId} (${license ?? "unspecified license"}).`,
        sectionsCount: sections.length,
      });

      const savedExtracted = await this.fileStore.saveExtractedDocument(
        doc.id,
        markdown,
        sections,
      );

      const mimeType = inferMimeType(filePath, downloaded.contentType);
      const artifact = this.db.addArtifact({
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
        tool: "hf-sha256-provenance",
        verdict: "passed",
        details: {
          repoId,
          filePath,
          commitSha,
          license,
          sha256: savedRaw.sha256,
          sizeBytes: savedRaw.sizeBytes,
        },
      });

      this.db.indexDocumentContent({
        documentId: doc.id,
        title: doc.title,
        summary: doc.summary,
        content: `${repoId} ${filePath} ${license ?? ""} ${previewText}`,
        authors: [meta.author ?? ""],
      });

      const durationMs = Date.now() - startedAt;
      this.db.updateTask(task.id, {
        status: "completed",
        stats: {
          documentId: doc.id,
          repoId,
          filePath,
          sizeBytes: savedRaw.sizeBytes,
          deduplicated: savedRaw.existed,
          durationMs,
        },
      });

      await this.fileStore.saveTaskTrace(task.id, {
        taskId: task.id,
        module: "huggingface",
        repoId,
        filePath,
        commitSha,
        license,
        sha256: savedRaw.sha256,
        sizeBytes: savedRaw.sizeBytes,
        deduplicated: savedRaw.existed,
        durationMs,
        completedAt: new Date().toISOString(),
      });

      return {
        taskId: task.id,
        repoId,
        filePath,
        document: doc,
        artifact,
        deduplicated: savedRaw.existed,
        durationMs,
        previewText,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Hugging Face download failed";
      this.db.updateTask(task.id, {
        status: "failed",
        error: message,
      });
      throw error;
    }
  }
}
