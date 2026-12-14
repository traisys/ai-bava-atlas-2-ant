import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";

import { appConfig } from "../config/env";
import { attachPlaywrightSsrfGuard } from "../security/ssrfGuard";

export interface BrowserSession {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  release?: () => void;
}

export interface BrowserSessionOptions {
  enableSsrfGuard?: boolean;
  timeoutMs?: number;
}

class ConcurrencySemaphore {
  private activeCount = 0;
  private readonly waitQueue: Array<() => void> = [];

  public constructor(private readonly maxConcurrent: number) {}

  public get active(): number {
    return this.activeCount;
  }

  public get queued(): number {
    return this.waitQueue.length;
  }

  public get limit(): number {
    return this.maxConcurrent;
  }

  public async acquire(): Promise<() => void> {
    if (this.activeCount < this.maxConcurrent) {
      this.activeCount += 1;
      return this.createReleaseFn();
    }

    return new Promise<() => void>((resolve) => {
      this.waitQueue.push(() => {
        this.activeCount += 1;
        resolve(this.createReleaseFn());
      });
    });
  }

  private createReleaseFn(): () => void {
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.activeCount = Math.max(0, this.activeCount - 1);
      const next = this.waitQueue.shift();
      if (next) {
        next();
      }
    };
  }
}

const globalBrowserSemaphore = new ConcurrencySemaphore(
  appConfig.maxBrowserPages,
);

export function getBrowserPoolStats(): {
  active: number;
  queued: number;
  limit: number;
} {
  return {
    active: globalBrowserSemaphore.active,
    queued: globalBrowserSemaphore.queued,
    limit: globalBrowserSemaphore.limit,
  };
}

export class BrowserService {
  public async createSession(
    options: BrowserSessionOptions = {},
  ): Promise<BrowserSession> {
    const release = await globalBrowserSemaphore.acquire();
    const timeoutMs = options.timeoutMs ?? appConfig.browserTimeoutMs;
    const enableSsrfGuard = options.enableSsrfGuard ?? true;

    let browser: Browser | undefined;
    try {
      browser = await this.launchChromium();
      const context = await browser.newContext();
      if (enableSsrfGuard) {
        await attachPlaywrightSsrfGuard(context);
      }

      const page = await context.newPage();
      page.setDefaultTimeout(timeoutMs);
      page.setDefaultNavigationTimeout(timeoutMs);

      return {
        browser,
        context,
        page,
        release,
      };
    } catch (error) {
      await browser?.close().catch(() => undefined);
      release();
      throw error;
    }
  }

  public async closeSession(session?: BrowserSession): Promise<void> {
    if (!session) {
      return;
    }

    try {
      await session.browser.close();
    } finally {
      session.release?.();
    }
  }

  private async launchChromium(): Promise<Browser> {
    const channelSetting = appConfig.playwrightChannel.toLowerCase();

    // Explicit channel (e.g. "msedge" or "chrome")
    if (channelSetting && channelSetting !== "auto") {
      return chromium.launch({
        headless: true,
        channel: channelSetting,
      });
    }

    // In desktop/portable "auto" mode on Windows, prefer system Edge/Chrome to avoid bundling Chromium.
    const launchAttempts: Array<{ label: string; channel?: string }> =
      channelSetting === "auto"
        ? [
            { label: "msedge", channel: "msedge" },
            { label: "chrome", channel: "chrome" },
            { label: "bundled-chromium" },
          ]
        : [
            { label: "bundled-chromium" },
            { label: "msedge", channel: "msedge" },
            { label: "chrome", channel: "chrome" },
          ];

    let lastError: unknown;
    for (const attempt of launchAttempts) {
      try {
        return await chromium.launch({
          headless: true,
          ...(attempt.channel ? { channel: attempt.channel } : {}),
        });
      } catch (err) {
        lastError = err;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("Failed to launch Chromium/Edge/Chrome browser for Playwright.");
  }
}
