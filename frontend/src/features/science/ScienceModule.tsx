import { FormEvent, useRef, useState } from "react";

import type { LinkTriageDecisionDto } from "../../api/coreApi";
import { streamSaveFile } from "../../utils/streamSaveFile";
import {
  getScienceExportZipUrl,
  searchScienceArticles,
  triageScienceArticles,
  verifyScienceDois,
  type DoiVerificationDto,
  type ScienceArticleDto,
  type SciencePortalSource,
} from "./scienceApi";

interface ScienceModuleProps {
  onDocumentsSaved?: () => void;
}

const SCIENCE_PORTALS: Array<{
  id: SciencePortalSource;
  label: string;
  supportsJournal: boolean;
  supportsOa: boolean;
}> = [
  {
    id: "europepmc",
    label: "Europe PMC (Open Full Texts)",
    supportsJournal: true,
    supportsOa: true,
  },
  {
    id: "pubmed",
    label: "PubMed (NCBI)",
    supportsJournal: true,
    supportsOa: true,
  },
  {
    id: "clinicaltrials",
    label: "ClinicalTrials.gov (Trials)",
    supportsJournal: false,
    supportsOa: false,
  },
  {
    id: "openalex",
    label: "OpenAlex (Global Index)",
    supportsJournal: false,
    supportsOa: true,
  },
];

const FEATURED_JOURNALS = [
  { value: "", label: "All journals" },
  { value: "Diabetes Care", label: "Diabetes Care" },
  { value: "Diabetologia", label: "Diabetologia" },
  { value: "Diabetes", label: "Diabetes" },
  {
    value: "American Journal of Clinical Nutrition",
    label: "Am J Clinical Nutrition",
  },
  { value: "Clinical Nutrition", label: "Clinical Nutrition" },
] as const;

