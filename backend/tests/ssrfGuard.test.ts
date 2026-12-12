import assert from "node:assert/strict";
import test from "node:test";

import { resolveSafePath, PathTraversalError } from "../src/security/pathSafety";
import {
  isBlockedIpAddress,
  SsrfBlockedError,
  validateSafeUrl,
} from "../src/security/ssrfGuard";

test("blocks private, loopback, link-local, and metadata IPv4/IPv6 addresses", () => {
  const blockedIps = [
    "127.0.0.1",
    "127.255.255.254",
    "10.0.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "0.0.0.0",
    "100.64.0.1",
    "::1",
    "fc00::1",
    "fd12:3456:789a::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.5",
  ];

  for (const ip of blockedIps) {
    assert.equal(
      isBlockedIpAddress(ip),
      true,
      `Expected IP ${ip} to be blocked`,
    );
  }
});

test("allows public IPv4 and IPv6 addresses", () => {
  const allowedIps = ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"];

  for (const ip of allowedIps) {
    assert.equal(
      isBlockedIpAddress(ip),
      false,
      `Expected public IP ${ip} to be allowed`,
    );
  }
});

test("validateSafeUrl rejects non-http protocols and local/private hosts", async () => {
  const blockedUrls = [
    "file:///etc/passwd",
    "ftp://example.com/file.txt",
    "javascript:alert(1)",
    "http://localhost:4000/api/health",
    "http://127.0.0.1:8080/admin",
    "http://169.254.169.254/latest/meta-data/",
    "http://192.168.0.1/",
    "http://[::1]:4000/",
    "https://service.local/secret",
    "https://metadata.google.internal/",
  ];

  for (const url of blockedUrls) {
    await assert.rejects(
      () => validateSafeUrl(url, { skipDnsLookup: true }),
      SsrfBlockedError,
      `Expected URL ${url} to be rejected`,
    );
  }
});

test("validateSafeUrl accepts public https URL when DNS check is skipped", async () => {
  const parsed = await validateSafeUrl("https://europepmc.org/articles/PMC12345", {
    skipDnsLookup: true,
  });
  assert.equal(parsed.hostname, "europepmc.org");
});

test("resolveSafePath blocks path traversal attempts", () => {
  const safe = resolveSafePath("D:/storage", "raw/html/abc.html");
  assert.ok(safe.endsWith("abc.html"));

  assert.throws(
    () => resolveSafePath("D:/storage", "../../Windows/System32"),
    PathTraversalError,
  );
  assert.throws(
    () => resolveSafePath("D:/storage", "raw/\0evil.txt"),
    PathTraversalError,
  );
});
