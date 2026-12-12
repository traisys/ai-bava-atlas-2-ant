import { ContentProcessorRegistry } from "./ContentProcessorRegistry";
import { LinkFilterProcessor } from "./processors/linkFilter";
import { TextContentProcessor } from "./processors/textCleaner";

export { ContentProcessorRegistry } from "./ContentProcessorRegistry";
export {
  classifyLinkResourceKind,
  detectContentKind,
} from "./contentKindDetector";
export {
  filterAndClassifyLinks,
  LinkFilterProcessor,
  stripTrackingParams,
  type CleanedLinkItem,
  type LinkFilterResult,
  type RawLinkItem,
} from "./processors/linkFilter";
export {
  cleanPlainText,
  cleanTextContent,
  markdownToCleanText,
  TextContentProcessor,
  type TextCleanInput,
  type TextCleanOutput,
} from "./processors/textCleaner";
export type {
  CleaningStats,
  ContentKind,
  ContentProcessor,
  ContentQualityFlag,
  LinkResourceKind,
} from "./types";

export const defaultContentRegistry = new ContentProcessorRegistry();
defaultContentRegistry.register(new TextContentProcessor());
defaultContentRegistry.register(new LinkFilterProcessor());
