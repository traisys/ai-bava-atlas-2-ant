import type { ContentKind, ContentProcessor } from "./types";

/**
 * Extensible registry of content processors indexed by ContentKind.
 * Today handles text/document cleaning; ready for future image, video,
 * audio, and archive processors without changing core acquisition flows.
 */
export class ContentProcessorRegistry {
  private readonly processors = new Map<string, ContentProcessor>();

  public register(processor: ContentProcessor): void {
    this.processors.set(processor.id, processor);
  }

  public getById<TInput = unknown, TOutput = unknown>(
    id: string,
  ): ContentProcessor<TInput, TOutput> | undefined {
    return this.processors.get(id) as
      | ContentProcessor<TInput, TOutput>
      | undefined;
  }

  public listForKind(kind: ContentKind): ContentProcessor[] {
    return Array.from(this.processors.values()).filter((processor) =>
      processor.supportedKinds.includes(kind),
    );
  }

  public listAll(): ContentProcessor[] {
    return Array.from(this.processors.values());
  }
}
