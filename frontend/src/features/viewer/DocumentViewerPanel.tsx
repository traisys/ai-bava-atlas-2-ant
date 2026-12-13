import { FormEvent, useCallback, useEffect, useState } from "react";

import {
  fetchDocumentDetail,
  fetchDocuments,
  getRawArtifactUrl,
  type DocumentDetailDto,
  type DocumentListItemDto,
} from "../../api/coreApi";
import CopyButton from "../../components/CopyButton";
import { getArtifactDownloadUrl } from "../huggingface/huggingfaceApi";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isPreviewableInIframe(mimeType: string): boolean {
  const lower = mimeType.toLowerCase();
  return lower.includes("text/html") || lower.includes("application/pdf");
}

function buildDownloadName(title: string, rawPath: string): string {
  const extMatch = rawPath.match(/\.([a-zA-Z0-9]+)$/);
  const ext = extMatch ? `.${extMatch[1]}` : "";
  const cleaned = title
    .replace(/\s*::\s*/g, "__")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 90);
  if (ext && !cleaned.toLowerCase().endsWith(ext.toLowerCase())) {
    return `${cleaned}${ext}`;
  }
  return cleaned || `artifact${ext}`;
}

interface DocumentViewerPanelProps {
  initialDocumentId?: string | null;
}

