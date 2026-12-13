import crypto from "node:crypto";
import dns from "node:dns/promises";
import { createWriteStream } from "node:fs";
import { mkdir, unlink } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import type { BrowserContext } from "playwright";

export class SsrfBlockedError extends Error {
  public constructor(
    public readonly targetUrl: string,
    message: string,
  ) {
    super(message);
    this.name = "SsrfBlockedError";
  }
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
]);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) {
    return null;
  }

  let result = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (octet < 0 || octet > 255) {
      return null;
    }
    result = (result << 8) | octet;
  }

  return result >>> 0;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const num = ipv4ToInt(ip);
  if (num === null) {
    return true;
  }

  const first = (num >>> 24) & 0xff;
  const second = (num >>> 16) & 0xff;

  if (first === 0) return true; // 0.0.0.0/8
  if (first === 10) return true; // 10.0.0.0/8
  if (first === 100 && second >= 64 && second <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (first === 127) return true; // 127.0.0.0/8 (loopback)
  if (first === 169 && second === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (first === 172 && second >= 16 && second <= 31) return true; // 172.16.0.0/12
  if (first === 192 && second === 0 && ((num >>> 8) & 0xff) === 0) return true; // 192.0.0.0/24
  if (first === 192 && second === 0 && ((num >>> 8) & 0xff) === 2) return true; // 192.0.2.0/24
  if (first === 192 && second === 168) return true; // 192.168.0.0/16
  if (first === 198 && (second === 18 || second === 19)) return true; // 198.18.0.0/15
  if (first >= 224) return true; // multicast & reserved (224.0.0.0/4+)

  return false;
}

function isPrivateOrReservedIpv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];

  if (ip === "::" || ip === "::1") {
    return true;
  }

  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice("::ffff:".length);
    if (net.isIPv4(mapped)) {
      return isPrivateOrReservedIpv4(mapped);
    }
    const hexParts = mapped.split(":");
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts[0], 16);
      const lo = Number.parseInt(hexParts[1], 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        const ipv4 = `${(hi >>> 8) & 0xff}.${hi & 0xff}.${(lo >>> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrReservedIpv4(ipv4);
      }
    }
  }

  // Unique local addresses fc00::/7 (fc.. or fd..)
  if (/^f[cd][0-9a-f]{2}:/i.test(ip)) {
    return true;
  }

  // Link-local fe80::/10 (fe80..febf)
  if (/^fe[89ab][0-9a-f]:/i.test(ip)) {
    return true;
  }

  // Multicast ff00::/8
  if (/^ff[0-9a-f]{2}:/i.test(ip)) {
    return true;
  }

  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const cleaned = ip.trim().replace(/^\[|\]$/g, "");
  const ipVersion = net.isIP(cleaned);

  if (ipVersion === 4) {
    return isPrivateOrReservedIpv4(cleaned);
  }
  if (ipVersion === 6) {
    return isPrivateOrReservedIpv6(cleaned);
  }

  return true;
}

export interface ValidateUrlOptions {
  skipDnsLookup?: boolean;
}

export async function validateSafeUrl(
  rawUrl: string,
  options: ValidateUrlOptions = {},
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError(rawUrl, "Invalid URL format");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SsrfBlockedError(
      rawUrl,
      `Blocked protocol "${parsed.protocol}". Only http and https are allowed.`,
    );
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname) {
    throw new SsrfBlockedError(rawUrl, "URL hostname is empty");
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new SsrfBlockedError(rawUrl, `Blocked local/internal host "${hostname}"`);
  }

  if (net.isIP(hostname) !== 0) {
    if (isBlockedIpAddress(hostname)) {
      throw new SsrfBlockedError(rawUrl, `Blocked private or reserved IP "${hostname}"`);
    }
    return parsed;
  }

  if (!options.skipDnsLookup) {
    let records: Array<{ address: string }>;
    try {
      records = await dns.lookup(hostname, { all: true, verbatim: true });
    } catch {
      throw new SsrfBlockedError(rawUrl, `Unable to resolve host "${hostname}"`);
    }

    if (records.length === 0) {
      throw new SsrfBlockedError(rawUrl, `No DNS records returned for "${hostname}"`);
    }

    for (const record of records) {
      if (isBlockedIpAddress(record.address)) {
        throw new SsrfBlockedError(
          rawUrl,
          `Host "${hostname}" resolved to blocked private/reserved IP "${record.address}"`,
        );
      }
    }
  }

  return parsed;
}

export interface SafeFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export interface SafeFetchResult {
  finalUrl: string;
  status: number;
  contentType: string;
  headers: Record<string, string>;
  body: Buffer;
}

export async function safeFetch(
  initialUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const maxRedirects = options.maxRedirects ?? 5;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const maxBytes = options.maxBytes ?? 15 * 1024 * 1024;

  let currentUrl = initialUrl;

  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount += 1) {
    await validateSafeUrl(currentUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(currentUrl, {
        method: options.method ?? "GET",
        headers: options.headers,
        body: options.body,
        redirect: "manual",
        signal: controller.signal,
      });

      if (
        response.status >= 300 &&
        response.status < 400 &&
        response.headers.get("location")
      ) {
        if (redirectCount === maxRedirects) {
          throw new SsrfBlockedError(currentUrl, "Too many HTTP redirects");
        }
        const location = response.headers.get("location")!;
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      const contentLengthHeader = response.headers.get("content-length");
      if (contentLengthHeader) {
        const declaredSize = Number(contentLengthHeader);
        if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
          throw new Error(`Response size ${declaredSize} exceeds limit of ${maxBytes} bytes`);
        }
      }

      const chunks: Uint8Array[] = [];
      let totalSize = 0;

      if (response.body) {
        const reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            totalSize += value.byteLength;
            if (totalSize > maxBytes) {
              await reader.cancel();
              throw new Error(`Response stream exceeded limit of ${maxBytes} bytes`);
            }
            chunks.push(value);
          }
        }
      }

      const headersObject: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headersObject[key.toLowerCase()] = value;
      });

      return {
        finalUrl: currentUrl,
        status: response.status,
        contentType: response.headers.get("content-type") ?? "",
        headers: headersObject,
        body: Buffer.concat(chunks),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new SsrfBlockedError(initialUrl, "Redirect limit exceeded");
}

export interface SafeStreamDownloadResult {
  finalUrl: string;
  status: number;
  contentType: string;
  sizeBytes: number;
  sha256: string;
}

/**
 * Streams a remote HTTP/HTTPS resource directly to a local file while
 * enforcing SSRF validation on every redirect, strict maxBytes limit,
 * and computing SHA-256 on the fly (minimal RAM usage for large datasets).
 */
export async function safeFetchToFile(
  initialUrl: string,
  destPath: string,
  options: SafeFetchOptions = {},
): Promise<SafeStreamDownloadResult> {
  const maxRedirects = options.maxRedirects ?? 6;
  const timeoutMs = options.timeoutMs ?? 120_000;
  const maxBytes = options.maxBytes ?? 500 * 1024 * 1024;

  let currentUrl = initialUrl;

  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount += 1) {
    await validateSafeUrl(currentUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(currentUrl, {
        method: "GET",
        headers: options.headers,
        redirect: "manual",
        signal: controller.signal,
      });

      if (
        response.status >= 300 &&
        response.status < 400 &&
        response.headers.get("location")
      ) {
        if (redirectCount === maxRedirects) {
          throw new SsrfBlockedError(currentUrl, "Too many HTTP redirects");
        }
        currentUrl = new URL(
          response.headers.get("location")!,
          currentUrl,
        ).toString();
        continue;
      }

      if (response.status >= 400) {
        throw new Error(`Remote server returned HTTP ${response.status}`);
      }

      const contentLengthHeader = response.headers.get("content-length");
      if (contentLengthHeader) {
        const declaredSize = Number(contentLengthHeader);
        if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
          throw new Error(
            `File size (${Math.round(declaredSize / (1024 * 1024))} MB) exceeds download limit (${Math.round(maxBytes / (1024 * 1024))} MB)`,
          );
        }
      }

      await mkdir(path.dirname(destPath), { recursive: true });
      const hash = crypto.createHash("sha256");
      const out = createWriteStream(destPath);
      let totalSize = 0;

      try {
        if (response.body) {
          const reader = response.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              totalSize += value.byteLength;
              if (totalSize > maxBytes) {
                await reader.cancel();
                throw new Error(
                  `Stream exceeded download limit of ${Math.round(maxBytes / (1024 * 1024))} MB`,
                );
              }
              hash.update(value);
              if (!out.write(value)) {
                await new Promise<void>((resolve) => out.once("drain", resolve));
              }
            }
          }
        }
        await new Promise<void>((resolve, reject) => {
          out.on("error", reject);
          out.end(() => resolve());
        });
      } catch (streamErr) {
        out.destroy();
        await unlink(destPath).catch(() => undefined);
        throw streamErr;
      }

      return {
        finalUrl: currentUrl,
        status: response.status,
        contentType: response.headers.get("content-type") ?? "",
        sizeBytes: totalSize,
        sha256: hash.digest("hex"),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new SsrfBlockedError(initialUrl, "Redirect limit exceeded");
}

export interface SafeStreamResponse {
  finalUrl: string;
  status: number;
  contentType: string;
  contentLength: string | null;
  body: ReadableStream<Uint8Array>;
}

/**
 * Opens an SSRF-checked streaming HTTP response (following redirects manually)
 * suitable for piping directly to the browser without buffering or writing to disk.
 */
export async function safeFetchStream(
  initialUrl: string,
  options: {
    headers?: Record<string, string>;
    signal?: AbortSignal;
    maxRedirects?: number;
  } = {},
): Promise<SafeStreamResponse> {
  const maxRedirects = options.maxRedirects ?? 6;
  let currentUrl = initialUrl;

  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount += 1) {
    await validateSafeUrl(currentUrl);

    const response = await fetch(currentUrl, {
      method: "GET",
      headers: options.headers,
      redirect: "manual",
      signal: options.signal,
    });

    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers.get("location")
    ) {
      if (redirectCount === maxRedirects) {
        throw new SsrfBlockedError(currentUrl, "Too many HTTP redirects");
      }
      currentUrl = new URL(
        response.headers.get("location")!,
        currentUrl,
      ).toString();
      continue;
    }

    if (response.status >= 400 || !response.body) {
      throw new Error(`Remote server returned HTTP ${response.status}`);
    }

    return {
      finalUrl: currentUrl,
      status: response.status,
      contentType:
        response.headers.get("content-type") ?? "application/octet-stream",
      contentLength: response.headers.get("content-length"),
      body: response.body,
    };
  }

  throw new SsrfBlockedError(initialUrl, "Redirect limit exceeded");
}

export async function attachPlaywrightSsrfGuard(
  context: BrowserContext,
): Promise<void> {
  await context.route("**/*", async (route) => {
    const requestUrl = route.request().url();

    // Allow harmless browser internal/inline schemes used by pages themselves
    if (
      requestUrl.startsWith("data:") ||
      requestUrl.startsWith("blob:") ||
      requestUrl === "about:blank"
    ) {
      await route.continue();
      return;
    }

    try {
      await validateSafeUrl(requestUrl);
      await route.continue();
    } catch {
      await route.abort("blockedbyclient");
    }
  });
}
