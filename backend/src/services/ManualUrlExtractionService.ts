import type { BrowserContext, Page } from "playwright";

import { cleanPlainText } from "../processing";
import { randomDelay } from "../utils";
import type {
  DetailExtractionErrorCode,
  JobDetailExtractionItem,
  JobDetailExtractionResult,
} from "../types";
import { BrowserService } from "./BrowserService";

const MANUAL_NAVIGATION_TIMEOUT_MS = 45_000;
const MANUAL_DEFAULT_TIMEOUT_MS = 20_000;
const MANUAL_BODY_TIMEOUT_MS = 15_000;
const MANUAL_NETWORK_IDLE_TIMEOUT_MS = 10_000;
const MANUAL_TEXT_RETRY_COUNT = 5;
const MANUAL_TEXT_MIN_LENGTH = 200;
const MANUAL_TEXT_LIMIT = 100_000;
const MANUAL_SETTLE_DELAY_MIN_MS = 1_500;
const MANUAL_SETTLE_DELAY_MAX_MS = 3_000;
const MANUAL_RETRY_DELAY_MIN_MS = 1_000;
const MANUAL_RETRY_DELAY_MAX_MS = 2_000;
const MANUAL_COOKIE_DELAY_MIN_MS = 500;
const MANUAL_COOKIE_DELAY_MAX_MS = 1_000;

const BLOCK_MARKERS = [
  "captcha",
  "verify you are human",
  "access denied",
  "forbidden",
  "robot check",
  "cloudflare",
  "just a moment",
  "enable javascript and cookies",
];

const COOKIE_BUTTON_LABELS = [
  "Accept",
  "Accept all",
  "Allow all",
  "Souhlasim",
  "Souhlasím",
  "Prijmout vse",
  "Přijmout vše",
  "Povolit vse",
  "Povolit vše",
  "Rozumim",
  "Rozumím",
];

interface ManualPageSnapshot {
  pageTitle: string;
  h1Title: string;
  ogTitle: string;
  ogSiteName: string;
  visibleTextCandidates: string[];
  fallbackTextCandidates: string[];
  jobPostingTitle: string;
  jobPostingCompany: string;
  organizationName: string;
}

class DetailExtractionError extends Error {
  public constructor(
    public readonly errorCode: DetailExtractionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DetailExtractionError";
  }
}

export class ManualUrlExtractionService {
  public constructor(
    private readonly browserService: BrowserService = new BrowserService(),
  ) {}

  public async extractUrls(urls: string[]): Promise<JobDetailExtractionResult> {
    const startedAt = Date.now();
    const session = await this.browserService.createSession();
    const items: JobDetailExtractionItem[] = [];

    try {
      for (const [index, url] of urls.entries()) {
        this.log(`extracting manual URL ${index + 1}/${urls.length}: ${url}`);
        items.push(await this.extractUrl(session.context, url));
      }
    } finally {
      await this.browserService.closeSession(session);
      this.log(
        `extraction completed in ${((Date.now() - startedAt) / 1_000).toFixed(1)} s`,
      );
    }

    return {
      total: urls.length,
      items,
    };
  }

  private async extractUrl(
    context: BrowserContext,
    url: string,
  ): Promise<JobDetailExtractionItem> {
    const page = await context.newPage();
    const baseItem: JobDetailExtractionItem = {
      title: "Unknown",
      company: "Unknown",
      location: "",
      originalUrl: url,
      finalUrl: url,
      source: "manual-url",
      status: "error",
      detailText: "",
    };

    page.setDefaultTimeout(MANUAL_DEFAULT_TIMEOUT_MS);
    page.setDefaultNavigationTimeout(MANUAL_NAVIGATION_TIMEOUT_MS);

    try {
      await page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: MANUAL_NAVIGATION_TIMEOUT_MS,
      });

