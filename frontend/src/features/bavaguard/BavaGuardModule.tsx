import { useCallback, useEffect, useMemo, useState } from "react";

import {
  buildResearchBundle,
  deleteResearchBundle,
  fetchResearchBundleById,
  listResearchBundles,
  synthesizeResearchBundle,
  type ResearchBundleDto,
  type ResearchBundleSummaryDto,
} from "../../api/bundlesApi";
import { getAuthHeaders } from "../../api/config";
import CopyButton from "../../components/CopyButton";
import { downloadTextFile } from "../../utils/downloadTextFile";
import {
  fetchBavaGuardItems,
  fetchBavaGuardSources,
  getBavaGuardExportUrl,
  refreshBavaGuardDigest,
  type BavaGuardCategory,
  type BavaGuardItemDto,
  type BavaGuardRunDto,
  type BavaGuardSeverity,
  type BavaGuardSourceDto,
} from "./bavaguardApi";

interface BavaGuardModuleProps {
  onOpenInFreeSearch?: (url: string) => void;
}

const STORAGE_SOURCES_KEY = "bavaAtlas.bavaguard.selectedSources";
const STORAGE_AUTO_DAILY_KEY = "bavaAtlas.bavaguard.autoDaily";

const CATEGORY_TABS: Array<{ id: "all" | BavaGuardCategory; label: string }> = [
  { id: "all", label: "All Intel" },
  { id: "threats", label: "Threats & CVE" },
  { id: "agents_tools", label: "AI Agents & Tools" },
  { id: "models", label: "Compact Models" },
  { id: "research_news", label: "Research & News" },
];

const WINDOW_OPTIONS = [
  { value: 1, label: "Last 24 hours" },
  { value: 7, label: "Last 7 days" },
  { value: 30, label: "Last 30 days" },
];

const TOPIC_PRESETS = [
  {
    label: "Новые AI-модели",
    prompt:
      "Выдели все новые компактные и специализированные AI-модели (GGUF, ONNX, CPU, безопасность, анализ логов), укажи их назначение, лицензию и ссылки.",
  },
  {
    label: "Угрозы и CVE",
    prompt:
      "Сделай выжимку главных критических уязвимостей (CVE), атак и инцидентов безопасности (Windows, сеть, AI) с рекомендациями для BavaGuard.",
  },
  {
    label: "AI-агенты и инструменты",
    prompt:
      "Найди все упоминания новых AI-агентов, MCP-серверов, защитных библиотек (YARA, ETW, IDS, honeypot) и правил обнаружения с практическими выводами.",
  },
  {
    label: "Общий IT & AI обзор",
    prompt:
      "Сделай структурированный обзор главных новостей IT, кибербезопасности и нейронных сетей с разбивкой по темам и ссылками на первоисточники.",
  },
] as const;

function formatDateShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatChars(chars: number): string {
  if (chars >= 1000) return `${(chars / 1000).toFixed(1)}k chars`;
  return `${chars} chars`;
}

function severityBadgeClass(severity: BavaGuardSeverity): string {
  switch (severity) {
    case "critical":
      return "bg-sev-critical";
    case "high":
      return "bg-sev-high";
    case "medium":
      return "bg-sev-medium";
    case "low":
      return "bg-sev-low";
    default:
      return "bg-sev-info";
  }
}

