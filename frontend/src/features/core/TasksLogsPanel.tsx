import { useState } from "react";

import {
  testAiConnector,
  type AiConnectorTestResult,
  type BackendHealthStatus,
} from "../../api/config";

interface TasksLogsPanelProps {
  health: BackendHealthStatus;
  checkingHealth: boolean;
  onRefreshHealth: () => Promise<void>;
}

export default function TasksLogsPanel({
  health,
  checkingHealth,
  onRefreshHealth,
}: TasksLogsPanelProps): JSX.Element {
  const [testingAi, setTestingAi] = useState(false);
  const [aiResult, setAiResult] = useState<AiConnectorTestResult | null>(null);

  const handleTestAi = async () => {
    setTestingAi(true);
    const result = await testAiConnector();
    setAiResult(result);
    setTestingAi(false);
  };

  return (
    <div className="module-stack">
      <section className="glass-card">
        <div className="card-header">
          <div>
            <h2>BavaAtlas Core Status</h2>
            <p className="hint">
              Endpoint: {health.apiBaseUrl} · SSRF guard active · Immutable raw
              storage enabled
            </p>
          </div>
          <div className="card-actions">
            <span
              className={
                health.online ? "status-chip success" : "status-chip error"
              }
            >
              {health.online ? "Online" : "Offline"}
            </span>
            <button
              type="button"
              className="secondary"
              onClick={() => void onRefreshHealth()}
              disabled={checkingHealth}
            >
              {checkingHealth ? "Checking..." : "Refresh status"}
            </button>
          </div>
        </div>

        <div className="kpi-grid">
          <div className="kpi-card">
            <span className="kpi-label">Documents (SQLite)</span>
            <strong className="kpi-value">
              {health.storage?.documentsCount ?? 0}
            </strong>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Tasks Logged</span>
            <strong className="kpi-value">
              {health.storage?.tasksCount ?? 0}
            </strong>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Browser Pool</span>
            <strong className="kpi-value">
              {health.browserPool
                ? `${health.browserPool.active} / ${health.browserPool.limit}`
                : "—"}
            </strong>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">AI Connector</span>
            <strong className="kpi-value">
              {health.aiConnectorConfigured ? "Configured" : "Not set"}
            </strong>
          </div>
        </div>
      </section>

      <section className="glass-card">
        <div className="card-header">
          <div>
            <h2>External AI Connector</h2>
            <p className="hint">
              Model routing is managed entirely on your connector side. Set{" "}
              <code>AI_CONNECTOR_URL</code> in <code>.env</code> to activate
              pre-download link triage and raw content processing.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleTestAi()}
            disabled={testingAi || !health.online}
          >
            {testingAi ? "Testing connection..." : "Test AI Connector"}
          </button>
        </div>

        {aiResult ? (
          <p
            className={
              aiResult.reachable ? "message info" : "message warning"
            }
          >
            <strong>
              {aiResult.reachable ? "AI Connector OK:" : "AI Connector Check:"}
            </strong>{" "}
            {aiResult.message}
            {typeof aiResult.latencyMs === "number"
              ? ` (${aiResult.latencyMs} ms)`
              : ""}
          </p>
        ) : null}
      </section>
    </div>
  );
}
