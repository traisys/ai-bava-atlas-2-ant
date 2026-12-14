import { useCallback, useEffect, useState } from "react";

import {
  getAuthHeaders,
  testAiConnector,
  type AiConnectorTestResult,
  type BackendHealthStatus,
} from "../../api/config";

interface TasksLogsPanelProps {
  health: BackendHealthStatus;
  checkingHealth: boolean;
  onRefreshHealth: () => Promise<void>;
}

interface PendingApprovalItem {
  taskId: string;
  module: string;
  type: string;
  summary: string;
  reason: string;
  estimatedItems: number;
  estimatedBytes: number;
  createdAt: string;
}

interface GuardrailsInfo {
  limits: {
    maxBulkItemsAuto: number;
    maxBulkBytesAuto: number;
    maxBulkItemsHardLimit: number;
    maxBulkBytesHardLimit: number;
  };
  pendingCount: number;
  mcp: {
    httpEndpoint: string;
    protocolVersion: string;
    tools: string[];
  };
}

interface CoreTaskItem {
  id: string;
  module: string;
  type: string;
  query: string;
  status: string;
  error: string | null;
  createdAt: string;
}

export default function TasksLogsPanel({
  health,
  checkingHealth,
  onRefreshHealth,
}: TasksLogsPanelProps): JSX.Element {
  const [testingAi, setTestingAi] = useState(false);
  const [aiResult, setAiResult] = useState<AiConnectorTestResult | null>(null);
  const [approvals, setApprovals] = useState<PendingApprovalItem[]>([]);
  const [guardrails, setGuardrails] = useState<GuardrailsInfo | null>(null);
  const [tasks, setTasks] = useState<CoreTaskItem[]>([]);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [copiedMcp, setCopiedMcp] = useState(false);

  const loadCoreDetails = useCallback(async () => {
    if (!health.online) {
      return;
    }

    const headers = getAuthHeaders();
    try {
      const [guardRes, appRes, tasksRes] = await Promise.all([
        fetch(`${health.apiBaseUrl}/api/core/guardrails`, { headers }),
        fetch(`${health.apiBaseUrl}/api/core/approvals`, { headers }),
        fetch(`${health.apiBaseUrl}/api/core/tasks`, { headers }),
      ]);

      if (guardRes.ok) {
        setGuardrails((await guardRes.json()) as GuardrailsInfo);
      }
      if (appRes.ok) {
        const data = (await appRes.json()) as { items?: PendingApprovalItem[] };
        setApprovals(data.items ?? []);
      }
      if (tasksRes.ok) {
        const data = (await tasksRes.json()) as { items?: CoreTaskItem[] };
        setTasks((data.items ?? []).slice(0, 15));
      }
    } catch {
      // Ignore transient network errors when refreshing diagnostics.
    }
  }, [health.apiBaseUrl, health.online]);

  useEffect(() => {
    void loadCoreDetails();
  }, [loadCoreDetails]);

  const handleTestAi = async () => {
    setTestingAi(true);
    const result = await testAiConnector();
    setAiResult(result);
    setTestingAi(false);
  };

  const handleApprovalAction = async (
    taskId: string,
    action: "approve" | "reject",
  ) => {
    setBusyTaskId(taskId);
    try {
      await fetch(
        `${health.apiBaseUrl}/api/core/approvals/${encodeURIComponent(taskId)}/${action}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getAuthHeaders(),
          },
          body: JSON.stringify({}),
        },
      );
      await loadCoreDetails();
      await onRefreshHealth();
    } finally {
      setBusyTaskId(null);
    }
  };

  const mcpUrl = `${health.apiBaseUrl}${guardrails?.mcp.httpEndpoint ?? "/mcp"}`;

  const handleCopyMcpUrl = async () => {
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setCopiedMcp(true);
      window.setTimeout(() => setCopiedMcp(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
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
              onClick={() => {
                void onRefreshHealth();
                void loadCoreDetails();
              }}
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
            <h2>MCP Server &amp; Agent Access</h2>
            <p className="hint">
              Streamable HTTP/SSE endpoint: <code>{mcpUrl}</code> · Protocol{" "}
              <code>{guardrails?.mcp.protocolVersion ?? "2025-03-26"}</code> ·
              Progressive Disclosure enabled
            </p>
          </div>
          <div className="card-actions">
            <span
              className={
                health.online ? "status-chip success" : "status-chip error"
              }
            >
              {health.online ? "MCP Ready" : "Offline"}
            </span>
            <button
              type="button"
              className="secondary"
              onClick={() => void handleCopyMcpUrl()}
            >
              {copiedMcp ? "Copied!" : "Copy /mcp URL"}
            </button>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "8px",
            marginTop: "10px",
          }}
        >
          {(
            guardrails?.mcp.tools ?? [
              "search_local",
              "search_scientific",
              "fetch_and_extract",
              "verify_source",
              "get_document_outline",
              "get_document_section",
              "export_dataset",
            ]
          ).map((tool) => (
            <span key={tool} className="status-chip info">
              {tool}
            </span>
          ))}
        </div>
      </section>

      <section className="glass-card">
        <div className="card-header">
          <div>
            <h2>Guardrails &amp; Pending Approvals (HITL)</h2>
            <p className="hint">
              {guardrails
                ? `Auto threshold: up to ${guardrails.limits.maxBulkItemsAuto} items / ${Math.round(guardrails.limits.maxBulkBytesAuto / (1024 * 1024))} MB · Hard cap: ${guardrails.limits.maxBulkItemsHardLimit} items`
                : "Heavy bulk downloads pause for human confirmation before running."}
            </p>
          </div>
          <span
            className={
              approvals.length > 0 ? "status-chip warning" : "status-chip success"
            }
          >
            {approvals.length > 0
              ? `${approvals.length} awaiting approval`
              : "No pending approvals"}
          </span>
        </div>

        {approvals.length > 0 ? (
          <div style={{ display: "grid", gap: "10px", marginTop: "12px" }}>
            {approvals.map((item) => (
              <div
                key={item.taskId}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "12px",
                  padding: "12px 14px",
                  borderRadius: "10px",
                  border: "1px solid var(--color-panel-border)",
                  background: "rgba(255, 255, 255, 0.78)",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>
                    [{item.module}] {item.summary}
                  </div>
                  <div className="hint" style={{ marginTop: "3px" }}>
                    {item.reason} · Task ID: <code>{item.taskId}</code>
                  </div>
                </div>
                <div style={{ display: "flex", gap: "8px", flexShrink: 0 }}>
                  <button
                    type="button"
                    disabled={busyTaskId === item.taskId}
                    onClick={() =>
                      void handleApprovalAction(item.taskId, "approve")
                    }
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busyTaskId === item.taskId}
                    onClick={() =>
                      void handleApprovalAction(item.taskId, "reject")
                    }
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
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

      {tasks.length > 0 ? (
        <section className="glass-card">
          <div className="card-header">
            <div>
              <h2>Recent Tasks</h2>
              <p className="hint">Latest {tasks.length} logged core operations</p>
            </div>
          </div>
          <div style={{ display: "grid", gap: "6px", marginTop: "10px" }}>
            {tasks.map((task) => (
              <div
                key={task.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "12px",
                  padding: "8px 10px",
                  borderRadius: "8px",
                  border: "1px solid var(--color-divider)",
                  fontSize: "13px",
                }}
              >
                <div style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <strong>{task.module}</strong> · {task.type} — {task.query}
                </div>
                <span
                  className={
                    task.status === "completed"
                      ? "status-chip success"
                      : task.status === "failed" || task.status === "cancelled"
                        ? "status-chip error"
                        : "status-chip info"
                  }
                >
                  {task.status}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
