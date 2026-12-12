export type ContentKind =
  | "text"
  | "document"
  | "archive"
  | "image"
  | "video"
  | "audio"
  | "unknown";

export type LinkResourceKind =
  | "page"
  | "pdf"
  | "archive"
  | "dataset"
  | "image"
  | "video"
  | "audio";

export type ContentQualityFlag = "ok" | "low_text" | "suspected_block";

export interface CleaningStats {
  rawCharCount: number;
  cleanedCharCount: number;
  reductionPercent: number;
  removedNoiseLines: number;
  removedDuplicateLines: number;
  rawLinksCount: number;
  keptLinksCount: number;
  filteredLinksCount: number;
  qualityFlag: ContentQualityFlag;
}

export interface ContentProcessor<TInput = unknown, TOutput = unknown> {
  readonly id: string;
  readonly supportedKinds: readonly ContentKind[];
  process(input: TInput): TOutput;
}