export default function DocumentViewerPanel({
  initialDocumentId,
}: DocumentViewerPanelProps): JSX.Element {
  const [query, setQuery] = useState("");
  const [docs, setDocs] = useState<DocumentListItemDto[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialDocumentId ?? null,
  );
  const [detail, setDetail] = useState<DocumentDetailDto | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [selectedSectionId, setSelectedSectionId] = useState<string>("clean");
  const [error, setError] = useState("");

  const loadList = useCallback(async (searchQuery: string) => {
    setLoadingList(true);
    setError("");
    try {
      const items = await fetchDocuments(searchQuery);
      setDocs(items);
      if (items.length > 0) {
        setSelectedId((prev) => prev ?? items[0].documentId);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load documents.",
      );
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void loadList("");
  }, [loadList]);

  useEffect(() => {
    if (initialDocumentId) {
      setSelectedId(initialDocumentId);
    }
  }, [initialDocumentId]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }

    let cancelled = false;
    setLoadingDetail(true);
    setSelectedSectionId("clean");

    void fetchDocumentDetail(selectedId)
      .then((data) => {
        if (!cancelled) {
          setDetail(data);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to load document.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingDetail(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const handleSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await loadList(query);
  };

  const displayedText =
    selectedSectionId === "clean"
      ? (detail?.cleanText ?? detail?.markdown ?? "")
      : selectedSectionId === "full"
        ? (detail?.markdown ?? "")
        : (detail?.sections.find((s) => s.sectionId === selectedSectionId)
            ?.content ?? "");

  return (
    <div className="module-stack">
      <form className="glass-card" onSubmit={handleSearch}>
        <div className="free-search-bar">
          <label className="field free-search-input">
            <span>Search local SQLite FTS5 library</span>
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search titles, extracted text, DOI, or authors..."
            />
          </label>
          <button type="submit" disabled={loadingList}>
            {loadingList ? "Searching..." : "Search"}
          </button>
          {query ? (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setQuery("");
                void loadList("");
              }}
            >
              Reset
            </button>
          ) : null}
        </div>
        {error ? <p className="message error">{error}</p> : null}
      </form>

      <div className="viewer-layout">
        <aside className="glass-card viewer-list-card">
          <div className="card-header">
            <h2>Documents ({docs.length})</h2>
          </div>
          {docs.length === 0 ? (
            <p className="hint">
              No saved documents yet. Fetch a URL in Free Search to populate
              your local library.
            </p>
          ) : (
            <div className="viewer-doc-list">
              {docs.map((item) => (
                <button
                  key={item.documentId}
                  type="button"
                  className={
                    selectedId === item.documentId
                      ? "viewer-doc-item active"
                      : "viewer-doc-item"
                  }
                  onClick={() => setSelectedId(item.documentId)}
                >
                  <span className="viewer-doc-title">{item.title}</span>
                  <span className="viewer-doc-meta">
                    {item.sourceModule} · {item.verificationStatus}
                  </span>
                </button>
              ))}
            </div>
          )}
        </aside>

        <section className="glass-card viewer-detail-card">
          {loadingDetail ? (
            <p className="hint">Loading document...</p>
          ) : !detail ? (
            <p className="hint">Select a document to inspect Split-View.</p>
          ) : (
            <>
              <div className="card-header">
                <div>
                  <h2>{detail.document.title}</h2>
                  <p className="hint">
                    <a
                      href={detail.document.canonicalUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {detail.document.canonicalUrl}
                    </a>
                  </p>
                </div>
                <span className="status-chip success">
                  {detail.document.verificationStatus}
                </span>
              </div>

              {detail.document.summary ? (
                <div className="ai-result-box">
                  <strong>AI Summary:</strong> {detail.document.summary}
                </div>
              ) : null}

              <div className="split-view-grid">
                <div className="split-pane">
                  <div className="split-pane-header">
                    <strong>Original (via HTTP)</strong>
                    {detail.artifact ? (
                      <a
                        href={getRawArtifactUrl(detail.artifact.id)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open raw ↗
                      </a>
                    ) : null}
                  </div>
                  {detail.artifact ? (
                    isPreviewableInIframe(detail.artifact.mimeType) ? (
                      <iframe
                        title={detail.document.title}
                        className="raw-preview-frame"
                        src={getRawArtifactUrl(detail.artifact.id)}
                        sandbox={
                          detail.artifact.mimeType.includes("pdf")
                            ? undefined
                            : ""
                        }
                      />
                    ) : (
                      <div className="binary-artifact-card">
                        <strong>Dataset / Binary File</strong>
                        <p className="hint">
                          Browser cannot render{" "}
                          <code>{detail.artifact.mimeType}</code> inline. The
                          immutable original is safely stored and ready for
                          training.
                        </p>
                        <div className="meta-pill-strip">
                          <span className="meta-pill">
                            Size: {formatFileSize(detail.artifact.sizeBytes)}
                          </span>
                          <span className="meta-pill mono">
                            SHA-256: {detail.artifact.sha256.slice(0, 14)}…
                          </span>
                        </div>
                        <a
                          className="download-link-btn"
                          href={getArtifactDownloadUrl(
                            detail.artifact.id,
                            buildDownloadName(
                              detail.document.title,
                              detail.artifact.rawPath,
                            ),
                          )}
                        >
                          Download File to PC ↓
                        </a>
                      </div>
                    )
                  ) : (
                    <p className="hint">No raw artifact stored.</p>
                  )}
                </div>

                <div className="split-pane">
                  <div className="split-pane-header">
                    <strong>Extracted Text</strong>
                    <div className="split-pane-controls">
                      <select
                        className="split-section-select"
                        value={selectedSectionId}
                        onChange={(event) =>
                          setSelectedSectionId(event.target.value)
                        }
                        aria-label="Document view mode"
                      >
                        <option value="clean">Clean Text</option>
                        <option value="full">Full Markdown</option>
                        {detail.sections.map((sec) => (
                          <option key={sec.sectionId} value={sec.sectionId}>
                            {sec.title} (~{sec.estimatedTokens} tok)
                          </option>
                        ))}
                      </select>
                      <CopyButton text={displayedText} label="Copy" />
                    </div>
                  </div>
                  {selectedSectionId === "clean" ? (
                    <div className="clean-text-preview split-markdown">
                      {displayedText}
                    </div>
                  ) : (
                    <pre className="markdown-preview split-markdown">
                      {displayedText}
                    </pre>
                  )}
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
