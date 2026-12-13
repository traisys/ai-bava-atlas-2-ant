import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { appConfig } from "../../config/env";
import { splitMarkdownIntoSections } from "../../extraction/sectionSplitter";
import { resolveSafePath } from "../../security/pathSafety";
import { safeFetchToFile } from "../../security/ssrfGuard";
import type {
  ArtifactRecord,
  BavaDatabase,
  DocumentRecord,
} from "../../storage/database";
import type { FileStore } from "../../storage/fileStore";
import { ApiGatewayClient } from "../api/ApiGatewayClient";

const HF_BASE_URL = "https://huggingface.co";
const HF_DATASETS_SERVER = "https://datasets-server.huggingface.co";
const REPO_ID_PATTERN = /^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)?$/;

const DATA_FILE_EXTS = new Set([
  ".parquet",
  ".jsonl",
  ".ndjson",
  ".csv",
  ".tsv",
  ".arrow",
  ".json",
  ".txt",
]);

const META_FILENAMES = new Set([
  "manifest.json",
  "dataset_infos.json",
  "dataset_info.json",
  "package.json",
  "config.json",
  "requirements.txt",
]);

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
  isDataFile: boolean;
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
  dataFilesCount: number;
  dataFilesTotalBytes: number;
}

export interface HfDatasetPreview {
  repoId: string;
  config: string;
  split: string;
  columns: string[];
  rows: Array<Record<string, string>>;
  totalRowsAvailable?: number;
}

export interface HfDownloadResult {
  taskId: string;
  repoId: string;
  filePath: string;
  document: DocumentRecord;
  artifact: ArtifactRecord;
  deduplicated: boolean;
  exportedPath: string;
  durationMs: number;
  previewText: string;
}

export interface HfBundleDownloadResult {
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

export function isTrainingDataFile(filePath: string): boolean {
  const base = path.posix.basename(filePath).toLowerCase();
  if (base.startsWith(".") || META_FILENAMES.has(base)) {
    return false;
  }
  const ext = path.posix.extname(base);
  return DATA_FILE_EXTS.has(ext);
}

export function sanitizeDatasetFolderName(repoId: string): string {
  return repoId.replace(/\//g, "__").replace(/[^a-zA-Z0-9._-]/g, "_");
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

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") {
    return value.length > 180 ? `${value.slice(0, 180)}…` : value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    const serialized = JSON.stringify(value);
    return serialized.length > 180 ? `${serialized.slice(0, 180)}…` : serialized;
  } catch {
    return String(value);
  }
}

export class HuggingFaceService {
  private readonly getToken: () => string;
  private readonly getExportDir: () => string;

  public constructor(
    private readonly db: BavaDatabase,
    private readonly fileStore: FileStore,
    private readonly apiClient: ApiGatewayClient = new ApiGatewayClient(),
    tokenProvider: string | (() => string) = appConfig.hfToken,
    exportDirProvider?: () => string,
  ) {
    this.getToken =
      typeof tokenProvider === "function"
        ? tokenProvider
        : () => tokenProvider;
    this.getExportDir =
      exportDirProvider ??
      (() => path.join(this.fileStore.rootDir, "exports", "datasets"));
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
          author:
            item.author ?? (id.includes("/") ? id.split("/")[0] : "community"),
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
      .map((entry) => {
        const entryPath = entry.path!;
        return {
          path: entryPath,
          size: Number(entry.lfs?.size ?? entry.size ?? 0),
          oid: entry.lfs?.oid ?? entry.oid ?? null,
          lfs: Boolean(entry.lfs),
          isDataFile: isTrainingDataFile(entryPath),
        };
      })
      .sort((a, b) => {
        if (a.isDataFile !== b.isDataFile) {
          return a.isDataFile ? -1 : 1;
        }
        return a.path.localeCompare(b.path);
      });

    const dataFiles = files.filter((f) => f.isDataFile);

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
      dataFilesCount: dataFiles.length,
      dataFilesTotalBytes: dataFiles.reduce((sum, f) => sum + f.size, 0),
    };
  }

