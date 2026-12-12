import path from "node:path";

import type { ContentKind, LinkResourceKind } from "./types";

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".avif", ".bmp"]);
const VIDEO_EXTS = new Set([".mp4", ".webm", ".mkv", ".mov", ".avi", ".m4v"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac"]);
const ARCHIVE_EXTS = new Set([".zip", ".tar", ".gz", ".tgz", ".7z", ".rar", ".bz2", ".xz"]);
const DATASET_EXTS = new Set([".parquet", ".csv", ".tsv", ".jsonl", ".ndjson", ".arrow"]);
const DOCUMENT_EXTS = new Set([".pdf", ".docx", ".doc", ".epub", ".pptx", ".xlsx"]);

export function detectContentKind(input: {
  mimeType?: string;
  urlOrPath?: string;
}): ContentKind {
  const mime = (input.mimeType ?? "").toLowerCase().split(";")[0].trim();

  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime === "application/pdf") return "document";
  if (
    mime === "application/zip" ||
    mime === "application/gzip" ||
    mime === "application/x-tar" ||
    mime === "application/x-7z-compressed"
  ) {
    return "archive";
  }
  if (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    mime === "application/xhtml+xml"
  ) {
    return "text";
  }

  if (input.urlOrPath) {
    const cleanPath = input.urlOrPath.split("?")[0].split("#")[0].toLowerCase();
    const ext = path.extname(cleanPath);
    if (IMAGE_EXTS.has(ext)) return "image";
    if (VIDEO_EXTS.has(ext)) return "video";
    if (AUDIO_EXTS.has(ext)) return "audio";
    if (ARCHIVE_EXTS.has(ext)) return "archive";
    if (DOCUMENT_EXTS.has(ext)) return "document";
    if (ext === ".html" || ext === ".htm" || ext === ".md" || ext === ".txt" || DATASET_EXTS.has(ext)) {
      return "text";
    }
  }

  return "unknown";
}

export function classifyLinkResourceKind(url: string): LinkResourceKind {
  const cleanPath = url.split("?")[0].split("#")[0].toLowerCase();
  const ext = path.extname(cleanPath);

  if (ext === ".pdf") return "pdf";
  if (DATASET_EXTS.has(ext)) return "dataset";
  if (ARCHIVE_EXTS.has(ext)) return "archive";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";
  if (AUDIO_EXTS.has(ext)) return "audio";
  return "page";
}
