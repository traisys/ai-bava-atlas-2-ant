import { useCallback, useEffect, useState } from "react";

import {
  checkBackendHealth,
  getApiBaseUrl,
  type BackendHealthStatus,
} from "./api/config";
import BavaGuardModule from "./features/bavaguard/BavaGuardModule";
import TasksLogsPanel from "./features/core/TasksLogsPanel";
import FreeSearchModule from "./features/freeSearch/FreeSearchModule";
import HuggingFaceModule from "./features/huggingface/HuggingFaceModule";
import OtherJobPortals from "./features/jobPortals/OtherJobPortals";
import JobsCzModule from "./features/jobscz/JobsCzModule";
import ScienceModule from "./features/science/ScienceModule";
import SettingsModal from "./features/settings/SettingsModal";
import SrealitySearchTab from "./features/sreality/SrealitySearchTab";
import DocumentViewerPanel from "./features/viewer/DocumentViewerPanel";

type ModuleId =
  | "freeSearch"
  | "jobs"
  | "sreality"
  | "portals"
  | "bavaguard"
  | "science"
  | "huggingface"
  | "viewer"
  | "tasks";

interface NavItem {
  id: ModuleId;
  label: string;
  description: string;
  badge?: string;
  badgeTone?: "live" | "planned";
  group: "primary" | "collectors" | "upcoming" | "core";
}

const NAV_ITEMS: NavItem[] = [
  {
    id: "freeSearch",
    label: "Free Search",
    description:
      "Universal URL & PDF acquisition — fetch any page safely, extract clean Markdown sections, and process or triage links with your AI Connector.",
    badge: "Live",
    badgeTone: "live",
    group: "primary",
  },
  {
    id: "jobs",
    label: "Jobs.cz",
    description:
      "Primary Czech job market collector — keyword, category, and manual URL extraction with CSV & TXT export.",
    badge: "Live",
    badgeTone: "live",
    group: "collectors",
  },
  {
    id: "sreality",
    label: "Sreality",
    description:
      "Czech real estate apartment collector with fixed layout filters and structured TXT export.",
    badge: "Live",
    badgeTone: "live",
    group: "collectors",
  },
  {
    id: "portals",
    label: "Other Job Portals",
    description: "Standby directory for secondary Czech job boards.",
    group: "collectors",
  },
  {
    id: "bavaguard",
    label: "BavaGuard Intel",
    description:
      "Daily security & AI intelligence digest — CISA KEV, NIST NVD, GitHub Advisories, MITRE ATLAS, SigmaHQ, compact HF models, arXiv, and Microsoft Security.",
    badge: "Live",
    badgeTone: "live",
    group: "upcoming",
  },
  {
    id: "science",
    label: "Science & Medicine",
    description:
      "Europe PMC, PubMed Central & PubMed — search open-access clinical papers, verify DOI & retractions, and export clean ZIP + JSONL corpora.",
    badge: "Live",
    badgeTone: "live",
    group: "upcoming",
  },
  {
    id: "huggingface",
    label: "Hugging Face",
    description:
      "Public Hugging Face API — search datasets, filter with your AI Connector, inspect files & licenses, and download selectively.",
    badge: "Live",
    badgeTone: "live",
    group: "upcoming",
  },
  {
    id: "viewer",
    label: "Document Viewer",
    description:
      "Split-view local library: original PDF/HTML via HTTP on the left, extracted Markdown & verification badges on the right.",
    badge: "Live",
    badgeTone: "live",
    group: "core",
  },
  {
    id: "tasks",
    label: "Tasks & Logs",
    description:
      "Core runtime diagnostics, SQLite stats, browser pool limits, and external AI Connector health check.",
    badge: "Live",
    badgeTone: "live",
    group: "core",
  },
];

const NAV_GROUPS: Array<{ id: NavItem["group"]; title: string }> = [
  { id: "primary", title: "Atlas Search" },
  { id: "collectors", title: "Specialized Collectors" },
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
      <path d="M16 9.5L19.2 16L16 22.5L12.8 16L16 9.5Z" fill="#ffffff" />
      <circle cx="16" cy="16" r="1.8" fill="currentColor" />
    </svg>
  );
}

function App(): JSX.Element {
  const [activeModule, setActiveModule] = useState<ModuleId>("freeSearch");
  const [viewerDocumentId, setViewerDocumentId] = useState<string | null>(null);
  const [freeSearchUrl, setFreeSearchUrl] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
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

  const handleOpenInViewer = (documentId: string) => {
    setViewerDocumentId(documentId);
    setActiveModule("viewer");
    setSidebarOpen(false);
  };

  const handleOpenInFreeSearch = (url: string) => {
    setFreeSearchUrl(url);
    setActiveModule("freeSearch");
    setSidebarOpen(false);
  };

  const isDesktop = Boolean(window.__BAVA_ATLAS_DESKTOP__?.isDesktop);

  return (
    <div className={isDesktop ? "atlas-shell desktop-mode" : "atlas-shell"}>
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
                        className={isActive ? "nav-item active" : "nav-item"}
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
          {isDesktop ? (
            <button
              type="button"
              className="settings-trigger"
              onClick={() => void window.__BAVA_ATLAS_DESKTOP__?.openStorageFolder()}
              title="Open local storage folder in File Explorer"
            >
              <span aria-hidden="true">📁</span>
              <span>Storage Folder</span>
            </button>
          ) : null}

          <button
            type="button"
            className="settings-trigger"
            onClick={() => {
              setSettingsOpen(true);
              setSidebarOpen(false);
            }}
          >
            <span aria-hidden="true">⚙</span>
            <span>Settings &amp; APIs</span>
          </button>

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
              {health.online && health.storage
                ? ` · ${health.storage.documentsCount} docs`
                : ""}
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
          {activeModule === "freeSearch" ? (
            <FreeSearchModule
              initialUrl={freeSearchUrl}
              onOpenInViewer={handleOpenInViewer}
              onDocumentSaved={() => void refreshHealth()}
            />
          ) : null}
          {activeModule === "jobs" ? <JobsCzModule /> : null}
          {activeModule === "sreality" ? <SrealitySearchTab /> : null}
          {activeModule === "portals" ? <OtherJobPortals /> : null}

          {activeModule === "bavaguard" ? (
            <BavaGuardModule onOpenInFreeSearch={handleOpenInFreeSearch} />
          ) : null}

          {activeModule === "science" ? (
            <ScienceModule onDocumentsSaved={() => void refreshHealth()} />
          ) : null}

          {activeModule === "huggingface" ? (
            <HuggingFaceModule
              onOpenInViewer={handleOpenInViewer}
              onDocumentSaved={() => void refreshHealth()}
            />
          ) : null}

          {activeModule === "viewer" ? (
            <DocumentViewerPanel initialDocumentId={viewerDocumentId} />
          ) : null}

          {activeModule === "tasks" ? (
            <TasksLogsPanel
              health={health}
              checkingHealth={checkingHealth}
              onRefreshHealth={refreshHealth}
            />
          ) : null}
        </main>
      </div>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSettingsChanged={() => void refreshHealth()}
      />
    </div>
  );
}

export default App;
