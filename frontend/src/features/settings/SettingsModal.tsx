import { FormEvent, useEffect, useState } from "react";

import { getApiBaseUrl, testAiConnector } from "../../api/config";
import {
  deleteExternalApiConnection,
  fetchSettings,
  saveAiConnectorSettings,
  saveExternalApiConnection,
  saveHuggingFaceSettings,
  testExternalApiConnection,
  testHuggingFaceConnection,
  type ConnectionTestDto,
  type ExternalApiAuthType,
  type SettingsResponseDto,
} from "./settingsApi";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSettingsChanged?: () => void;
}

type SettingsTab = "ai" | "apis" | "core";

function formatMb(bytes?: number): string {
  if (!bytes) return "—";
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export default function SettingsModal({
  open,
  onClose,
  onSettingsChanged,
}: SettingsModalProps): JSX.Element | null {
  const [tab, setTab] = useState<SettingsTab>("ai");
  const [settings, setSettings] = useState<SettingsResponseDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // AI Connector form
  const [aiUrl, setAiUrl] = useState("");
  const [aiKey, setAiKey] = useState("");
  const [aiTimeout, setAiTimeout] = useState("45000");
  const [savingAi, setSavingAi] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<ConnectionTestDto | null>(
    null,
  );

  // Hugging Face form
  const [hfToken, setHfToken] = useState("");
  const [hfExportDir, setHfExportDir] = useState("");
  const [savingHf, setSavingHf] = useState(false);
  const [testingHf, setTestingHf] = useState(false);
  const [hfTestResult, setHfTestResult] = useState<ConnectionTestDto | null>(
    null,
  );

  // Custom External API form
  const [apiName, setApiName] = useState("");
  const [apiBaseUrl, setApiBaseUrl] = useState("");
  const [apiTestPath, setApiTestPath] = useState("");
  const [apiAuthType, setApiAuthType] = useState<ExternalApiAuthType>("none");
  const [apiHeaderName, setApiHeaderName] = useState("X-API-Key");
  const [apiKey, setApiKey] = useState("");
  const [savingApi, setSavingApi] = useState(false);
  const [testingApiId, setTestingApiId] = useState<string | null>(null);
  const [apiTestMap, setApiTestMap] = useState<
    Record<string, ConnectionTestDto>
  >({});

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    setLoading(true);
    setError("");
    setNotice("");
    setAiTestResult(null);
    setHfTestResult(null);

    void fetchSettings()
      .then((data) => {
        setSettings(data);
        setAiUrl(data.aiConnector.url);
        setAiTimeout(String(data.aiConnector.timeoutMs));
        setAiKey("");
        setHfToken("");
        setHfExportDir(data.huggingFace.exportDir ?? "");
      })
      .catch((err) => {
        setError(
          err instanceof Error ? err.message : "Failed to load settings.",
        );
      })
      .finally(() => setLoading(false));

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const handleSaveAi = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavingAi(true);
    setError("");
    setNotice("");

    try {
      const updated = await saveAiConnectorSettings({
        url: aiUrl,
        apiKey: aiKey.trim() || undefined,
        timeoutMs: Number(aiTimeout) || 45000,
      });
      setSettings((prev) => ({ ...updated, limits: prev?.limits }));
      setAiKey("");
      setNotice("AI Connector settings saved locally.");
      onSettingsChanged?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save AI settings.",
      );
    } finally {
      setSavingAi(false);
    }
  };

  const handleClearAiKey = async () => {
    setSavingAi(true);
    setError("");
    try {
      const updated = await saveAiConnectorSettings({
        url: aiUrl,
        clearApiKey: true,
      });
      setSettings((prev) => ({ ...updated, limits: prev?.limits }));
      setNotice("AI Connector key cleared.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear key.");
    } finally {
      setSavingAi(false);
    }
  };

  const handleTestAi = async () => {
    setTestingAi(true);
    setAiTestResult(null);
    const res = await testAiConnector();
    setAiTestResult(res);
    setTestingAi(false);
  };

  const handleSaveHf = async (clearToken = false) => {
    setSavingHf(true);
    setError("");
    setNotice("");
    try {
      const updated = await saveHuggingFaceSettings(
        clearToken
          ? { clearToken: true, exportDir: hfExportDir }
          : { token: hfToken.trim() || undefined, exportDir: hfExportDir },
      );
      setSettings((prev) => ({ ...updated, limits: prev?.limits }));
      setHfToken("");
      setHfExportDir(updated.huggingFace.exportDir ?? "");
      setNotice(
        clearToken
          ? "Hugging Face token cleared and export folder saved."
          : "Hugging Face settings saved locally.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save HF settings.");
    } finally {
      setSavingHf(false);
    }
  };

  const handleTestHf = async () => {
    setTestingHf(true);
    setHfTestResult(null);
    try {
      setHfTestResult(await testHuggingFaceConnection());
    } catch (err) {
      setHfTestResult({
        reachable: false,
        message: err instanceof Error ? err.message : "Test failed.",
      });
    } finally {
      setTestingHf(false);
    }
  };

  const handleAddExternalApi = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavingApi(true);
    setError("");
    setNotice("");

    try {
      const updated = await saveExternalApiConnection({
        name: apiName,
        baseUrl: apiBaseUrl,
        testPath: apiTestPath,
        authType: apiAuthType,
        authHeaderName: apiHeaderName,
        apiKey: apiKey.trim() || undefined,
      });
      setSettings((prev) => ({ ...updated, limits: prev?.limits }));
      setApiName("");
      setApiBaseUrl("");
      setApiTestPath("");
      setApiAuthType("none");
      setApiKey("");
      setNotice("API connection added.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to add API connection.",
      );
    } finally {
      setSavingApi(false);
    }
  };

  const handleDeleteApi = async (id: string) => {
    setError("");
    try {
      const updated = await deleteExternalApiConnection(id);
      setSettings((prev) => ({ ...updated, limits: prev?.limits }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete API.");
    }
  };

  const handleTestApi = async (id: string) => {
    setTestingApiId(id);
    try {
      const result = await testExternalApiConnection(id);
      setApiTestMap((prev) => ({ ...prev, [id]: result }));
    } catch (err) {
      setApiTestMap((prev) => ({
        ...prev,
        [id]: {
          reachable: false,
          message: err instanceof Error ? err.message : "Test failed.",
        },
      }));
    } finally {
      setTestingApiId(null);
    }
  };

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
    >
      <div
        className="modal-window"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h2 id="settings-modal-title">Settings &amp; Connections</h2>
            <p className="hint">
              Saved locally in <code>storage/settings.json</code> (never
              committed to Git).
            </p>
          </div>
          <button
            type="button"
            className="secondary compact-btn"
            onClick={onClose}
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        <div className="segmented-control" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "ai"}
            className={
              tab === "ai" ? "segment-button active" : "segment-button"
            }
            onClick={() => {
              setTab("ai");
              setError("");
              setNotice("");
            }}
          >
            AI Connector
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "apis"}
            className={
              tab === "apis" ? "segment-button active" : "segment-button"
            }
            onClick={() => {
              setTab("apis");
              setError("");
              setNotice("");
            }}
          >
            External APIs
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "core"}
            className={
              tab === "core" ? "segment-button active" : "segment-button"
            }
            onClick={() => {
              setTab("core");
              setError("");
              setNotice("");
            }}
          >
            Core &amp; Limits
          </button>
        </div>

        {error ? <p className="message error">{error}</p> : null}
        {notice ? <p className="message info">{notice}</p> : null}

        <div className="modal-body">
          {loading ? (
            <p className="hint">Loading settings...</p>
          ) : tab === "ai" ? (
            <form className="settings-section" onSubmit={handleSaveAi}>
              <p className="hint">
                Connect your external AI Connector endpoint. Model routing stays
                100% on your connector side — BavaAtlas never hardcodes models.
              </p>

              <label className="field">
                <span>AI Connector URL</span>
                <input
                  type="url"
                  value={aiUrl}
                  onChange={(event) => setAiUrl(event.target.value)}
                  placeholder="http://127.0.0.1:8080/v1/chat/completions"
                />
              </label>

              <div className="settings-row">
                <label className="field settings-grow">
                  <span>
                    API Key (optional)
                    {settings?.aiConnector.hasApiKey
                      ? ` — saved (${settings.aiConnector.maskedApiKey})`
                      : ""}
                  </span>
                  <input
                    type="password"
                    value={aiKey}
                    onChange={(event) => setAiKey(event.target.value)}
                    placeholder={
                      settings?.aiConnector.hasApiKey
                        ? "Leave blank to keep saved key"
                        : "Optional Bearer key"
                    }
                  />
                </label>

                <label className="field settings-short">
                  <span>Timeout (ms)</span>
                  <input
                    type="number"
                    min="1000"
                    max="300000"
                    value={aiTimeout}
                    onChange={(event) => setAiTimeout(event.target.value)}
                  />
                </label>
              </div>

              <div className="card-actions">
                <button type="submit" disabled={savingAi}>
                  {savingAi ? "Saving..." : "Save Connector"}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={testingAi || !aiUrl.trim()}
                  onClick={() => void handleTestAi()}
                >
                  {testingAi ? "Testing..." : "Test Connection"}
                </button>
                {settings?.aiConnector.hasApiKey ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={savingAi}
                    onClick={() => void handleClearAiKey()}
                  >
                    Clear Key
                  </button>
                ) : null}
              </div>

              {aiTestResult ? (
                <p
                  className={
                    aiTestResult.reachable ? "message info" : "message warning"
                  }
                >
                  <strong>
                    {aiTestResult.reachable ? "Connected:" : "Check failed:"}
                  </strong>{" "}
                  {aiTestResult.message}
                  {typeof aiTestResult.latencyMs === "number"
                    ? ` (${aiTestResult.latencyMs} ms)`
                    : ""}
                </p>
              ) : null}
            </form>
          ) : tab === "apis" ? (
            <div className="settings-section">
              <div className="settings-subcard">
                <div className="card-header">
                  <div>
                    <strong>Hugging Face Hub API</strong>
                    <p className="hint">
                      Public datasets work without a token. Add a free HF token
                      only for gated datasets or higher rate limits.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="secondary compact-btn"
                    disabled={testingHf}
                    onClick={() => void handleTestHf()}
                  >
                    {testingHf ? "Testing..." : "Test HF API"}
                  </button>
                </div>

                <label className="field">
                  <span>Datasets Export Folder (each dataset saved into its own named subfolder)</span>
                  <input
                    type="text"
                    value={hfExportDir}
                    onChange={(event) => setHfExportDir(event.target.value)}
                    placeholder="e.g. D:\Datasets\BavaVita"
                  />
                </label>

                <div className="settings-row">
                  <input
                    type="password"
                    className="settings-grow"
                    value={hfToken}
                    onChange={(event) => setHfToken(event.target.value)}
                    placeholder={
                      settings?.huggingFace.hasToken
                        ? `Saved (${settings.huggingFace.maskedToken}) — enter new to replace`
                        : "hf_... (optional)"
                    }
                  />
                  <button
                    type="button"
                    className="compact-btn"
                    disabled={savingHf}
                    onClick={() => void handleSaveHf(false)}
                  >
                    Save HF Settings
                  </button>
                  {settings?.huggingFace.hasToken ? (
                    <button
                      type="button"
                      className="secondary compact-btn"
                      disabled={savingHf}
                      onClick={() => void handleSaveHf(true)}
                    >
                      Clear Token
                    </button>
                  ) : null}
                </div>

                {hfTestResult ? (
                  <p
                    className={
                      hfTestResult.reachable
                        ? "message info"
                        : "message warning"
                    }
                  >
                    {hfTestResult.message}
                    {typeof hfTestResult.latencyMs === "number"
                      ? ` (${hfTestResult.latencyMs} ms)`
                      : ""}
                  </p>
                ) : null}
              </div>

              <div className="settings-subcard">
                <strong>Custom External APIs</strong>
                {settings && settings.externalApis.length > 0 ? (
                  <div className="api-conn-list">
                    {settings.externalApis.map((conn) => {
                      const testRes = apiTestMap[conn.id];
                      return (
                        <div className="api-conn-row" key={conn.id}>
                          <div className="api-conn-info">
                            <strong>{conn.name}</strong>
                            <span className="hint">{conn.baseUrl}</span>
                            <div className="meta-pill-strip">
                              <span className="meta-pill">
                                Auth: {conn.authType}
                              </span>
                              {conn.hasApiKey ? (
                                <span className="meta-pill mono">
                                  Key: {conn.maskedApiKey}
                                </span>
                              ) : null}
                              {testRes ? (
                                <span
                                  className={
                                    testRes.reachable
                                      ? "status-chip success"
                                      : "status-chip error"
                                  }
                                >
                                  {testRes.message}
                                </span>
                              ) : null}
                            </div>
                          </div>
                          <div className="card-actions">
                            <button
                              type="button"
                              className="secondary compact-btn"
                              disabled={testingApiId === conn.id}
                              onClick={() => void handleTestApi(conn.id)}
                            >
                              {testingApiId === conn.id ? "..." : "Test"}
                            </button>
                            <button
                              type="button"
                              className="secondary compact-btn"
                              onClick={() => void handleDeleteApi(conn.id)}
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="hint">
                    No custom external APIs added yet. Add any REST API below.
                  </p>
                )}

                <form
                  className="settings-add-api"
                  onSubmit={handleAddExternalApi}
                >
                  <div className="settings-row">
                    <label className="field settings-grow">
                      <span>Name</span>
                      <input
                        type="text"
                        value={apiName}
                        onChange={(event) => setApiName(event.target.value)}
                        placeholder="e.g. Europe PMC, OpenAlex, Custom API"
                        required
                      />
                    </label>
                    <label className="field settings-grow">
                      <span>Base URL</span>
                      <input
                        type="url"
                        value={apiBaseUrl}
                        onChange={(event) => setApiBaseUrl(event.target.value)}
                        placeholder="https://api.example.com"
                        required
                      />
                    </label>
                  </div>

                  <div className="settings-row">
                    <label className="field settings-short">
                      <span>Auth type</span>
                      <select
                        value={apiAuthType}
                        onChange={(event) =>
                          setApiAuthType(
                            event.target.value as ExternalApiAuthType,
                          )
                        }
                      >
                        <option value="none">None (Public)</option>
                        <option value="bearer">Bearer Token</option>
                        <option value="header">Custom Header</option>
                      </select>
                    </label>

                    {apiAuthType === "header" ? (
                      <label className="field settings-short">
                        <span>Header name</span>
                        <input
                          type="text"
                          value={apiHeaderName}
                          onChange={(event) =>
                            setApiHeaderName(event.target.value)
                          }
                          placeholder="X-API-Key"
                        />
                      </label>
                    ) : null}

                    {apiAuthType !== "none" ? (
                      <label className="field settings-grow">
                        <span>API Key / Token</span>
                        <input
                          type="password"
                          value={apiKey}
                          onChange={(event) => setApiKey(event.target.value)}
                          placeholder="Secret key"
                        />
                      </label>
                    ) : null}

                    <label className="field settings-short">
                      <span>Test path (opt.)</span>
                      <input
                        type="text"
                        value={apiTestPath}
                        onChange={(event) => setApiTestPath(event.target.value)}
                        placeholder="/health"
                      />
                    </label>
                  </div>

                  <button
                    type="submit"
                    className="compact-btn"
                    disabled={savingApi}
                  >
                    {savingApi ? "Adding..." : "+ Add API Connection"}
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <div className="settings-section">
              <dl className="preview-details">
                <div>
                  <dt>Backend API Base URL</dt>
                  <dd>{getApiBaseUrl()}</dd>
                </div>
                <div>
                  <dt>SSRF Protection</dt>
                  <dd>Active (private IPv4/IPv6 + redirect + Playwright guard)</dd>
                </div>
                <div>
                  <dt>Max Browser Pages</dt>
                  <dd>{settings?.limits?.maxBrowserPages ?? "—"}</dd>
                </div>
                <div>
                  <dt>Max Dataset Download</dt>
                  <dd>{formatMb(settings?.limits?.maxDatasetDownloadBytes)}</dd>
                </div>
                <div>
                  <dt>Local API Auth</dt>
                  <dd>
                    {settings?.limits?.authEnabled
                      ? "Bearer token enabled"
                      : "Open local dev mode"}
                  </dd>
                </div>
                <div>
                  <dt>Local Storage Root</dt>
                  <dd className="result-url">
                    {settings?.limits?.storageDir ?? "—"}
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
