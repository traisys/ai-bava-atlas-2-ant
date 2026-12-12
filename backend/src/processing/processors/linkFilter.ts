import { classifyLinkResourceKind } from "../contentKindDetector";
import type {
  ContentKind,
  ContentProcessor,
  LinkResourceKind,
} from "../types";

export interface RawLinkItem {
  url: string;
  title: string;
}

export interface CleanedLinkItem {
  url: string;
  title: string;
  kind: LinkResourceKind;
}

export interface LinkFilterResult {
  links: CleanedLinkItem[];
  rawCount: number;
  keptCount: number;
  filteredCount: number;
}

const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "yclid",
  "si",
  "ref",
  "ref_src",
  "ref_url",
]);

const NOISE_PATH_PATTERNS = [
  /\/(login|signin|sign-in|signup|sign-up|register|logout|auth|oauth)(\/|$)/i,
  /\/(privacy|privacy-policy|terms|terms-of-use|terms-of-service|cookies|cookie-policy|gdpr|legal|imprint)(\/|$)/i,
  /\/(cart|checkout|wishlist|my-account|account|settings)(\/|$)/i,
  /\/(wp-login\.php|wp-admin|xmlrpc\.php)/i,
];

const NOISE_HOSTS = new Set([
  "facebook.com",
  "www.facebook.com",
  "m.facebook.com",
  "twitter.com",
  "x.com",
  "linkedin.com",
  "www.linkedin.com",
  "instagram.com",
  "www.instagram.com",
  "pinterest.com",
  "www.pinterest.com",
  "t.me",
  "wa.me",
]);

const SHARE_PATH_PATTERN = /\/(sharer|share|intent\/tweet|sharing|send)(\/|$)/i;

export function stripTrackingParams(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }

    parsed.hash = "";
    const keysToDelete: string[] = [];
    parsed.searchParams.forEach((_value, key) => {
      const lower = key.toLowerCase();
      if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) {
        keysToDelete.push(key);
      }
    });

    for (const key of keysToDelete) {
      parsed.searchParams.delete(key);
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

function isNoiseLink(parsed: URL, title: string): boolean {
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();

  if (NOISE_HOSTS.has(host) && SHARE_PATH_PATTERN.test(pathname)) {
    return true;
  }

  if (NOISE_PATH_PATTERNS.some((pattern) => pattern.test(pathname))) {
    return true;
  }

  const lowerTitle = title.trim().toLowerCase();
  if (
    lowerTitle === "privacy policy" ||
    lowerTitle === "terms of service" ||
    lowerTitle === "cookie policy" ||
    lowerTitle === "sign in" ||
    lowerTitle === "log in"
  ) {
    return true;
  }

  return false;
}

export class LinkFilterProcessor
  implements ContentProcessor<RawLinkItem[], LinkFilterResult>
{
  public readonly id = "link-filter";
  public readonly supportedKinds: readonly ContentKind[] = ["text"];

  public process(rawLinks: RawLinkItem[]): LinkFilterResult {
    const seen = new Set<string>();
    const kept: CleanedLinkItem[] = [];

    for (const item of rawLinks) {
      const cleanedUrl = stripTrackingParams(item.url);
      if (!cleanedUrl || seen.has(cleanedUrl)) {
        continue;
      }

      let parsed: URL;
      try {
        parsed = new URL(cleanedUrl);
      } catch {
        continue;
      }

      if (isNoiseLink(parsed, item.title)) {
        continue;
      }

      seen.add(cleanedUrl);
      kept.push({
        url: cleanedUrl,
        title: item.title.replace(/\s+/g, " ").trim().slice(0, 160) || cleanedUrl,
        kind: classifyLinkResourceKind(cleanedUrl),
      });
    }

    return {
      links: kept,
      rawCount: rawLinks.length,
      keptCount: kept.length,
      filteredCount: Math.max(0, rawLinks.length - kept.length),
    };
  }
}

const defaultLinkFilter = new LinkFilterProcessor();

export function filterAndClassifyLinks(
  rawLinks: RawLinkItem[],
): LinkFilterResult {
  return defaultLinkFilter.process(rawLinks);
}
