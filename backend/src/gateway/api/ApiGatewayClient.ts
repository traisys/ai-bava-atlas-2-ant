import { appConfig } from "../../config/env";
import { safeFetch, type SafeFetchResult } from "../../security/ssrfGuard";

export interface ApiRequestOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
}

export class ApiHttpError extends Error {
  public constructor(
    public readonly status: number,
    public readonly url: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiHttpError";
  }
}

/**
 * Shared SSRF-safe API Gateway client for external data providers
 * (Hugging Face, Europe PMC, PubMed, OpenAlex, Crossref, and custom APIs).
 */
export class ApiGatewayClient {
  private readonly defaultUserAgent = "BavaAtlas/0.1 (+personal-research-engine)";

  public async getJson<T>(
    url: string,
    options: ApiRequestOptions = {},
  ): Promise<T> {
    const result = await this.fetchWithGuard(url, {
      ...options,
      headers: {
        Accept: "application/json",
        ...options.headers,
      },
    });

    try {
      return JSON.parse(result.body.toString("utf8")) as T;
    } catch {
      throw new Error(`Invalid JSON response from ${url}`);
    }
  }

  public async getText(
    url: string,
    options: ApiRequestOptions = {},
  ): Promise<string> {
    const result = await this.fetchWithGuard(url, {
      ...options,
      headers: {
        Accept: "text/plain,text/markdown,*/*;q=0.8",
        ...options.headers,
      },
    });

    return result.body.toString("utf8");
  }

  public async downloadBinary(
    url: string,
    options: ApiRequestOptions = {},
  ): Promise<SafeFetchResult> {
    return this.fetchWithGuard(url, {
      ...options,
      maxBytes: options.maxBytes ?? appConfig.maxDatasetDownloadBytes,
      timeoutMs: options.timeoutMs ?? 60_000,
    });
  }

  private async fetchWithGuard(
    url: string,
    options: ApiRequestOptions,
  ): Promise<SafeFetchResult> {
    const result = await safeFetch(url, {
      method: "GET",
      timeoutMs: options.timeoutMs ?? 20_000,
      maxBytes: options.maxBytes ?? appConfig.maxHttpResponseBytes,
      headers: {
        "User-Agent": this.defaultUserAgent,
        ...options.headers,
      },
    });

    if (result.status >= 400) {
      const preview = result.body.toString("utf8").slice(0, 200).trim();
      throw new ApiHttpError(
        result.status,
        url,
        `API returned HTTP ${result.status}${preview ? `: ${preview}` : ""}`,
      );
    }

    return result;
  }
}