      try {
        await page.waitForSelector("body", {
          state: "attached",
          timeout: MANUAL_BODY_TIMEOUT_MS,
        });
      } catch {
        throw new DetailExtractionError(
          "body_timeout",
          "Timeout while waiting for page body",
        );
      }

      await page
        .waitForLoadState("networkidle", {
          timeout: MANUAL_NETWORK_IDLE_TIMEOUT_MS,
        })
        .catch(() => undefined);

      await randomDelay(MANUAL_SETTLE_DELAY_MIN_MS, MANUAL_SETTLE_DELAY_MAX_MS);

      await this.tryDismissCookieBanner(page);

      const initialSnapshot = await this.getManualPageSnapshot(page);

      if (this.isBlockPage(initialSnapshot)) {
        return {
          ...baseItem,
          title: this.resolveTitle(initialSnapshot),
          company: this.resolveCompany(initialSnapshot),
          finalUrl: this.safeGetPageUrl(page, url),
          errorCode: "captcha_or_block",
          error: "CAPTCHA or block page detected",
        };
      }

      const manualText = await this.waitForManualUrlText(page);

      if (manualText === "") {
        return {
          ...baseItem,
          title: this.resolveTitle(initialSnapshot),
          company: this.resolveCompany(initialSnapshot),
          finalUrl: this.safeGetPageUrl(page, url),
          errorCode: "empty_text",
          error: "Visible page text is empty",
        };
      }

      const finalSnapshot = await this.getManualPageSnapshot(page);

      if (this.isBlockPage(finalSnapshot)) {
        return {
          ...baseItem,
          title: this.resolveTitle(finalSnapshot),
          company: this.resolveCompany(finalSnapshot),
          finalUrl: this.safeGetPageUrl(page, url),
          errorCode: "captcha_or_block",
          error: "CAPTCHA or block page detected",
        };
      }

