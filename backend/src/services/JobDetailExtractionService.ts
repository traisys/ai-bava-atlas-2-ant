import type { Page } from "playwright";

import type { Job } from "../../../shared/types/Job";
import { cleanPlainText } from "../processing";
import { randomDelay } from "../utils";
import { BrowserService } from "./BrowserService";
import type {
  DetailExtractionErrorCode,
  JobDetailExtractionItem,
  JobDetailExtractionResult,
} from "../types";

const DETAIL_NAVIGATION_TIMEOUT_MS = 45_000;
const DETAIL_NETWORK_IDLE_TIMEOUT_MS = 15_000;
const DETAIL_BODY_TIMEOUT_MS = 15_000;
const DETAIL_SETTLE_DELAY_MIN_MS = 2_000;
const DETAIL_SETTLE_DELAY_MAX_MS = 4_000;
const BETWEEN_JOBS_DELAY_MIN_MS = 4_000;
const BETWEEN_JOBS_DELAY_MAX_MS = 8_000;
const DETAIL_TEXT_LIMIT = 50_000;

const BLOCK_MARKERS = [
  "captcha",
  "robot",
  "access denied",
  "forbidden",
  "verify you are human",
  "cloudflare",
  "blocked",
];

class DetailExtractionError extends Error {
  public constructor(
    public readonly errorCode: DetailExtractionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DetailExtractionError";
  }
}

export class JobDetailExtractionService {
  public constructor(
    private readonly browserService: BrowserService = new BrowserService(),
  ) {}

  public async extractDetails(jobs: Job[]): Promise<JobDetailExtractionResult> {
    const startedAt = Date.now();
    const session = await this.browserService.createSession();
    const items: JobDetailExtractionItem[] = [];

    try {
      for (const [index, job] of jobs.entries()) {
        this.log(`extracting detail page ${index + 1}/${jobs.length}: ${job.url}`);
        items.push(await this.extractJobDetail(session.page, job));

        if (index < jobs.length - 1) {
          await randomDelay(
            BETWEEN_JOBS_DELAY_MIN_MS,
            BETWEEN_JOBS_DELAY_MAX_MS,
          );
        }
      }
    } finally {
      await this.browserService.closeSession(session);
      this.log(
        `extraction completed in ${((Date.now() - startedAt) / 1_000).toFixed(1)} s`,
      );
    }

    return {
      total: jobs.length,
      items,
    };
  }

  private async extractJobDetail(
    page: Page,
    job: Job,
  ): Promise<JobDetailExtractionItem> {
    const baseItem = {
      title: job.title,
      company: job.company,
      location: job.location,
      originalUrl: job.url,
      finalUrl: job.url,
      detailText: "",
    };

    try {
      await page.goto(job.url, {
        waitUntil: "domcontentloaded",
        timeout: DETAIL_NAVIGATION_TIMEOUT_MS,
      });

      await page
        .waitForLoadState("networkidle", {
          timeout: DETAIL_NETWORK_IDLE_TIMEOUT_MS,
        })
        .catch(() => undefined);

      try {
        await page.waitForSelector("body", {
          timeout: DETAIL_BODY_TIMEOUT_MS,
        });
      } catch {
        throw new DetailExtractionError(
          "body_timeout",
          "Timeout while waiting for page body",
        );
      }

      await randomDelay(DETAIL_SETTLE_DELAY_MIN_MS, DETAIL_SETTLE_DELAY_MAX_MS);

      const finalUrl = this.safeGetPageUrl(page, job.url);
      const [pageTitle, pageText] = await Promise.all([
        page.title().catch(() => ""),
        this.getVisiblePageText(page),
      ]);

      if (this.isBlockPage(pageTitle, pageText)) {
        return {
          ...baseItem,
          finalUrl,
          status: "error",
          errorCode: "captcha_or_block",
          error: "CAPTCHA or block page detected",
        };
      }

      const detailText = cleanPlainText(this.normalizeDetailText(pageText)).slice(
        0,
        DETAIL_TEXT_LIMIT,
      );

      if (detailText === "") {
        return {
          ...baseItem,
          finalUrl,
          status: "error",
          errorCode: "empty_text",
          error: "Visible page text is empty",
        };
      }

      return {
        ...baseItem,
        finalUrl,
        status: "success",
        detailText,
      };
    } catch (error) {
      const normalizedError = this.normalizeExtractionError(error);

      return {
        ...baseItem,
        finalUrl: this.safeGetPageUrl(page, job.url),
        status: "error",
        errorCode: normalizedError.errorCode,
        error: normalizedError.message,
      };
    }
  }

  private async getVisiblePageText(page: Page): Promise<string> {
    return page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
  }

  private isBlockPage(pageTitle: string, pageText: string): boolean {
    const normalizedText = `${pageTitle}\n${pageText}`.toLowerCase();

    return BLOCK_MARKERS.some((marker) => normalizedText.includes(marker));
  }

  private normalizeDetailText(pageText: string): string {
    return pageText
      .replace(/\r\n/g, "\n")
      .replace(/[ \t]+$/gm, "")
      .replace(/\n{4,}/g, "\n\n\n")
      .trim();
  }

  private normalizeExtractionError(error: unknown): DetailExtractionError {
    if (error instanceof DetailExtractionError) {
      return error;
    }

    if (error instanceof Error) {
      if (
        error.name === "TimeoutError" ||
        error.message.toLowerCase().includes("timeout")
      ) {
        return new DetailExtractionError(
          "navigation_timeout",
          "Timeout while loading detail page",
        );
      }

      return new DetailExtractionError(
        "unexpected_error",
        `Unexpected error while extracting detail page: ${error.message}`,
      );
    }

    return new DetailExtractionError(
      "unexpected_error",
      "Unexpected error while extracting detail page",
    );
  }

  private safeGetPageUrl(page: Page, fallbackUrl: string): string {
    try {
      const currentUrl = page.url();
      return currentUrl.trim() === "" ? fallbackUrl : currentUrl;
    } catch {
      return fallbackUrl;
    }
  }

  private log(message: string): void {
    console.log(`[job-details] ${message}`);
  }
}