  /**
   * Fetches the first sample rows & column names from Hugging Face Datasets Server
   * BEFORE downloading any files, so the user immediately sees what is inside.
   */
  public async getDatasetPreview(rawRepoId: string): Promise<HfDatasetPreview> {
    const repoId = validateHfRepoId(rawRepoId);
    const headers = this.buildHeaders();

    const splitsUrl = `${HF_DATASETS_SERVER}/splits?dataset=${encodeURIComponent(repoId)}`;
    const splitsPayload = await this.apiClient.getJson<{
      splits?: Array<{ config?: string; split?: string }>;
    }>(splitsUrl, { headers, timeoutMs: 12_000 });

    const firstSplit = splitsPayload.splits?.[0];
    if (!firstSplit?.config || !firstSplit?.split) {
      throw new Error("No previewable rows available for this dataset.");
    }

    const rowsUrl = `${HF_DATASETS_SERVER}/first-rows?dataset=${encodeURIComponent(
      repoId,
    )}&config=${encodeURIComponent(firstSplit.config)}&split=${encodeURIComponent(
      firstSplit.split,
    )}`;

    const rowsPayload = await this.apiClient.getJson<{
      features?: Array<{ name?: string }>;
      rows?: Array<{ row?: Record<string, unknown> }>;
    }>(rowsUrl, { headers, timeoutMs: 15_000, maxBytes: 4 * 1024 * 1024 });

    const columns = (rowsPayload.features ?? [])
      .map((f) => f.name)
      .filter((name): name is string => typeof name === "string")
      .slice(0, 12);

    const rows = (rowsPayload.rows ?? []).slice(0, 8).map((entry) => {
      const record = entry.row ?? {};
      const formatted: Record<string, string> = {};
      for (const col of columns) {
        formatted[col] = formatCellValue(record[col]);
      }
      return formatted;
    });

    return {
      repoId,
      config: firstSplit.config,
      split: firstSplit.split,
      columns,
      rows,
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
      await this.fileStore.ensureDirectories();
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
      const ext = path.extname(filePath).replace(/^\./, "") || "bin";
      const tempDest = resolveSafePath(
        this.fileStore.rootDir,
        "raw",
        "datasets",
        `.tmp-${task.id}.${ext}`,
      );

      const streamed = await safeFetchToFile(downloadUrl, tempDest, {
        headers,
        maxBytes: appConfig.maxDatasetDownloadBytes,
        timeoutMs: 180_000,
      });

      const rawRelativePath = path.posix.join(
        "raw",
        "datasets",
        `${streamed.sha256}.${ext}`,
      );
      const finalRawAbs = resolveSafePath(
        this.fileStore.rootDir,
        rawRelativePath,
      );
      const deduplicated = existsSync(finalRawAbs);
      if (deduplicated) {
        await unlink(tempDest).catch(() => undefined);
      } else {
        await rename(tempDest, finalRawAbs);
      }

      // Also export into an organized, human-readable dataset folder
      const datasetFolder = path.join(
        this.getExportDir(),
        sanitizeDatasetFolderName(repoId),
      );
      const exportedPath = resolveSafePath(datasetFolder, filePath);
      await mkdir(path.dirname(exportedPath), { recursive: true });
      await copyFile(finalRawAbs, exportedPath);

      let previewText = `Binary dataset file (${filePath}, ${streamed.sizeBytes} bytes).\nExported to: ${exportedPath}`;
      if (isTextPreviewable(filePath)) {
        const snippetBuf = await readFile(finalRawAbs);
        previewText = snippetBuf.subarray(0, 8192).toString("utf8");
      }

      const title = `${repoId} :: ${filePath}`;
      const markdown = [
        `# ${title}`,
        "",
        `- **Source:** Hugging Face Datasets`,
        `- **Repository:** ${HF_BASE_URL}/datasets/${repoId}`,
        `- **File:** \`${filePath}\``,
        `- **Exported Folder Path:** \`${exportedPath}\``,
        `- **Revision SHA:** \`${commitSha}\``,
        `- **License:** ${license ?? "unspecified"}`,
        `- **Size:** ${streamed.sizeBytes} bytes`,
        `- **SHA-256:** \`${streamed.sha256}\``,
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
        authors: [
          meta.author ?? (repoId.includes("/") ? repoId.split("/")[0] : "community"),
        ],
        publishedAt: meta.lastModified ?? null,
        license,
        verificationStatus: "verified",
        summary: `Hugging Face dataset file from ${repoId} (${license ?? "unspecified license"}). Saved to ${exportedPath}`,
        sectionsCount: sections.length,
      });

      const savedExtracted = await this.fileStore.saveExtractedDocument(
        doc.id,
        markdown,
        sections,
      );

      const mimeType = inferMimeType(filePath, streamed.contentType);
      const artifact = this.db.addArtifact({
        documentId: doc.id,
        rawPath: rawRelativePath,
        extractedPath: savedExtracted.markdownRelativePath,
        sectionsPath: savedExtracted.sectionsRelativePath,
        mimeType,
        sizeBytes: streamed.sizeBytes,
        sha256: streamed.sha256,
      });

      this.db.addVerification({
        documentId: doc.id,
        level: "L1",
        tool: "hf-sha256-provenance",
        verdict: "passed",
        details: {
          repoId,
          filePath,
          exportedPath,
          commitSha,
          license,
          sha256: streamed.sha256,
          sizeBytes: streamed.sizeBytes,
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
          exportedPath,
          sizeBytes: streamed.sizeBytes,
          deduplicated,
          durationMs,
        },
      });

      await this.fileStore.saveTaskTrace(task.id, {
        taskId: task.id,
        module: "huggingface",
        repoId,
        filePath,
        exportedPath,
        commitSha,
        license,
        sha256: streamed.sha256,
        sizeBytes: streamed.sizeBytes,
        deduplicated,
        durationMs,
        completedAt: new Date().toISOString(),
      });

      return {
        taskId: task.id,
        repoId,
        filePath,
        document: doc,
        artifact,
        deduplicated,
        exportedPath,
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

  /**
   * Downloads all training DATA files (or selected paths) of a dataset into
   * one cleanly named folder `<exportDir>/<author>__<dataset>/` along with
   * README.md and DATASET_INFO.json provenance manifest.
   */
  public async downloadDatasetBundle(input: {
    repoId: string;
    filePaths?: string[];
  }): Promise<HfBundleDownloadResult> {
    const repoId = validateHfRepoId(input.repoId);
    const detail = await this.getDatasetDetail(repoId);

    const targetFiles =
      input.filePaths && input.filePaths.length > 0
        ? input.filePaths.map((p) => validateHfFilePath(p))
        : detail.files.filter((f) => f.isDataFile).map((f) => f.path);

    if (targetFiles.length === 0) {
      throw new Error(
        "No training data files (.parquet, .jsonl, .csv, .json) found in this dataset.",
      );
    }

    const exportFolder = path.join(
      this.getExportDir(),
      sanitizeDatasetFolderName(repoId),
    );
    await mkdir(exportFolder, { recursive: true });

    if (detail.readme) {
      await writeFile(
        path.join(exportFolder, "README.md"),
        detail.readme,
        "utf8",
      );
    }

    const downloadedFiles: HfBundleDownloadResult["files"] = [];
    let totalBytes = 0;

    for (const filePath of targetFiles) {
      const result = await this.downloadDatasetFile({ repoId, filePath });
      totalBytes += result.artifact.sizeBytes;
      downloadedFiles.push({
        filePath,
        exportedPath: result.exportedPath,
        documentId: result.document.id,
        artifactId: result.artifact.id,
        sizeBytes: result.artifact.sizeBytes,
        sha256: result.artifact.sha256,
      });
    }

    const manifestPath = path.join(exportFolder, "DATASET_INFO.json");
    await writeFile(
      manifestPath,
      JSON.stringify(
        {
          repoId,
          source: "huggingface",
          url: detail.url,
          author: detail.author,
          license: detail.license ?? "unspecified",
          revisionSha: detail.sha,
          downloadedAt: new Date().toISOString(),
          totalFiles: downloadedFiles.length,
          totalBytes,
          files: downloadedFiles,
        },
        null,
        2,
      ),
      "utf8",
    );

    return {
      repoId,
      exportFolder,
      manifestPath,
      totalDownloaded: downloadedFiles.length,
      totalBytes,
      files: downloadedFiles,
    };
  }
}