      return {
        ...baseItem,
        title: this.resolveTitle(finalSnapshot),
        company: this.resolveCompany(finalSnapshot),
        finalUrl: this.safeGetPageUrl(page, url),
        status: "success",
        detailText: cleanPlainText(manualText),
        error: undefined,
        errorCode: undefined,
      };
    } catch (error) {
      const normalizedError = this.normalizeExtractionError(error);

      return {
        ...baseItem,
        finalUrl: this.safeGetPageUrl(page, url),
        errorCode: normalizedError.errorCode,
        error: normalizedError.message,
      };
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  private async waitForManualUrlText(page: Page): Promise<string> {
    for (let attempt = 0; attempt < MANUAL_TEXT_RETRY_COUNT; attempt += 1) {
      const snapshot = await this.getManualPageSnapshot(page);
      const longestVisibleText = this.pickLongestText(snapshot.visibleTextCandidates);

      if (longestVisibleText.length >= MANUAL_TEXT_MIN_LENGTH) {
        return this.limitTextLength(longestVisibleText);
      }

      const longestFallbackText = this.pickLongestText([
        ...snapshot.visibleTextCandidates,
        ...snapshot.fallbackTextCandidates,
      ]);

      if (longestFallbackText.length >= MANUAL_TEXT_MIN_LENGTH) {
        return this.limitTextLength(longestFallbackText);
      }

      if (attempt < MANUAL_TEXT_RETRY_COUNT - 1) {
        await randomDelay(MANUAL_RETRY_DELAY_MIN_MS, MANUAL_RETRY_DELAY_MAX_MS);
      }
    }

    return "";
  }

  private async tryDismissCookieBanner(page: Page): Promise<void> {
    const dismissCookieBanner = new Function(
      "labels",
      `
        const normalizedLabels = [];

        for (const label of labels) {
          normalizedLabels.push(
            label
              .normalize("NFD")
              .replace(/[\\u0300-\\u036f]/g, "")
              .replace(/\\s+/g, " ")
              .trim()
              .toLowerCase(),
          );
        }

        const selectors = [
          "button",
          "[role='button']",
          "input[type='button']",
          "input[type='submit']",
        ];

        for (const selector of selectors) {
          const elements = Array.from(document.querySelectorAll(selector));

          for (const element of elements) {
            const text =
              "value" in element && typeof element.value === "string"
                ? element.value
                : element.textContent ?? "";
            const normalizedText = text
              .normalize("NFD")
              .replace(/[\\u0300-\\u036f]/g, "")
              .replace(/\\s+/g, " ")
              .trim()
              .toLowerCase();

            if (
              normalizedText !== ""
              && normalizedLabels.includes(normalizedText)
            ) {
              element.click();
              return true;
            }
          }
        }

        return false;
      `,
    ) as (labels: string[]) => boolean;

    const clicked = await page
      .evaluate(dismissCookieBanner, COOKIE_BUTTON_LABELS)
      .catch(() => false);

    if (clicked) {
      await randomDelay(MANUAL_COOKIE_DELAY_MIN_MS, MANUAL_COOKIE_DELAY_MAX_MS);
    }
  }

  private async getManualPageSnapshot(page: Page): Promise<ManualPageSnapshot> {
    const readManualPageSnapshot = new Function(
      `
        const normalizeInline = (value) =>
          typeof value === "string" ? value.replace(/\\s+/g, " ").trim() : "";
        const normalizeBlock = (value) =>
          typeof value === "string"
            ? value
                .replace(/\\r\\n/g, "\\n")
                .replace(/[ \\t]+$/gm, "")
                .replace(/^[ \\t]+$/gm, "")
                .replace(/\\n{4,}/g, "\\n\\n")
                .trim()
            : "";
        const pickFirst = (...values) => {
          for (const value of values) {
            const normalized = normalizeInline(value);

            if (normalized !== "") {
              return normalized;
            }
          }

          return "";
        };

        const visibleTextCandidates = [
          normalizeBlock(document.body?.innerText ?? ""),
          normalizeBlock(document.documentElement?.innerText ?? ""),
          normalizeBlock(document.querySelector("main")?.innerText ?? ""),
          normalizeBlock(document.querySelector("article")?.innerText ?? ""),
          normalizeBlock(document.querySelector('[role="main"]')?.innerText ?? ""),
        ].filter((value) => value !== "");
        const fallbackTextCandidates = [
          normalizeBlock(document.body?.textContent ?? ""),
        ].filter((value) => value !== "");

        const jsonLdScripts = Array.from(
          document.querySelectorAll('script[type="application/ld+json"]'),
        );

        let jobPostingTitle = "";
        let jobPostingCompany = "";
        let organizationName = "";

        for (const script of jsonLdScripts) {
          const scriptText = script.textContent?.trim();

          if (!scriptText) {
            continue;
          }

          try {
            const queue = [JSON.parse(scriptText)];

            while (queue.length > 0) {
              const current = queue.shift();

              if (Array.isArray(current)) {
                queue.push(...current);
                continue;
              }

              if (current === null || typeof current !== "object") {
                continue;
              }

              const record = current;
              const typeValues = Array.isArray(record["@type"])
                ? record["@type"]
                : [record["@type"]];
              let isJobPosting = false;
              let isOrganization = false;

              for (const typeValue of typeValues) {
                if (typeof typeValue !== "string") {
                  continue;
                }

                const normalizedType = typeValue.toLowerCase();

                if (normalizedType === "jobposting") {
                  isJobPosting = true;
                }

                if (normalizedType === "organization") {
                  isOrganization = true;
                }
              }

              if (isJobPosting && jobPostingTitle === "") {
                jobPostingTitle = pickFirst(record.title, record.name);
              }

              if (isJobPosting && jobPostingCompany === "") {
                const hiringOrganization = record.hiringOrganization;

                if (typeof hiringOrganization === "string") {
                  jobPostingCompany = normalizeInline(hiringOrganization);
                } else if (
                  Array.isArray(hiringOrganization)
                ) {
                  for (const organizationItem of hiringOrganization) {
                    if (typeof organizationItem === "string") {
                      jobPostingCompany = normalizeInline(organizationItem);
                    } else if (
                      organizationItem !== null
                      && typeof organizationItem === "object"
                    ) {
                      jobPostingCompany = pickFirst(
                        organizationItem.name,
                        organizationItem.legalName,
                      );
                    }

                    if (jobPostingCompany !== "") {
                      break;
                    }
                  }
                } else if (
                  hiringOrganization !== null
                  && typeof hiringOrganization === "object"
                ) {
                  jobPostingCompany = pickFirst(
                    hiringOrganization.name,
                    hiringOrganization.legalName,
                  );
                }
              }

              if (isOrganization && organizationName === "") {
                organizationName = pickFirst(record.name, record.legalName);
              }

              for (const nestedValue of Object.values(record)) {
                queue.push(nestedValue);
              }
            }
          } catch {
            // Ignore malformed JSON-LD blocks and continue.
          }
        }

        return {
          pageTitle: pickFirst(document.title),
          h1Title: pickFirst(document.querySelector("h1")?.textContent),
          ogTitle: pickFirst(
            document
              .querySelector('meta[property="og:title"]')
              ?.getAttribute("content"),
          ),
          ogSiteName: pickFirst(
            document
              .querySelector('meta[property="og:site_name"]')
              ?.getAttribute("content"),
          ),
          visibleTextCandidates,
          fallbackTextCandidates,
          jobPostingTitle,
          jobPostingCompany,
          organizationName,
        };
      `,
    ) as () => ManualPageSnapshot;

    return page
      .evaluate(readManualPageSnapshot)
      .catch(() => ({
        pageTitle: "",
        h1Title: "",
        ogTitle: "",
        ogSiteName: "",
        visibleTextCandidates: [],
        fallbackTextCandidates: [],
        jobPostingTitle: "",
        jobPostingCompany: "",
        organizationName: "",
      }));
  }

  private resolveTitle(snapshot: ManualPageSnapshot): string {
    return (
      this.pickFirstNonEmpty(
        snapshot.jobPostingTitle,
        snapshot.h1Title,
        snapshot.ogTitle,
        snapshot.pageTitle,
      ) || "Unknown"
    );
  }

  private resolveCompany(snapshot: ManualPageSnapshot): string {
    return (
      this.pickFirstNonEmpty(
        snapshot.jobPostingCompany,
        snapshot.ogSiteName,
        snapshot.organizationName,
      ) || "Unknown"
    );
  }

  private pickLongestText(values: string[]): string {
    return values.reduce((longest, current) =>
      current.length > longest.length ? current : longest, "");
  }

  private pickFirstNonEmpty(...values: string[]): string {
    return values.find((value) => value.trim() !== "") ?? "";
  }

  private limitTextLength(value: string): string {
    if (value.length <= MANUAL_TEXT_LIMIT) {
      return value;
    }

    const suffix = "\n\n[CONTENT TRUNCATED]";
    return `${value.slice(0, MANUAL_TEXT_LIMIT - suffix.length).trimEnd()}${suffix}`;
  }

  private isBlockPage(snapshot: ManualPageSnapshot): boolean {
    const combinedText = [
      snapshot.pageTitle,
      ...snapshot.visibleTextCandidates,
      ...snapshot.fallbackTextCandidates,
    ]
      .join("\n")
      .toLowerCase();

    return BLOCK_MARKERS.some((marker) => combinedText.includes(marker));
  }

  private normalizeExtractionError(error: unknown): DetailExtractionError {
    if (error instanceof DetailExtractionError) {
      return error;
    }

    if (error instanceof Error) {
      if (
        error.name === "TimeoutError"
        || error.message.toLowerCase().includes("timeout")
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
    console.log(`[manual-url-details] ${message}`);
  }
}
