import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { maskSecret, SettingsStore } from "../src/storage/settingsStore";

test("maskSecret hides secret contents and preserves only last 4 chars", () => {
  assert.equal(maskSecret(""), "");
  assert.equal(maskSecret("abc"), "••••");
  assert.equal(maskSecret("hf_supersecret9876"), "••••9876");
});

test("SettingsStore persists settings locally, masks secrets, and manages custom APIs", () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "bava-atlas-settings-"));

  try {
    const store = new SettingsStore(tempDir);

    const updatedAi = store.updateAiConnector({
      url: "http://127.0.0.1:8080/v1/chat/completions",
      apiKey: "secret-key-1234",
      timeoutMs: 30000,
    });
    assert.equal(updatedAi.aiConnector.url, "http://127.0.0.1:8080/v1/chat/completions");
    assert.equal(updatedAi.aiConnector.hasApiKey, true);
    assert.equal(updatedAi.aiConnector.maskedApiKey, "••••1234");

    // Updating URL without passing apiKey must keep existing secret intact
    store.updateAiConnector({ url: "http://127.0.0.1:9090/v1/chat/completions" });
    assert.equal(store.getAiConnectorConfig().apiKey, "secret-key-1234");

    const conn = store.saveExternalApi({
      name: "Europe PMC",
      baseUrl: "https://www.ebi.ac.uk/europepmc/webservices/rest",
      testPath: "/search?query=diabetes&format=json&pageSize=1",
      authType: "bearer",
      apiKey: "token-abcd",
    });
    assert.equal(conn.name, "Europe PMC");
    assert.equal(conn.hasApiKey, true);
    assert.equal(conn.maskedApiKey, "••••abcd");

    // Reload from disk to verify persistence
    const reloaded = new SettingsStore(tempDir);
    const publicReloaded = reloaded.getPublicSettings();
    assert.equal(publicReloaded.aiConnector.url, "http://127.0.0.1:9090/v1/chat/completions");
    assert.equal(publicReloaded.externalApis.length, 1);

    assert.equal(reloaded.deleteExternalApi(conn.id), true);
    assert.equal(reloaded.getPublicSettings().externalApis.length, 0);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
