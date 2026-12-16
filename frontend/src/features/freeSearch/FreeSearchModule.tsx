import { FormEvent, useEffect, useState } from "react";

import {
  acquireUrl,
  processDocumentWithAi,
  triageLinksWithAi,
  type AcquireMode,
  type AcquireResponseDto,
  type AiProcessResponseDto,
  type LinkTriageDecisionDto,
} from "../../api/coreApi";
import CopyButton from "../../components/CopyButton";
import { downloadTextFile } from "../../utils/downloadTextFile";

interface FreeSearchModuleProps {
  initialUrl?: string | null;
  onOpenInViewer: (documentId: string) => void;
  onDocumentSaved?: () => void;
}

type ResultViewTab = "cleanText" | "markdown" | "sections" | "links";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function FreeSearchModule({
  initialUrl,
  onOpenInViewer,
  onDocumentSaved,
}: FreeSearchModuleProps): JSX.Element {
  const [url, setUrl] = useState(initialUrl ?? "");

  useEffect(() => {
    if (initialUrl && initialUrl.trim()) {
      setUrl(initialUrl.trim());
    }
  }, [initialUrl]);
  const [mode, setMode] = useState<AcquireMode>("auto");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<AcquireResponseDto | null>(null);
  const [resultTab, setResultTab] = useState<ResultViewTab>("cleanText");

  const [aiGoal, setAiGoal] = useState("");
  const [processingAi, setProcessingAi] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiResult, setAiResult] = useState<AiProcessResponseDto | null>(null);

  const [triagingLinks, setTriagingLinks] = useState(false);
  const [linkDecisions, setLinkDecisions] = useState<
    Record<string, LinkTriageDecisionDto>
  >({});

  const runAcquire = async (targetUrl: string) => {
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      setError("Enter a valid http:// or https:// URL.");
      return;
    }

    setLoading(true);
    setError("");
    setAiError("");
    setAiResult(null);
    setLinkDecisions({});

    try {
      const data = await acquireUrl(trimmed, mode);
      setResult(data);
      setResultTab("cleanText");
      onDocumentSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch URL.");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await runAcquire(url);
  };

  const handleAiProcess = async () => {
    if (!result) return;
    setProcessingAi(true);
    setAiError("");

    try {
      const processed = await processDocumentWithAi(
        result.document.id,
        aiGoal.trim() ||
          "Summarize this document, extract key facts, and evaluate usefulness for a knowledge dataset.",
      );
      setAiResult(processed);
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : "AI Connector request failed.",
      );
    } finally {
      setProcessingAi(false);
    }
  };

  const handleTriageLinks = async () => {
    if (!result || result.links.length === 0) return;
    setTriagingLinks(true);
    setAiError("");

    try {
      const decisions = await triageLinksWithAi(
        aiGoal.trim() ||
          "Identify which links contain valuable primary articles, documentation, or downloadable datasets.",
        result.links.slice(0, 30),
      );
      const map: Record<string, LinkTriageDecisionDto> = {};
      for (const decision of decisions) {
        map[decision.url] = decision;
      }
      setLinkDecisions(map);
      setResultTab("links");
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : "AI link triage failed.",
      );
    } finally {
      setTriagingLinks(false);
    }
  };

  return (
    <div className="module-stack">
      <form className="glass-card compact-card" onSubmit={handleSubmit}>
        <div className="free-search-bar">
          <label className="field free-search-input">
            <span>Target URL</span>
            <input
              type="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://example.com/article-or-paper.pdf"
              disabled={loading}
              required
            />
          </label>

          <label className="field free-search-mode">
            <span>Fetch mode</span>
            <select
              value={mode}
              onChange={(event) => setMode(event.target.value as AcquireMode)}
              disabled={loading}
            >
              <option value="auto">Auto (HTTP → Browser)</option>
              <option value="http">Fast HTTP only</option>
              <option value="browser">Browser (Playwright)</option>
            </select>
          </label>

          <button type="submit" disabled={loading}>
            {loading ? "Fetching..." : "Fetch & Extract"}
          </button>
        </div>

        {error ? <p className="message error">{error}</p> : null}
      </form>

      {result ? (
        <section className="glass-card compact-card">
          <div className="result-compact-header">
            <div className="result-compact-title">
              <h2>{result.document.title}</h2>
              <a
                className="hint"
                href={result.document.canonicalUrl}
                target="_blank"
                rel="noreferrer"
              >
                {result.document.canonicalUrl}
              </a>
            </div>
            <div className="card-actions">
              <button
                type="button"
                className="secondary compact-btn"
                onClick={() =>
                  downloadTextFile(
                    result.markdown,
                    `${result.document.id.slice(0, 8)}.md`,
                  )
                }
              >
                Download MD
              </button>
              <button
                type="button"
                className="compact-btn"
                onClick={() => onOpenInViewer(result.document.id)}
              >
                Document Viewer →
              </button>
            </div>
          </div>

          <div className="meta-pill-strip" aria-label="Extraction metadata">
            <span className="meta-pill">
              <strong>{result.fetcher.toUpperCase()}</strong> · {result.extractor}
            </span>
            <span className="meta-pill">
              {formatBytes(result.artifact.sizeBytes)}
            </span>
            <span className="meta-pill">
              {result.sections.length} sec · {result.links.length} links
            </span>
            <span className="meta-pill">
              {(result.durationMs / 1000).toFixed(2)} s
            </span>
            {result.cleaningStats && result.cleaningStats.reductionPercent > 0 ? (
              <span
                className="meta-pill"
                title={`Removed ${result.cleaningStats.removedNoiseLines} noise lines, ${result.cleaningStats.removedDuplicateLines} duplicates, ${result.cleaningStats.filteredLinksCount} noisy links`}
              >
                Cleaned -{result.cleaningStats.reductionPercent}%
              </span>
            ) : null}
            {result.cleaningStats && result.cleaningStats.filteredLinksCount > 0 ? (
              <span className="meta-pill">
                Filtered {result.cleaningStats.filteredLinksCount} noise links
              </span>
            ) : null}
            {result.cleaningStats?.qualityFlag === "suspected_block" ? (
              <span className="status-chip warning">Suspected block</span>
            ) : result.cleaningStats?.qualityFlag === "low_text" ? (
              <span className="status-chip warning">Low text</span>
            ) : null}
            <span className="meta-pill mono">
              {result.artifact.sha256.slice(0, 12)}…
            </span>
          </div>

          <div className="ai-compact-bar">
            <input
              type="text"
              className="ai-goal-inline"
              aria-label="AI Connector goal"
              value={aiGoal}
              onChange={(event) => setAiGoal(event.target.value)}
              placeholder="AI goal (optional): e.g. summarize key findings or filter links for dataset..."
              disabled={processingAi || triagingLinks}
            />
            <button
              type="button"
              className="compact-btn"
              onClick={() => void handleAiProcess()}
              disabled={processingAi || triagingLinks}
            >
              {processingAi ? "Processing..." : "Process with AI"}
            </button>
            {result.links.length > 0 ? (
              <button
                type="button"
                className="secondary compact-btn"
                onClick={() => void handleTriageLinks()}
                disabled={processingAi || triagingLinks}
              >
                {triagingLinks ? "Triaging..." : "Triage Links"}
              </button>
            ) : null}
          </div>

          {aiError ? <p className="message warning">{aiError}</p> : null}

          {aiResult ? (
            <div className="ai-result-box">
              <div className="card-header">
                <h3>AI Connector Summary</h3>
                <div className="card-actions">
                  <span className="status-chip success">
                    Relevance: {Math.round(aiResult.relevanceScore * 100)}%
                  </span>
                  <CopyButton
                    text={[
                      aiResult.summary,
                      ...(aiResult.keyPoints.length > 0
                        ? ["", ...aiResult.keyPoints.map((p) => `- ${p}`)]
                        : []),
                    ].join("\n")}
                    label="Copy Summary"
                  />
                </div>
              </div>
              <p>{aiResult.summary}</p>
              {aiResult.keyPoints.length > 0 ? (
                <ul className="placeholder-list">
                  {aiResult.keyPoints.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
              ) : null}
              {aiResult.topics.length > 0 ? (
                <div className="inline-stats">
                  {aiResult.topics.map((topic) => (
                    <span className="tag-chip" key={topic}>
                      {topic}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="result-tabs-row">
            <div className="segmented-control" role="group">
              <button
                type="button"
                className={
                  resultTab === "cleanText"
                    ? "segment-button active"
                    : "segment-button"
                }
                onClick={() => setResultTab("cleanText")}
              >
                Clean Text
              </button>
              <button
                type="button"
                className={
                  resultTab === "markdown"
                    ? "segment-button active"
                    : "segment-button"
                }
                onClick={() => setResultTab("markdown")}
              >
                Markdown
              </button>
              <button
                type="button"
                className={
                  resultTab === "sections"
                    ? "segment-button active"
                    : "segment-button"
                }
                onClick={() => setResultTab("sections")}
              >
                Sections ({result.sections.length})
              </button>
              <button
                type="button"
                className={
                  resultTab === "links"
                    ? "segment-button active"
                    : "segment-button"
                }
                onClick={() => setResultTab("links")}
              >
                Page Links ({result.links.length})
              </button>
            </div>

            {resultTab === "cleanText" || resultTab === "markdown" ? (
              <CopyButton
                text={
                  resultTab === "cleanText"
                    ? (result.cleanText ?? result.markdown)
                    : result.markdown
                }
                label={resultTab === "cleanText" ? "Copy Text" : "Copy Markdown"}
              />
            ) : null}
          </div>

          {resultTab === "cleanText" ? (
            <div className="clean-text-preview">
              {result.cleanText ?? result.markdown}
            </div>
          ) : resultTab === "markdown" ? (
            <pre className="markdown-preview">{result.markdown}</pre>
          ) : resultTab === "sections" ? (
            <div className="sections-list">
              {result.sections.map((sec) => (
                <details className="section-accordion" key={sec.sectionId}>
                  <summary>
                    <strong>{sec.title}</strong>
                    <span className="hint">
                      {sec.charCount} chars · ~{sec.estimatedTokens} tokens
                    </span>
                  </summary>
                  <pre className="markdown-preview compact">
                    {sec.content || "(empty)"}
                  </pre>
                </details>
              ))}
            </div>
          ) : (
            <div className="results-table-shell">
              <table>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Title</th>
                    <th>URL</th>
                    <th>AI Triage</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {result.links.length > 0 ? (
                    result.links.map((link) => {
                      const decision = linkDecisions[link.url];
                      return (
                        <tr key={link.url}>
                          <td>
                            <span className="tag-chip">
                              {link.kind ?? "page"}
                            </span>
                          </td>
                          <td className="cell-strong">{link.title}</td>
                          <td className="url-cell">
                            <a
                              href={link.url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {link.url}
                            </a>
                          </td>
                          <td>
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
                                  ? `Keep (${Math.round(decision.score * 100)}%)`
                                  : "Skip"}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="secondary compact-btn"
                              disabled={loading}
                              onClick={() => {
                                setUrl(link.url);
                                void runAcquire(link.url);
                              }}
                            >
                              Fetch
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={5} className="empty-cell">
                        No outbound HTTP/HTTPS links detected on this page.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
