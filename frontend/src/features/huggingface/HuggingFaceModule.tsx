import { FormEvent, useRef, useState } from "react";

import type { LinkTriageDecisionDto } from "../../api/coreApi";
import CopyButton from "../../components/CopyButton";
import { streamSaveFile } from "../../utils/streamSaveFile";
import {
  fetchHfDatasetDetail,
  fetchHfDatasetPreview,
  getHfStreamBundleUrl,
  getHfStreamFileUrl,
  searchHfDatasets,
  triageHfDatasets,
  type HfDatasetDetailDto,
  type HfDatasetPreviewDto,
  type HfDatasetSummaryDto,
  type HfSortField,
} from "./huggingfaceApi";

interface HuggingFaceModuleProps {
  onOpenInViewer?: (documentId: string) => void;
  onDocumentSaved?: () => void;
}

type DetailTab = "files" | "preview" | "readme";

const QUICK_TOPICS = ["medical qa", "PubMedQA", "MedQuAD", "diabetes", "clinical"] as const;

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

export default function HuggingFaceModule(_props: HuggingFaceModuleProps): JSX.Element {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<HfSortField>("downloads");
  const [limit, setLimit] = useState(20);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [datasets, setDatasets] = useState<HfDatasetSummaryDto[]>([]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<HfDatasetDetailDto | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>("files");

  const [preview, setPreview] = useState<HfDatasetPreviewDto | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState("");

  const [aiGoal, setAiGoal] = useState("");
  const [triaging, setTriaging] = useState(false);
  const [triageError, setTriageError] = useState("");
  const [decisions, setDecisions] = useState<
    Record<string, LinkTriageDecisionDto>
  >({});
  const [downloadError, setDownloadError] = useState("");
  const [activeSave, setActiveSave] = useState<{
    filename: string;
    bytesWritten: number;
  } | null>(null);
  const [lastSavedNotice, setLastSavedNotice] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const handleCancelSave = () => {
    abortRef.current?.abort();
  };

  const triggerSaveToComputer = async (url: string, suggestedName: string) => {
    setDownloadError("");
    setLastSavedNotice("");
    const controller = new AbortController();
    abortRef.current = controller;
    setActiveSave({ filename: suggestedName, bytesWritten: 0 });

    try {
      const result = await streamSaveFile({
        url,
        suggestedName,
        signal: controller.signal,
        onProgress: (bytesWritten) => {
          setActiveSave({ filename: suggestedName, bytesWritten });
        },
      });

      if (result.status === "saved") {
        setLastSavedNotice(
          `Saved "${result.filename}" (${formatSize(result.bytesWritten)}) directly to your chosen folder.`,
        );
      } else {
        setLastSavedNotice("Download cancelled.");
      }
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : "Download failed.",
      );
    } finally {
      abortRef.current = null;
      setActiveSave(null);
    }
  };

  const runSearch = async (searchTerm: string) => {
    setSearching(true);
    setError("");
    setTriageError("");
    setDecisions({});

    try {
      const items = await searchHfDatasets({
        query: searchTerm,
        sort,
        limit,
      });
      setDatasets(items);
      if (items.length > 0) {
        void handleSelectDataset(items[0].id);
      } else {
        setSelectedId(null);
        setDetail(null);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Hugging Face search failed.",
      );
    } finally {
      setSearching(false);
    }
  };

  const handleSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await runSearch(query);
  };

  const handleSelectDataset = async (repoId: string) => {
    setSelectedId(repoId);
    setLoadingDetail(true);
    setDownloadError("");
    setPreview(null);
    setPreviewError("");
    setDetailTab("files");

    try {
      const info = await fetchHfDatasetDetail(repoId);
      setDetail(info);
    } catch (err) {
      setDetail(null);
      setDownloadError(
        err instanceof Error ? err.message : "Failed to load dataset files.",
      );
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleOpenPreview = async () => {
    setDetailTab("preview");
    if (!detail || preview || loadingPreview) return;

    setLoadingPreview(true);
    setPreviewError("");
    try {
      setPreview(await fetchHfDatasetPreview(detail.id));
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : "Preview unavailable.",
      );
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleTriage = async () => {
    if (datasets.length === 0) return;
    setTriaging(true);
    setTriageError("");

    try {
      const result = await triageHfDatasets(
        aiGoal.trim() ||
          `Select the best datasets for model training related to: ${query || "research"}.`,
        datasets,
      );
      const map: Record<string, LinkTriageDecisionDto> = {};
      for (const item of result) {
        map[item.url] = item;
      }
      setDecisions(map);
    } catch (err) {
      setTriageError(
        err instanceof Error ? err.message : "AI triage request failed.",
      );
    } finally {
      setTriaging(false);
    }
  };

  return (
    <div className="module-stack">
      <form className="glass-card compact-card" onSubmit={handleSearch}>
        <div className="free-search-bar">
          <label className="field free-search-input">
            <span>Search Hugging Face Datasets (any topic · no key required)</span>
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="e.g. medical qa, PubMedQA, MedQuAD, clinical, coding, czech..."
              disabled={searching}
            />
          </label>

          <label className="field hf-select-field">
            <span>Sort by</span>
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value as HfSortField)}
              disabled={searching}
            >
              <option value="downloads">Most downloaded</option>
              <option value="likes">Most liked</option>
              <option value="lastModified">Recently updated</option>
            </select>
          </label>

          <label className="field hf-limit-field">
            <span>Limit</span>
            <select
              value={limit}
              onChange={(event) => setLimit(Number(event.target.value))}
              disabled={searching}
            >
              <option value={10}>10</option>
              <option value={20}>20</option>
              <option value={30}>30</option>
            </select>
          </label>

          <button type="submit" disabled={searching}>
            {searching ? "Searching..." : "Search Datasets"}
          </button>
        </div>

        <div className="meta-pill-strip">
          <span className="hint">Quick search:</span>
          {QUICK_TOPICS.map((topic) => (
            <button
              key={topic}
              type="button"
              className="secondary compact-btn"
              disabled={searching}
              onClick={() => {
                setQuery(topic);
                void runSearch(topic);
              }}
            >
              {topic}
            </button>
          ))}
        </div>

        {datasets.length > 0 ? (
          <div className="ai-compact-bar">
            <input
              type="text"
              className="ai-goal-inline"
              aria-label="AI triage goal for Hugging Face datasets"
              value={aiGoal}
              onChange={(event) => setAiGoal(event.target.value)}
              placeholder="AI triage goal (optional): e.g. clean Q&A text datasets for medical fine-tuning..."
              disabled={triaging}
            />
            <button
              type="button"
              className="secondary compact-btn"
              onClick={() => void handleTriage()}
              disabled={triaging}
            >
              {triaging ? "Triaging..." : "Filter Results with AI"}
            </button>
          </div>
        ) : null}

        {error ? <p className="message error">{error}</p> : null}
        {triageError ? <p className="message warning">{triageError}</p> : null}
      </form>

      {datasets.length > 0 ? (
        <div className="viewer-layout">
          <aside className="glass-card compact-card viewer-list-card">
            <div className="card-header">
              <h2>Datasets ({datasets.length})</h2>
            </div>

            <div className="viewer-doc-list">
              {datasets.map((item) => {
                const decision = decisions[item.url];
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={
                      selectedId === item.id
                        ? "viewer-doc-item active"
                        : "viewer-doc-item"
                    }
                    onClick={() => void handleSelectDataset(item.id)}
                  >
                    <span className="viewer-doc-title">{item.id}</span>
                    <div className="meta-pill-strip">
                      <span className="meta-pill">
                        ↓ {formatCompactNumber(item.downloads)}
                      </span>
                      <span className="meta-pill">♥ {item.likes}</span>
                      {item.license ? (
                        <span className="meta-pill">{item.license}</span>
                      ) : null}
                      {item.gated ? (
                        <span className="status-chip warning">Gated</span>
                      ) : null}
                      {decision ? (
                        <span
                          className={
                            decision.keep
                              ? "status-chip success"
                              : "status-chip muted"
                          }
                          title={decision.reason}
                        >
                          {decision.keep
                            ? `Keep ${Math.round(decision.score * 100)}%`
                            : "Skip"}
                        </span>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          <section className="glass-card compact-card">
            {loadingDetail ? (
              <p className="hint">Loading dataset files &amp; card...</p>
            ) : !detail ? (
              <p className="hint">
                Select a dataset on the left to inspect its data files, preview
                rows, or README.
              </p>
            ) : (
              <>
                <div className="result-compact-header">
                  <div className="result-compact-title">
                    <h2>{detail.id}</h2>
                    <a
                      className="hint"
                      href={detail.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Hugging Face ↗
                    </a>
                  </div>

                  {detail.dataFilesCount > 0 ? (
                    <button
                      type="button"
                      disabled={activeSave !== null}
                      onClick={() => {
                        const zipName = `${detail.id.replace(/\//g, "__")}.zip`;
                        void triggerSaveToComputer(
                          getHfStreamBundleUrl(detail.id),
                          zipName,
                        );
                      }}
                    >
                      {activeSave
                        ? `Saving... ${formatSize(activeSave.bytesWritten)}`
                        : `Download ZIP (${detail.dataFilesCount} DATA · ${formatSize(detail.dataFilesTotalBytes)}) ↓`}
                    </button>
                  ) : null}
                </div>

                <div className="meta-pill-strip">
                  <span className="meta-pill">
                    License: <strong>{detail.license ?? "unspecified"}</strong>
                  </span>
                  <span className="meta-pill">
                    ↓ {formatCompactNumber(detail.downloads)}
                  </span>
                  <span className="meta-pill">
                    DATA files: <strong>{detail.dataFilesCount}</strong> /{" "}
                    {detail.files.length}
                  </span>
                  {detail.sha ? (
                    <span className="meta-pill mono">
                      rev: {detail.sha.slice(0, 10)}
                    </span>
                  ) : null}
                  {detail.gated ? (
                    <span className="status-chip warning">
                      Gated (requires HF_TOKEN in ⚙ Settings)
                    </span>
                  ) : null}
                </div>

                {activeSave ? (
                  <div className="ai-result-box">
                    <div className="result-compact-header">
                      <div>
                        <strong>Saving: {activeSave.filename}</strong>
                        <p className="hint">
                          Written directly to your disk:{" "}
                          <strong>{formatSize(activeSave.bytesWritten)}</strong>
                        </p>
                      </div>
                      <button
                        type="button"
                        className="secondary compact-btn"
                        onClick={handleCancelSave}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : null}

                {lastSavedNotice ? (
                  <p className="message info">{lastSavedNotice}</p>
                ) : null}

                {downloadError ? (
                  <p className="message error">{downloadError}</p>
                ) : null}

                <div className="result-tabs-row">
                  <div className="segmented-control" role="group">
                    <button
                      type="button"
                      className={
                        detailTab === "files"
                          ? "segment-button active"
                          : "segment-button"
                      }
                      onClick={() => setDetailTab("files")}
                    >
                      Files ({detail.files.length})
                    </button>
                    <button
                      type="button"
                      className={
                        detailTab === "preview"
                          ? "segment-button active"
                          : "segment-button"
                      }
                      onClick={() => void handleOpenPreview()}
                    >
                      Preview Rows
                    </button>
                    <button
                      type="button"
                      className={
                        detailTab === "readme"
                          ? "segment-button active"
                          : "segment-button"
                      }
                      onClick={() => setDetailTab("readme")}
                    >
                      README Card
                    </button>
                  </div>
                </div>

                {detailTab === "files" ? (
                  <div className="results-table-shell">
                    <table>
                      <thead>
                        <tr>
                          <th>Kind</th>
                          <th>File Path</th>
                          <th>Size</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.files.length > 0 ? (
                          detail.files.map((file) => (
                            <tr key={file.path}>
                              <td>
                                <span
                                  className={
                                    file.isDataFile
                                      ? "status-chip success"
                                      : "status-chip muted"
                                  }
                                >
                                  {file.isDataFile ? "DATA" : "meta"}
                                </span>
                              </td>
                              <td className="cell-strong">{file.path}</td>
                              <td>{formatSize(file.size)}</td>
                              <td>
                                <button
                                  type="button"
                                  className="compact-btn"
                                  disabled={activeSave !== null}
                                  onClick={() => {
                                    const filePart =
                                      file.path.split("/").pop() || "file.bin";
                                    const suggested = `${detail.id.replace(/\//g, "__")}__${filePart}`;
                                    void triggerSaveToComputer(
                                      getHfStreamFileUrl(detail.id, file.path),
                                      suggested,
                                    );
                                  }}
                                >
                                  Save As ↓
                                </button>
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={4} className="empty-cell">
                              No files listed in this repository.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : detailTab === "preview" ? (
                  loadingPreview ? (
                    <p className="hint">
                      Loading sample rows from Hugging Face Datasets Server...
                    </p>
                  ) : previewError ? (
                    <p className="message warning">{previewError}</p>
                  ) : preview && preview.columns.length > 0 ? (
                    <div className="readme-pane">
                      <span className="hint">
                        Split: <strong>{preview.split}</strong> (config:{" "}
                        {preview.config}) · Showing first {preview.rows.length}{" "}
                        rows before downloading
                      </span>
                      <div className="results-table-shell">
                        <table>
                          <thead>
                            <tr>
                              {preview.columns.map((col) => (
                                <th key={col}>{col}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {preview.rows.map((row, idx) => (
                              <tr key={idx}>
                                {preview.columns.map((col) => (
                                  <td key={col} className="detail-preview">
                                    {row[col]}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : (
                    <p className="hint">No preview rows available.</p>
                  )
                ) : (
                  <div className="readme-pane">
                    <div className="result-tabs-row">
                      <span className="hint">Dataset Card (README.md)</span>
                      <CopyButton text={detail.readme} label="Copy README" />
                    </div>
                    <pre className="markdown-preview">
                      {detail.readme || "No README.md found for this dataset."}
                    </pre>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
