import { useCallback, useEffect, useState } from "react";

import {
  checkBackendHealth,
  getApiBaseUrl,
  type BackendHealthStatus,
} from "./api/config";
import ModulePlaceholder from "./components/ModulePlaceholder";
import OtherJobPortals from "./features/jobPortals/OtherJobPortals";
import JobsCzModule from "./features/jobscz/JobsCzModule";
import SrealitySearchTab from "./features/sreality/SrealitySearchTab";

type ModuleId =
  | "jobs"
  | "sreality"
  | "portals"
  | "science"
  | "huggingface"
  | "universal"
  | "tasks"
  | "viewer";

interface NavItem {
  id: ModuleId;
  label: string;
  description: string;
  badge?: string;
  badgeTone?: "live" | "planned";
  group: "active" | "upcoming" | "core";
}

const NAV_ITEMS: NavItem[] = [
  {
    id: "jobs",
    label: "Jobs.cz",
    description:
      "Primary Czech job market collector — keyword, category, and manual URL extraction with CSV & TXT export.",
    badge: "Live",
    badgeTone: "live",
    group: "active",
  },
  {
    id: "sreality",
    label: "Sreality",
    description:
      "Czech real estate apartment collector with fixed layout filters and structured TXT export.",
    badge: "Live",
    badgeTone: "live",
    group: "active",
  },
  {
    id: "portals",
    label: "Other Job Portals",
    description:
      "Standby directory for secondary Czech job boards.",
    group: "active",
  },
  {
    id: "science",
    label: "Science & Medicine",
    description:
      "Europe PMC, PubMed, OpenAlex & Crossref acquisition with DOI/retraction verification (Experiment 001).",
    badge: "Stage 2",
    badgeTone: "planned",
    group: "upcoming",
  },
  {
    id: "huggingface",
    label: "Hugging Face",
    description:
      "Dataset & model card discovery, AI-connector triage, license tracking, and versioned downloads.",
    badge: "Stage 4",
    badgeTone: "planned",
    group: "upcoming",
  },
  {
    id: "universal",
    label: "Universal URL / PDF",
    description:
      "Two-tier HTTP/Playwright acquisition with Readability & PyMuPDF extraction into structured Markdown.",
    badge: "Stage 2",
    badgeTone: "planned",
    group: "upcoming",
  },
  {
    id: "tasks",
    label: "Tasks & Logs",
    description:
      "Live job queue, guardrails, HITL approval gates, and structured JSON pipeline traces.",
    group: "core",
  },
  {
    id: "viewer",
    label: "Document Viewer",
    description:
      "Split-view local library: original PDF/HTML via HTTP on the left, extracted Markdown & verification badges on the right.",
    group: "core",
  },
];

const NAV_GROUPS: Array<{ id: NavItem["group"]; title: string }> = [
  { id: "active", title: "Active Collectors" },
  { id: "upcoming", title: "Intelligence Modules" },
  { id: "core", title: "Core Workspace" },
];

function AtlasLogo(): JSX.Element {
  return (
    <svg
      className="brand-mark"
      viewBox="0 0 32 32"
      width="32"
      height="32"
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="9" fill="currentColor" />
      <circle
        cx="16"
        cy="16"
        r="9"
        fill="none"
        stroke="#ffffff"
        strokeWidth="1.8"
        opacity="0.88"
      />
      <path
        d="M16 9.5L19.2 16L16 22.5L12.8 16L16 9.5Z"
        fill="#ffffff"
      />
      <circle cx="16" cy="16" r="1.8" fill="currentColor" />
    </svg>
  );
}