export default function BavaGuardModule({
  onOpenInFreeSearch,
}: BavaGuardModuleProps): JSX.Element {
  const [sources, setSources] = useState<BavaGuardSourceDto[]>([]);
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [showSourcesPanel, setShowSourcesPanel] = useState(false);

  const [windowDays, setWindowDays] = useState<number>(7);
  const [activeCategory, setActiveCategory] = useState<"all" | BavaGuardCategory>("all");
  const [severityFilter, setSeverityFilter] = useState<"all" | BavaGuardSeverity>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [items, setItems] = useState<BavaGuardItemDto[]>([]);
  const [runs, setRuns] = useState<BavaGuardRunDto[]>([]);
  const [totalStoredCount, setTotalStoredCount] = useState(0);

  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Raw Bundle & Thematic Synthesis state
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [fetchFullPages, setFetchFullPages] = useState<boolean>(true);
  const [savedBundles, setSavedBundles] = useState<ResearchBundleSummaryDto[]>([]);
  const [activeBundle, setActiveBundle] = useState<ResearchBundleDto | null>(null);
  const [bundleViewTab, setBundleViewTab] = useState<"raw" | "synthesis">("raw");
  const [synthesisTopic, setSynthesisTopic] = useState<string>(TOPIC_PRESETS[0].prompt);
  const [buildingBundle, setBuildingBundle] = useState(false);
  const [synthesizing, setSynthesizing] = useState(false);
  const [bundleError, setBundleError] = useState("");

  const [autoDaily, setAutoDaily] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_AUTO_DAILY_KEY) === "1";
    } catch {
      return false;
    }
  });

  const loadBundlesList = useCallback(async () => {
    try {
      const list = await listResearchBundles("bavaguard", 15);
      setSavedBundles(list);
    } catch {
      // non-fatal
    }
  }, []);

  const loadStored = useCallback(async (targetWindowDays: number) => {
    setLoading(true);
    setError("");
    try {
      const data = await fetchBavaGuardItems({
        windowDays: targetWindowDays,
        limit: 300,
      });
      setItems(data.items);
      setRuns(data.runs);
      setTotalStoredCount(data.totalStoredCount);
      return data;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load BavaGuard data.",
      );
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const handleRefresh = useCallback(
    async (overrideSources?: string[], overrideWindow?: number) => {
      const activeSources =
        overrideSources && overrideSources.length > 0
          ? overrideSources
          : selectedSourceIds;
      const targetWindow = overrideWindow ?? windowDays;

      if (activeSources.length === 0) {
        setError("Select at least one intelligence source to refresh.");
        return;
      }

      setRefreshing(true);
      setError("");
      setNotice("");

      try {
        const result = await refreshBavaGuardDigest({
          windowDays: targetWindow,
          sourceIds: activeSources,
        });
        setItems(result.items);
        setTotalStoredCount(result.totalStoredCount);
        setRuns((prev) => [result.run, ...prev.slice(0, 9)]);

        const okSources = result.run.sourceResults.filter((r) => r.ok).length;
        const totalSources = result.run.sourceResults.length;
        setNotice(
          `Digest updated: ${result.run.totalFetched} items fetched (${result.run.newItems} new) from ${okSources}/${totalSources} sources.`,
        );
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to refresh digest.",
        );
      } finally {
        setRefreshing(false);
      }
    },
    [selectedSourceIds, windowDays],
  );

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      try {
        const [catalog] = await Promise.all([
          fetchBavaGuardSources(),
          loadBundlesList(),
        ]);
        if (cancelled) return;
        setSources(catalog);

        let initialSelected = catalog
          .filter((s) => s.defaultEnabled)
          .map((s) => s.id);
        try {
          const saved = localStorage.getItem(STORAGE_SOURCES_KEY);
          if (saved) {
            const parsed = JSON.parse(saved) as string[];
            const validIds = new Set(catalog.map((s) => s.id));
            const filtered = parsed.filter((id) => validIds.has(id));
            if (filtered.length > 0) {
              initialSelected = filtered;
            }
          }
        } catch {
          // ignore localStorage errors
        }

        setSelectedSourceIds(initialSelected);
        const stored = await loadStored(windowDays);
        if (cancelled || !stored) return;

        if (autoDaily) {
          const lastRunTime = stored.runs[0]?.createdAt
            ? new Date(stored.runs[0].createdAt).getTime()
            : 0;
          const ageMs = Date.now() - lastRunTime;
          if (!lastRunTime || ageMs > 24 * 60 * 60 * 1000) {
            void handleRefresh(initialSelected, windowDays);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Failed to initialize BavaGuard module.",
          );
        }
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleSource = (id: string) => {
    setSelectedSourceIds((prev) => {
      const next = prev.includes(id)
        ? prev.filter((item) => item !== id)
        : [...prev, id];
      try {
        localStorage.setItem(STORAGE_SOURCES_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const toggleAutoDaily = (checked: boolean) => {
    setAutoDaily(checked);
    try {
      localStorage.setItem(STORAGE_AUTO_DAILY_KEY, checked ? "1" : "0");
    } catch {
      // ignore
    }
  };

  const handleWindowChange = (nextDays: number) => {
    setWindowDays(nextDays);
    void loadStored(nextDays);
  };

  const handleExport = async (format: "md" | "json") => {
    setExporting(true);
    setError("");
    try {
      const url = getBavaGuardExportUrl({
        format,
        category: activeCategory === "all" ? undefined : activeCategory,
        sourceIds: selectedSourceIds,
        windowDays,
        query: searchQuery,
      });
      const response = await fetch(url, { headers: { ...getAuthHeaders() } });
      if (!response.ok) {
        throw new Error(`Export failed with HTTP ${response.status}`);
      }
      const content = await response.text();
      const dateStamp = new Date().toISOString().slice(0, 10);
      downloadTextFile(
        content,
        `bavaguard-digest-${dateStamp}.${format}`,
      );
      setNotice(`Exported BavaGuard digest (${format.toUpperCase()}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setExporting(false);
    }
  };

  const selectedSourceSet = useMemo(
    () => new Set(selectedSourceIds),
    [selectedSourceIds],
  );

  const selectedItemSet = useMemo(
    () => new Set(selectedItemIds),
    [selectedItemIds],
  );

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedSourceSet.size > 0 && !selectedSourceSet.has(item.sourceId)) {
        return false;
      }
      if (activeCategory !== "all" && item.category !== activeCategory) {
        return false;
      }
      if (severityFilter !== "all" && item.severity !== severityFilter) {
        return false;
      }
      if (q) {
        const hay = `${item.title} ${item.summary} ${item.sourceName} ${item.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, selectedSourceSet, activeCategory, severityFilter, searchQuery]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {
      all: 0,
      threats: 0,
      agents_tools: 0,
      models: 0,
      research_news: 0,
    };
    for (const item of items) {
      if (selectedSourceSet.size > 0 && !selectedSourceSet.has(item.sourceId)) {
        continue;
      }
      counts.all += 1;
      counts[item.category] = (counts[item.category] ?? 0) + 1;
    }
    return counts;
  }, [items, selectedSourceSet]);

  const toggleItemSelection = (id: string) => {
    setSelectedItemIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= 25) return prev;
      return [...prev, id];
    });
  };

  const handleSelectVisibleTop = (count: number) => {
    const ids = visibleItems.slice(0, count).map((item) => item.id);
    setSelectedItemIds(ids);
  };

  const handleBuildBundle = async () => {
    const chosen = items.filter((item) => selectedItemSet.has(item.id));
    if (chosen.length === 0) {
      setBundleError("Select at least one feed item first (up to 25).");
      return;
    }

    setBuildingBundle(true);
    setBundleError("");
    setNotice("");

    try {
      const bundle = await buildResearchBundle({
        module: "bavaguard",
        topic: synthesisTopic.trim(),
        fetchFullPages,
        items: chosen.map((item) => ({
          title: item.title,
          url: item.url,
          sourceName: item.sourceName,
          publishedAt: item.publishedAt,
          summary: item.summary,
        })),
      });
      setActiveBundle(bundle);
      setBundleViewTab("raw");
      await loadBundlesList();
      const okCount = bundle.items.filter((i) => i.ok).length;
      setNotice(
        `Raw bundle built: ${bundle.items.length} items (${okCount} full extractions), ${formatChars(bundle.rawChars)}. Ready for AI synthesis or export.`,
      );
    } catch (err) {
      setBundleError(
        err instanceof Error ? err.message : "Failed to build raw bundle.",
      );
    } finally {
      setBuildingBundle(false);
    }
  };

  const handleLoadSavedBundle = async (bundleId: string) => {
    if (!bundleId) {
      setActiveBundle(null);
      return;
    }
    setBundleError("");
    try {
      const bundle = await fetchResearchBundleById(bundleId);
      setActiveBundle(bundle);
      if (bundle.synthesisTopic) {
        setSynthesisTopic(bundle.synthesisTopic);
      }
      setBundleViewTab(bundle.synthesisMarkdown ? "synthesis" : "raw");
    } catch (err) {
      setBundleError(
        err instanceof Error ? err.message : "Failed to load saved bundle.",
      );
    }
  };

  const handleSynthesizeBundle = async () => {
    if (!activeBundle) return;
    if (!synthesisTopic.trim()) {
      setBundleError("Enter or select a target topic for AI synthesis.");
      return;
    }

    setSynthesizing(true);
    setBundleError("");
    setNotice("");

    try {
      const updated = await synthesizeResearchBundle(
        activeBundle.id,
        synthesisTopic.trim(),
      );
      setActiveBundle(updated);
      setBundleViewTab("synthesis");
      await loadBundlesList();
      setNotice(
        `AI synthesis completed (${updated.synthesisChunks} chunk${updated.synthesisChunks === 1 ? "" : "s"} processed).`,
      );
    } catch (err) {
      setBundleError(
        err instanceof Error ? err.message : "AI synthesis failed.",
      );
    } finally {
      setSynthesizing(false);
    }
  };

  const handleDeleteActiveBundle = async () => {
    if (!activeBundle) return;
    try {
      await deleteResearchBundle(activeBundle.id);
      setActiveBundle(null);
      await loadBundlesList();
    } catch (err) {
      setBundleError(
        err instanceof Error ? err.message : "Failed to delete bundle.",
      );
    }
  };

  const latestRun = runs[0] ?? null;

  return (
    <div className="module-stack">
      <section className="card">
        <div className="card-header-row">
          <div>
            <h2>Daily Security &amp; AI Intelligence Feed</h2>
            <p className="muted-copy">
              Automated API &amp; RSS acquisition across CISA KEV, NIST NVD, GitHub Advisories, MITRE ATLAS, SigmaHQ, Hugging Face Models, arXiv, and Microsoft Security — stored locally with deduplication.
            </p>
          </div>
          <div className="action-row">
            <select
              aria-label="Time window"
              value={windowDays}
              onChange={(e) => handleWindowChange(Number(e.target.value))}
              disabled={refreshing}
            >
              {WINDOW_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="primary"
              onClick={() => void handleRefresh()}
              disabled={refreshing || selectedSourceIds.length === 0}
            >
              {refreshing ? "Refreshing feeds..." : "↻ Refresh Digest"}
            </button>
          </div>
        </div>

        <div className="bg-toolbar-row">
          <div className="bg-toolbar-left">
            <button
              type="button"
              className="secondary"
              onClick={() => setShowSourcesPanel((v) => !v)}
            >
              {showSourcesPanel ? "Hide Sources" : "Configure Sources"} ({selectedSourceIds.length}/{sources.length})
            </button>

            <label className="bg-checkbox-inline">
              <input
                type="checkbox"
                checked={autoDaily}
                onChange={(e) => toggleAutoDaily(e.target.checked)}
              />
              <span>Auto-refresh daily on launch</span>
            </label>
          </div>

          <div className="bg-toolbar-right">
            <button
              type="button"
              className="secondary"
              onClick={() => void handleExport("md")}
              disabled={exporting || visibleItems.length === 0}
            >
              Export Markdown
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => void handleExport("json")}
              disabled={exporting || visibleItems.length === 0}
            >
              Export JSON
            </button>
          </div>
        </div>

        {showSourcesPanel ? (
          <div className="bg-sources-panel">
            <div className="bg-sources-header">
              <strong>Active Intelligence Sources ({selectedSourceIds.length})</strong>
              <div className="action-row">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    const allIds = sources.map((s) => s.id);
                    setSelectedSourceIds(allIds);
                    try {
                      localStorage.setItem(STORAGE_SOURCES_KEY, JSON.stringify(allIds));
                    } catch {
                      // ignore
                    }
                  }}
                >
                  Select All
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setSelectedSourceIds([])}
                >
                  Clear
                </button>
              </div>
            </div>
            <div className="bg-sources-grid">
              {sources.map((src) => {
                const checked = selectedSourceSet.has(src.id);
                return (
                  <label
                    key={src.id}
                    className={`bg-source-tile${checked ? " active" : ""}`}
                    title={src.description}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSource(src.id)}
                    />
                    <div className="bg-source-tile-body">
                      <div className="bg-source-tile-title">
                        <span>{src.name}</span>
                        <span className="status-chip info">{src.kind.toUpperCase()}</span>
                      </div>
                      <span className="bg-source-tile-desc">{src.description}</span>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        ) : null}

        {latestRun ? (
          <div className="bg-run-summary">
            <div className="bg-run-meta">
              <span>
                <strong>Last refresh:</strong> {formatDateShort(latestRun.createdAt)}
              </span>
              <span>
                <strong>Stored total:</strong> {totalStoredCount} items
              </span>
              <span
                className={`status-chip ${
                  latestRun.status === "completed"
                    ? "success"
                    : latestRun.status === "partial"
                      ? "warning"
                      : "error"
                }`}
              >
                {latestRun.status.toUpperCase()}
              </span>
            </div>
            <div className="bg-source-status-pills">
              {latestRun.sourceResults.map((sr) => (
                <span
                  key={sr.sourceId}
                  className={`bg-source-pill ${sr.ok ? "ok" : "err"}`}
                  title={
                    sr.ok
                      ? `${sr.sourceName}: ${sr.fetchedCount} fetched (${sr.newCount} new) in ${sr.durationMs}ms`
                      : `${sr.sourceName} failed: ${sr.error ?? "Unknown error"}`
                  }
                >
                  {sr.sourceName}: {sr.ok ? sr.fetchedCount : "ERR"}
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {error ? <div className="error-banner">{error}</div> : null}
        {notice ? <div className="success-banner">{notice}</div> : null}
      </section>

      {/* ===== Raw Bundle & Thematic Synthesis Workspace ===== */}
      <section className="card">
        <div className="card-header-row">
          <div>
            <h2>Raw Bundle &amp; Thematic AI Synthesis</h2>
            <p className="muted-copy">
              Step 1: Select links below and crawl them into one clean Raw Bundle. Step 2: Run your external AI Connector on any topic (auto Map-Reduce for large bundles).
            </p>
          </div>
          {savedBundles.length > 0 ? (
            <div className="action-row">
              <select
                aria-label="Load saved bundle"
                value={activeBundle?.id ?? ""}
                onChange={(e) => void handleLoadSavedBundle(e.target.value)}
              >
                <option value="">Saved Bundles ({savedBundles.length})</option>
                {savedBundles.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title} · {formatChars(b.rawChars)}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        <div className="bg-bundle-controls">
          <div className="action-row">
            <button
              type="button"
              className="secondary"
              onClick={() => handleSelectVisibleTop(10)}
              disabled={visibleItems.length === 0}
            >
              Select Top 10 Visible
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => handleSelectVisibleTop(20)}
              disabled={visibleItems.length === 0}
            >
              Select Top 20
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setSelectedItemIds([])}
              disabled={selectedItemIds.length === 0}
            >
              Clear ({selectedItemIds.length})
            </button>
            <label className="bg-checkbox-inline">
              <input
                type="checkbox"
                checked={fetchFullPages}
                onChange={(e) => setFetchFullPages(e.target.checked)}
              />
              <span>Fetch full pages (HTTP / Playwright)</span>
            </label>
          </div>

          <button
            type="button"
            className="primary"
            onClick={() => void handleBuildBundle()}
            disabled={buildingBundle || selectedItemIds.length === 0}
          >
            {buildingBundle
              ? `Crawling ${selectedItemIds.length} links...`
              : `1. Build Raw Bundle (${selectedItemIds.length})`}
          </button>
        </div>

        {bundleError ? <div className="error-banner">{bundleError}</div> : null}

        {activeBundle ? (
          <div className="bg-bundle-workspace">
            <div className="bg-bundle-meta-row">
              <div>
                <strong>{activeBundle.title}</strong>
                <span className="muted-copy" style={{ marginLeft: 10 }}>
                  {activeBundle.items.length} sources · {formatChars(activeBundle.rawChars)}
                </span>
              </div>
              <div className="action-row">
                <button
                  type="button"
                  className={`bg-cat-tab${bundleViewTab === "raw" ? " active" : ""}`}
                  onClick={() => setBundleViewTab("raw")}
                >
                  Raw Block
                </button>
                <button
                  type="button"
                  className={`bg-cat-tab${bundleViewTab === "synthesis" ? " active" : ""}`}
                  onClick={() => setBundleViewTab("synthesis")}
                >
                  AI Thematic Report {activeBundle.synthesisMarkdown ? "✓" : ""}
                </button>
                <button
                  type="button"
                  className="secondary bg-mini-btn"
                  onClick={() => void handleDeleteActiveBundle()}
                >
                  Delete
                </button>
              </div>
            </div>

            <div className="bg-source-status-pills">
              {activeBundle.items.map((bi, idx) => (
                <span
                  key={`${bi.url}-${idx}`}
                  className={`bg-source-pill ${bi.ok ? "ok" : "err"}`}
                  title={bi.error ? `${bi.title} — fallback: ${bi.error}` : `${bi.title} (${bi.fetcher}, ${bi.chars} chars)`}
                >
                  [{idx + 1}] {bi.fetcher}: {formatChars(bi.chars)}
                </span>
              ))}
            </div>

            <div className="bg-synthesis-bar">
              <div className="bg-preset-row">
                {TOPIC_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="secondary bg-mini-btn"
                    onClick={() => setSynthesisTopic(preset.prompt)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <div className="bg-synthesis-input-row">
                <input
                  type="text"
                  value={synthesisTopic}
                  onChange={(e) => setSynthesisTopic(e.target.value)}
                  placeholder="Enter target topic (e.g. What new compact AI models were released?)"
                />
                <button
                  type="button"
                  className="primary"
                  onClick={() => void handleSynthesizeBundle()}
                  disabled={synthesizing || !synthesisTopic.trim()}
                >
                  {synthesizing ? "Synthesizing..." : "2. Synthesize by Topic"}
                </button>
              </div>
            </div>

            {bundleViewTab === "raw" ? (
              <div className="bg-bundle-output">
                <div className="bg-bundle-output-actions">
                  <strong>Raw Aggregated Markdown</strong>
                  <div className="action-row">
                    <CopyButton text={activeBundle.rawMarkdown} label="Copy Raw" />
                    <button
                      type="button"
                      className="secondary bg-mini-btn"
                      onClick={() =>
                        downloadTextFile(
                          activeBundle.rawMarkdown,
                          `bavaguard-raw-bundle-${activeBundle.createdAt.slice(0, 10)}.md`,
                        )
                      }
                    >
                      Download Raw (.md)
                    </button>
                  </div>
                </div>
                <pre className="bg-markdown-pre">{activeBundle.rawMarkdown}</pre>
              </div>
            ) : (
              <div className="bg-bundle-output">
                <div className="bg-bundle-output-actions">
                  <strong>
                    AI Thematic Report
                    {activeBundle.synthesisTopic
                      ? ` · (${activeBundle.synthesisChunks} chunk${activeBundle.synthesisChunks === 1 ? "" : "s"})`
                      : ""}
                  </strong>
                  {activeBundle.synthesisMarkdown ? (
                    <div className="action-row">
                      <CopyButton
                        text={activeBundle.synthesisMarkdown}
                        label="Copy Report"
                      />
                      <button
                        type="button"
                        className="secondary bg-mini-btn"
                        onClick={() =>
                          downloadTextFile(
                            activeBundle.synthesisMarkdown ?? "",
                            `bavaguard-report-${activeBundle.createdAt.slice(0, 10)}.md`,
                          )
                        }
                      >
                        Download Report (.md)
                      </button>
                    </div>
                  ) : null}
                </div>
                {activeBundle.synthesisMarkdown ? (
                  <pre className="bg-markdown-pre">
                    {activeBundle.synthesisMarkdown}
                  </pre>
                ) : (
                  <p className="muted-copy">
                    No AI report yet for this bundle. Pick a topic preset above and click{" "}
                    <strong>2. Synthesize by Topic</strong> once your external AI Connector is configured in Settings (⚙).
                  </p>
                )}
              </div>
            )}
          </div>
        ) : null}
      </section>

      <section className="card">
        <div className="bg-filter-bar">
          <div className="bg-category-tabs" role="tablist">
            {CATEGORY_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeCategory === tab.id}
                className={`bg-cat-tab${activeCategory === tab.id ? " active" : ""}`}
                onClick={() => setActiveCategory(tab.id)}
              >
                <span>{tab.label}</span>
                <span className="bg-cat-count">{categoryCounts[tab.id] ?? 0}</span>
              </button>
            ))}
          </div>

          <div className="bg-search-controls">
            <input
              type="search"
              placeholder="Filter by CVE, model, tool, keyword..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <select
              aria-label="Severity filter"
              value={severityFilter}
              onChange={(e) =>
                setSeverityFilter(e.target.value as "all" | BavaGuardSeverity)
              }
            >
              <option value="all">All severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="info">Info / Updates</option>
            </select>
          </div>
        </div>

        {loading ? (
          <p className="muted-copy">Loading stored BavaGuard intelligence...</p>
        ) : visibleItems.length === 0 ? (
          <div className="bg-empty-state">
            <p>
              <strong>No items match the current view.</strong>
            </p>
            <p className="muted-copy">
              Click <strong>Refresh Digest</strong> above to fetch fresh CVEs, AI security news, compact models, and research papers from all enabled sources.
            </p>
          </div>
        ) : (
          <div className="bg-feed-list">
            {visibleItems.map((item) => {
              const isSelected = selectedItemSet.has(item.id);
              return (
                <article
                  key={item.id}
                  className={`bg-feed-card${isSelected ? " selected" : ""}`}
                >
                  <div className="bg-feed-card-top">
                    <div className="bg-feed-badges">
                      <label
                        className="bg-checkbox-inline"
                        title="Include in Raw Bundle"
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleItemSelection(item.id)}
                        />
                      </label>
                      <span
                        className={`bg-sev-badge ${severityBadgeClass(item.severity)}`}
                      >
                        {item.severity.toUpperCase()}
                      </span>
                      <span className="status-chip info">{item.sourceName}</span>
                      <span className="bg-feed-date">
                        {formatDateShort(item.publishedAt)}
                      </span>
                    </div>
                    <div className="bg-feed-actions">
                      {onOpenInFreeSearch ? (
                        <button
                          type="button"
                          className="secondary bg-mini-btn"
                          onClick={() => onOpenInFreeSearch(item.url)}
                          title="Fetch and extract full page in Free Search"
                        >
                          Inspect in Free Search
                        </button>
                      ) : null}
                      <CopyButton text={item.url} label="Copy URL" />
                    </div>
                  </div>

                  <h3 className="bg-feed-title">
                    <a href={item.url} target="_blank" rel="noreferrer">
                      {item.title}
                    </a>
                  </h3>

                  {item.summary ? (
                    <p className="bg-feed-summary">{item.summary}</p>
                  ) : null}

                  {item.tags.length > 0 ? (
                    <div className="bg-tag-row">
                      {item.tags.slice(0, 6).map((tag) => (
                        <span key={tag} className="bg-tag-pill">
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