const QUICK_QUERIES = [
  "type 2 diabetes metformin",
  "type 2 diabetes HbA1c nutrition",
  "gestational diabetes clinical trial",
  "insulin resistance SGLT2",
] as const;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function ScienceModule({
  onDocumentsSaved,
}: ScienceModuleProps): JSX.Element {
  const [source, setSource] = useState<SciencePortalSource>("europepmc");
  const [query, setQuery] = useState("type 2 diabetes metformin");
  const [openAccessOnly, setOpenAccessOnly] = useState(true);
  const [fromYear, setFromYear] = useState("2020");
  const [journal, setJournal] = useState("");
  const [limit, setLimit] = useState(20);

  const activePortal =
    SCIENCE_PORTALS.find((p) => p.id === source) ?? SCIENCE_PORTALS[0];

  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [hitCount, setHitCount] = useState(0);
  const [articles, setArticles] = useState<ScienceArticleDto[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [verifying, setVerifying] = useState(false);
  const [verifyMap, setVerifyMap] = useState<Record<string, DoiVerificationDto>>(
    {},
  );

  const [aiGoal, setAiGoal] = useState("");
  const [triaging, setTriaging] = useState(false);
  const [triageError, setTriageError] = useState("");
  const [triageMap, setTriageMap] = useState<
    Record<string, LinkTriageDecisionDto>
  >({});

  const [exporting, setExporting] = useState(false);
  const [exportBytes, setExportBytes] = useState(0);
  const [exportNotice, setExportNotice] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const selectedSet = new Set(selectedIds);
  const selectedArticles = articles.filter((a) => selectedSet.has(a.id));

  const runSearch = async (targetQuery: string) => {
    const trimmed = targetQuery.trim();
    if (!trimmed) {
      setError("Enter a medical or scientific topic.");
      return;
    }

    setSearching(true);
    setError("");
    setTriageError("");
    setExportNotice("");
    setVerifyMap({});
    setTriageMap({});
    setSelectedIds([]);
    setExpandedId(null);

    try {
      const parsedYear = Number.parseInt(fromYear, 10);
      const data = await searchScienceArticles({
        source,
        query: trimmed,
        openAccessOnly,
        fromYear: Number.isFinite(parsedYear) ? parsedYear : undefined,
        journal: activePortal.supportsJournal ? journal || undefined : undefined,
        limit,
      });
      setArticles(data.items);
      setHitCount(data.hitCount);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to search Europe PMC.",
      );
    } finally {
      setSearching(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await runSearch(query);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSelectAll = () => {
    // Skip articles already known to be retracted
    setSelectedIds(
      articles
        .filter((a) => !(a.doi && verifyMap[a.doi]?.isRetracted))
        .slice(0, 30)
        .map((a) => a.id),
    );
  };

  const handleVerifySelectedOrAll = async () => {
    const pool = selectedArticles.length > 0 ? selectedArticles : articles;
    const dois = Array.from(
      new Set(pool.map((a) => a.doi).filter((d): d is string => Boolean(d))),
    );
    if (dois.length === 0) {
      setError("No DOIs found in the selected articles to verify.");
      return;
    }

    setVerifying(true);
    setError("");
    try {
      const results = await verifyScienceDois(dois);
      const nextMap: Record<string, DoiVerificationDto> = { ...verifyMap };
      for (const item of results) {
        nextMap[item.doi] = item;
      }
      setVerifyMap(nextMap);

      // Automatically uncheck any article discovered to be retracted
      setSelectedIds((prev) =>
        prev.filter((id) => {
          const art = articles.find((a) => a.id === id);
          return !(art?.doi && nextMap[art.doi]?.isRetracted);
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "DOI verification failed.");
    } finally {
      setVerifying(false);
    }
  };

  const handleAiTriage = async () => {
    if (articles.length === 0) return;
    setTriaging(true);
    setTriageError("");

    try {
      const decisions = await triageScienceArticles(
        aiGoal.trim() ||
          `Select the strongest peer-reviewed clinical studies for training a medical assistant on: ${query}.`,
        articles,
      );
      const nextMap: Record<string, LinkTriageDecisionDto> = {};
      for (const d of decisions) {
        nextMap[d.url] = d;
      }
      setTriageMap(nextMap);

      // Auto-select recommended articles
      const recommendedIds = articles
        .filter((a) => nextMap[a.url]?.keep)
        .slice(0, 30)
        .map((a) => a.id);
      if (recommendedIds.length > 0) {
        setSelectedIds(recommendedIds);
      }
    } catch (err) {
      setTriageError(
        err instanceof Error ? err.message : "AI Connector triage failed.",
      );
    } finally {
      setTriaging(false);
    }
  };

  const handleExportCorpusZip = async () => {
    if (selectedArticles.length === 0) {
      setError("Select at least one article to export.");
      return;
    }

    setExporting(true);
    setExportBytes(0);
    setError("");
    setExportNotice("");

    const controller = new AbortController();
    abortRef.current = controller;

    const safeLabel =
      query
        .trim()
        .replace(/[^a-zA-Z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 40) || "medical_corpus";

    try {
      const res = await streamSaveFile({
        url: getScienceExportZipUrl(),
        suggestedName: `bava_science_${safeLabel}.zip`,
        method: "POST",
        contentType: "application/json",
        body: JSON.stringify({
          query,
          articles: selectedArticles,
          skipRetracted: true,
        }),
        signal: controller.signal,
        onProgress: (bytes) => setExportBytes(bytes),
      });

      if (res.status === "saved") {
        setExportNotice(
          `Saved "${res.filename}" (${formatSize(res.bytesWritten)}) — includes clean .txt/.md articles, INDEX.json, and corpus.jsonl. All articles are also indexed in Document Viewer.`,
        );
        onDocumentsSaved?.();
      } else {
        setExportNotice("Corpus export cancelled.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Corpus export failed.");
    } finally {
      abortRef.current = null;
      setExporting(false);
    }
  };

  return (
    <div className="module-stack">
      <form className="glass-card compact-card" onSubmit={handleSubmit}>
        <div className="free-search-bar">
          <label className="field hf-select-field">
            <span>Portal / Source</span>
            <select
              value={source}
              onChange={(event) => {
                setSource(event.target.value as SciencePortalSource);
                setError("");
              }}
              disabled={searching}
            >
              {SCIENCE_PORTALS.map((portal) => (
                <option key={portal.id} value={portal.id}>
                  {portal.label}
                </option>
              ))}
            </select>
          </label>

          <label className="field free-search-input">
            <span>Medical / scientific topic (no key required)</span>
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="e.g. type 2 diabetes metformin, clinical nutrition, HbA1c..."
              disabled={searching}
            />
          </label>

          {activePortal.supportsJournal ? (
            <label className="field hf-select-field">
              <span>Journal filter</span>
              <select
                value={journal}
                onChange={(event) => setJournal(event.target.value)}
                disabled={searching}
              >
                {FEATURED_JOURNALS.map((j) => (
                  <option key={j.label} value={j.value}>
                    {j.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <label className="field hf-limit-field">
            <span>From year</span>
            <input
              type="number"
              min="1990"
              max="2026"
              value={fromYear}
              onChange={(event) => setFromYear(event.target.value)}
              disabled={searching}
            />
          </label>

          <label className="field hf-limit-field">
            <span>Limit</span>
            <select
              value={limit}
              onChange={(event) => setLimit(Number(event.target.value))}
              disabled={searching}
            >
              <option value={15}>15</option>
              <option value={20}>20</option>
              <option value={30}>30</option>
            </select>
          </label>

          <button type="submit" disabled={searching}>
            {searching ? "Searching..." : "Search"}
          </button>
        </div>

        <div className="meta-pill-strip">
          {activePortal.supportsOa ? (
            <label className="inline-checkbox-label">
              <input
                type="checkbox"
                checked={openAccessOnly}
                onChange={(event) => setOpenAccessOnly(event.target.checked)}
                disabled={searching}
              />
              <span>Open Access only</span>
            </label>
          ) : null}

          <span className="hint">· Quick:</span>
          {QUICK_QUERIES.map((q) => (
            <button
              key={q}
              type="button"
              className="secondary compact-btn"
              disabled={searching}
              onClick={() => {
                setQuery(q);
                void runSearch(q);
              }}
            >
              {q}
            </button>
          ))}
        </div>

        {articles.length > 0 ? (
          <div className="ai-compact-bar">
            <input
              type="text"
              className="ai-goal-inline"
              aria-label="AI triage goal for scientific articles"
              value={aiGoal}
              onChange={(event) => setAiGoal(event.target.value)}
              placeholder="AI triage goal (optional): e.g. pick clinical trials & guidelines on T2D management..."
              disabled={triaging}
            />
            <button
              type="button"
              className="secondary compact-btn"
              onClick={() => void handleAiTriage()}
              disabled={triaging}
            >
              {triaging ? "Triaging..." : "Select Best with AI"}
            </button>
          </div>
        ) : null}

        {error ? <p className="message error">{error}</p> : null}
        {triageError ? <p className="message warning">{triageError}</p> : null}
        {exportNotice ? <p className="message info">{exportNotice}</p> : null}
      </form>

      {articles.length > 0 ? (
        <section className="glass-card compact-card">
          <div className="selection-toolbar">
            <div className="selection-toolbar-main">
              <span className="selection-count">
                Selected: {selectedArticles.length} / {articles.length} (total
                hits: {hitCount.toLocaleString()})
              </span>
              <button
                type="button"
                className="secondary compact-btn"
                onClick={handleSelectAll}
              >
                Select all
              </button>
              <button
                type="button"
                className="secondary compact-btn"
                disabled={selectedIds.length === 0}
                onClick={() => setSelectedIds([])}
              >
                Clear
              </button>
              <button
                type="button"
                className="secondary compact-btn"
                disabled={verifying}
                onClick={() => void handleVerifySelectedOrAll()}
              >
                {verifying ? "Verifying DOIs..." : "Verify DOI & Retractions"}
              </button>
            </div>

            <div className="card-actions">
              {exporting ? (
                <button
                  type="button"
                  className="secondary compact-btn"
                  onClick={() => abortRef.current?.abort()}
                >
                  Cancel ({formatSize(exportBytes)})
                </button>
              ) : null}
              <button
                type="button"
                disabled={exporting || selectedArticles.length === 0}
                onClick={() => void handleExportCorpusZip()}
              >
                {exporting
                  ? `Building Corpus ZIP... (${formatSize(exportBytes)})`
                  : `Export Corpus ZIP (${selectedArticles.length}) ↓`}
              </button>
            </div>
          </div>

          <div className="results-table-shell">
            <table aria-label="Scientific articles">
              <thead>
                <tr>
                  <th className="col-checkbox">Select</th>
                  <th>Year</th>
                  <th>Article &amp; Journal</th>
                  <th>Text</th>
                  <th>DOI Verification</th>
                  <th>AI</th>
                </tr>
              </thead>
              <tbody>
                {articles.map((art) => {
                  const isSelected = selectedSet.has(art.id);
                  const verification = art.doi ? verifyMap[art.doi] : undefined;
                  const triage = triageMap[art.url];
                  const isExpanded = expandedId === art.id;

                  return (
                    <tr
                      key={art.id}
                      className={isSelected ? "row-selected" : undefined}
                    >
                      <td>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={Boolean(verification?.isRetracted)}
                          onChange={() => toggleSelect(art.id)}
                          aria-label={`Select ${art.title}`}
                        />
                      </td>
                      <td>{art.pubYear || "—"}</td>
                      <td>
                        <div className="science-title-cell">
                          <a
                            href={art.url}
                            target="_blank"
                            rel="noreferrer"
                            className="cell-strong"
                          >
                            {art.title}
                          </a>
                          <span className="hint">
                            {art.journal}
                            {art.authors.length > 0
                              ? ` · ${art.authors.slice(0, 3).join(", ")}${art.authors.length > 3 ? " et al." : ""}`
                              : ""}
                            {art.citedByCount > 0
                              ? ` · Cited: ${art.citedByCount}`
                              : ""}
                          </span>
                          {art.abstract ? (
                            <button
                              type="button"
                              className="inline-text-toggle"
                              onClick={() =>
                                setExpandedId(isExpanded ? null : art.id)
                              }
                            >
                              {isExpanded ? "Hide abstract ▲" : "Show abstract ▼"}
                            </button>
                          ) : null}
                          {isExpanded && art.abstract ? (
                            <p className="science-abstract">{art.abstract}</p>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <span
                          className={
                            art.hasFullTextXml
                              ? "status-chip success"
                              : "status-chip muted"
                          }
                        >
                          {art.hasFullTextXml ? "Full XML" : "Abstract"}
                        </span>
                      </td>
                      <td>
                        {verification ? (
                          <span
                            className={
                              verification.isRetracted
                                ? "status-chip error"
                                : verification.status === "verified"
                                  ? "status-chip success"
                                  : "status-chip warning"
                            }
                            title={verification.reason}
                          >
                            {verification.isRetracted
                              ? "RETRACTED"
                              : verification.status}
                          </span>
                        ) : art.doi ? (
                          <span className="hint">{art.doi}</span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        {triage ? (
                          <span
                            className={
                              triage.keep
                                ? "status-chip success"
                                : "status-chip muted"
                            }
                            title={triage.reason}
                          >
                            {triage.keep
                              ? `Keep ${Math.round(triage.score * 100)}%`
                              : "Skip"}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