function App(): JSX.Element {
  const [activeModule, setActiveModule] = useState<ModuleId>("jobs");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [health, setHealth] = useState<BackendHealthStatus>({
    online: false,
    checkedAt: new Date(),
    apiBaseUrl: getApiBaseUrl(),
  });
  const [checkingHealth, setCheckingHealth] = useState(false);

  const refreshHealth = useCallback(async () => {
    setCheckingHealth(true);
    const status = await checkBackendHealth();
    setHealth(status);
    setCheckingHealth(false);
  }, []);

  useEffect(() => {
    void refreshHealth();
    const timer = window.setInterval(() => {
      void refreshHealth();
    }, 30_000);

    return () => window.clearInterval(timer);
  }, [refreshHealth]);

  const currentNav =
    NAV_ITEMS.find((item) => item.id === activeModule) ?? NAV_ITEMS[0];

  const handleSelectModule = (id: ModuleId) => {
    setActiveModule(id);
    setSidebarOpen(false);
  };

  return (
    <div className="atlas-shell">
      {sidebarOpen ? (
        <button
          type="button"
          className="sidebar-backdrop"
          aria-label="Close navigation menu"
          onClick={() => setSidebarOpen(false)}
        />
      ) : null}

      <aside
        className={sidebarOpen ? "atlas-sidebar open" : "atlas-sidebar"}
        aria-label="Primary navigation"
      >
        <div className="sidebar-brand">
          <AtlasLogo />
          <div className="brand-copy">
            <strong>BavaAtlas</strong>
            <span>Search &amp; Intelligence</span>
          </div>
        </div>

        <nav className="sidebar-nav">
          {NAV_GROUPS.map((group) => (
            <div className="nav-group" key={group.id}>
              <div className="nav-group-title">{group.title}</div>
              <div className="nav-group-list">
                {NAV_ITEMS.filter((item) => item.group === group.id).map(
                  (item) => {
                    const isActive = activeModule === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={
                          isActive ? "nav-item active" : "nav-item"
                        }
                        aria-current={isActive ? "page" : undefined}
                        onClick={() => handleSelectModule(item.id)}
                      >
                        <span className="nav-item-label">{item.label}</span>
                        {item.badge ? (
                          <span
                            className={`nav-badge ${item.badgeTone ?? "planned"}`}
                          >
                            {item.badge}
                          </span>
                        ) : null}
                      </button>
                    );
                  },
                )}
              </div>
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="health-card">
            <div className="health-row">
              <span
                className={
                  health.online ? "status-dot online" : "status-dot offline"
                }
                aria-hidden="true"
              />
              <span className="health-label">
                {health.online ? "Backend Online" : "Backend Offline"}
              </span>
              <button
                type="button"
                className="health-refresh"
                onClick={() => void refreshHealth()}
                disabled={checkingHealth}
                title="Re-check backend connection"
              >
                {checkingHealth ? "..." : "↻"}
              </button>
            </div>
            <div className="health-url" title={health.apiBaseUrl}>
              {health.apiBaseUrl}
            </div>
          </div>
        </div>
      </aside>

      <div className="atlas-main">
        <header className="workspace-header">
          <div className="workspace-header-left">
            <button
              type="button"
              className="secondary menu-toggle"
              onClick={() => setSidebarOpen((open) => !open)}
              aria-label="Toggle navigation menu"
            >
              ☰ Menu
            </button>
            <div>
              <div className="workspace-title-row">
                <h1>{currentNav.label}</h1>
                {currentNav.badge ? (
                  <span
                    className={`status-chip ${
                      currentNav.badgeTone === "live" ? "success" : "info"
                    }`}
                  >
                    {currentNav.badge}
                  </span>
                ) : null}
              </div>
              <p className="workspace-subtitle">{currentNav.description}</p>
            </div>
          </div>
        </header>

        <main className="workspace-content">
          {activeModule === "jobs" ? <JobsCzModule /> : null}
          {activeModule === "sreality" ? <SrealitySearchTab /> : null}
          {activeModule === "portals" ? <OtherJobPortals /> : null}

          {activeModule === "science" ? (
            <ModulePlaceholder
              title="Science & Medicine Acquisition (Experiment 001)"
              stage="Planned · Stage 2"
              summary="Dedicated acquisition and verification workflow for open-access scientific publications."
              highlights={[
                "Search Europe PMC, PubMed, and OpenAlex with quota tracking and zero paid-API drift.",
                "Automatic DOI verification via Crossref and retraction status checks via OpenAlex / Retraction Watch.",
                "Structured JATS XML & PDF extraction into clean Markdown sections for Progressive Disclosure.",
                "AI-connector triage & private summarization + JSONL / Markdown dataset export for BavaVita.",
              ]}
            />
          ) : null}

          {activeModule === "huggingface" ? (
            <ModulePlaceholder
              title="Hugging Face Datasets & Model Cards"
              stage="Planned · Stage 4"
              summary="Specialized module for discovering, filtering, and archiving training datasets."
              highlights={[
                "Search Hugging Face datasets and model repositories with metadata, size, and license inspection.",
                "Pre-download triage via your external AI-connector to decide which files fit your dataset.",
                "Versioned downloads with SHA-256 checksums, immutable raw storage, and provenance tracking.",
              ]}
            />
          ) : null}

          {activeModule === "universal" ? (
            <ModulePlaceholder
              title="Universal URL & PDF Collector"
              stage="Planned · Stage 2"
              summary="General-purpose web and PDF acquisition backed by BavaAtlas Core security and storage."
              highlights={[
                "Fast HTTP-first fetching with automatic Playwright fallback for JS-rendered pages.",
                "Full SSRF protection (private IP blocking, redirect inspection, Playwright route filtering).",
                "Readability HTML & PyMuPDF extraction into immutable raw files and indexed Markdown sections.",
              ]}
              actionLabel="Use Jobs.cz Manual URLs for now"
              onAction={() => handleSelectModule("jobs")}
            />
          ) : null}

          {activeModule === "tasks" ? (
            <ModulePlaceholder
              title="Tasks, Guardrails & Execution Logs"
              stage="Core · Stage 1–3"
              summary={`Connected endpoint: ${health.apiBaseUrl} (${health.online ? "online" : "offline"}).`}
              highlights={[
                "Live task queue and SSE progress stream across all active modules.",
                "Human-in-the-Loop (HITL) approval gates before heavy batch downloads.",
                "Structured JSON execution traces with timings, cache hits, and error diagnostics.",
              ]}
              actionLabel={
                checkingHealth ? "Checking backend..." : "Check backend health"
              }
              onAction={() => void refreshHealth()}
            />
          ) : null}

          {activeModule === "viewer" ? (
            <ModulePlaceholder
              title="Split-View Document Library"
              stage="Core · Stage 1–5"
              summary="Local SQLite FTS5 search and side-by-side verification viewer."
              highlights={[
                "Instant full-text search across all collected documents without re-downloading.",
                "Left pane: immutable original PDF/HTML served over HTTP (/api/artifacts/:id/raw — Electron-ready).",
                "Right pane: clean extracted Markdown sections, verification badges (L1–L4), and audit history.",
              ]}
            />
          ) : null}
        </main>
      </div>
    </div>
  );
}

export default App;
