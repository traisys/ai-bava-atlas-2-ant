import { FormEvent, useEffect, useState } from "react";

import {
  defaultJobsCzCategoryLocation,
  jobsCzCategories,
  maxJobsCzPages,
} from "../../../../shared/config/jobsCz";
import { getApiBaseUrl } from "../../api/config";
import type {
  CollectMeta,
  CollectResponse,
  DetailExtractionItem,
  DetailExtractionResponse,
  Job,
  SearchHistoryResponse,
} from "../../types";
import { downloadTextFile } from "../../utils/downloadTextFile";
import CategorySearchFields, {
  type CategorySearchForm,
} from "./CategorySearchFields";
import JobsCollectionSummary from "./JobsCollectionSummary";
import { createJobsCsv } from "./jobsCsv";
import { createJobsCsvFileName } from "./jobsCsvFileName";
import JobsResultsPagination, {
  defaultRowsPerPage,
} from "./JobsResultsPagination";

const jobsModes = [
  { id: "keyword", label: "Keyword search" },
  { id: "category", label: "Category search" },
  { id: "manualUrl", label: "Manual URLs" },
] as const;

type JobsMode = (typeof jobsModes)[number]["id"];

const defaultKeyword = "";
const defaultLocation = "Praha";
const defaultRadius = "0";
const maxDetailExtractionJobs = 20;

function createDetailPreview(value: string, maxLength = 300): string {
  if (value.length <= maxLength) {
    return value;
  }

  return `${value.slice(0, maxLength).trimEnd()}...`;
}

function isSupportedManualUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function formatTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");

  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ]
    .join("-")
    .concat(` ${pad(date.getHours())}:${pad(date.getMinutes())}`);
}

interface ExtractedDetailItem extends DetailExtractionItem {
  source: string;
}

type PreparedManualUrlJobs =
  | {
      urls: string[];
      processedUrls: string[];
    }
  | {
      error: string;
    };

export default function JobsCzModule(): JSX.Element {
  const apiBaseUrl = getApiBaseUrl();

  const [jobsMode, setJobsMode] = useState<JobsMode>("keyword");
  const [categorySearch, setCategorySearch] = useState<CategorySearchForm>({
    categoryIds: [],
    location: defaultJobsCzCategoryLocation,
    radius: "0",
    mode: "all",
    maxPages: "3",
  });
  const [keyword, setKeyword] = useState(defaultKeyword);
  const [location, setLocation] = useState(defaultLocation);
  const [radius, setRadius] = useState(defaultRadius);
  const [manualUrls, setManualUrls] = useState<string[]>([""]);
  const [items, setItems] = useState<Job[]>([]);
  const [resultsPage, setResultsPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(defaultRowsPerPage);
  const [source, setSource] = useState("");
  const [total, setTotal] = useState(0);
  const [meta, setMeta] = useState<CollectMeta | null>(null);
  const [csvFileName, setCsvFileName] = useState("");
  const [searchHistory, setSearchHistory] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [extractingDetails, setExtractingDetails] = useState(false);
  const [error, setError] = useState("");
  const [detailsError, setDetailsError] = useState("");
  const [selectedJobUrls, setSelectedJobUrls] = useState<string[]>([]);
  const [detailItems, setDetailItems] = useState<ExtractedDetailItem[]>([]);
  const [lastProcessedUrls, setLastProcessedUrls] = useState<string[]>([]);

  const selectedJobUrlSet = new Set(selectedJobUrls);
  const selectedJobs = items.filter((item) => selectedJobUrlSet.has(item.url));
  const selectedCount = selectedJobs.length;
  const allSelected = items.length > 0 && selectedCount === items.length;
  const tooManySelected = selectedCount > maxDetailExtractionJobs;
  const hasDetailItems = detailItems.length > 0;
  const isPrimaryActionLoading =
    jobsMode === "manualUrl" ? extractingDetails : loading;
  const pageCount = Math.max(1, Math.ceil(items.length / rowsPerPage));
  const page = Math.min(resultsPage, pageCount);
  const startIndex = (page - 1) * rowsPerPage;
  const pageItems = items.slice(startIndex, startIndex + rowsPerPage);

  useEffect(() => {
    void loadSearchHistory();
  }, []);

  const loadSearchHistory = async () => {
    try {
      const response = await fetch(`${apiBaseUrl}/api/search-history`);

      if (!response.ok) {
        return;
      }

      const data = (await response.json()) as SearchHistoryResponse;
      setSearchHistory(data.items);
    } catch {
      // Keep autocomplete optional if the history endpoint is unavailable.
    }
  };

  const saveSearchKeyword = async (value: string) => {
    try {
      const response = await fetch(`${apiBaseUrl}/api/search-history`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          keyword: value,
        }),
      });

      if (!response.ok) {
        return;
      }

      const data = (await response.json()) as SearchHistoryResponse;
      setSearchHistory(data.items);
    } catch {
      // Keep collection successful even if history persistence fails.
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (jobsMode === "manualUrl") {
      setDetailsError("");
      const preparedManualJobs = prepareManualUrlJobs();

      if ("error" in preparedManualJobs) {
        setError(preparedManualJobs.error);
        return;
      }

      setError("");
      await extractManualUrls(
        preparedManualJobs.urls,
        preparedManualJobs.processedUrls,
      );
      return;
    }

    if (jobsMode === "keyword" && keyword.trim() === "") {
      setError("Please enter a search keyword.");
      return;
    }

    if (jobsMode === "category" && categorySearch.categoryIds.length === 0) {
      setError("Select at least one category.");
      return;
    }

    setLoading(true);
    setError("");
    setDetailsError("");

    const requestBody =
      jobsMode === "category"
        ? {
            categorySearch: {
              ...categorySearch,
              radius:
                categorySearch.location === "all"
                  ? 0
                  : Number(categorySearch.radius),
              maxPages:
                categorySearch.mode === "limited"
                  ? Number(categorySearch.maxPages)
                  : undefined,
            },
          }
        : {
            searchParams: {
              keyword,
              location,
              radius: radius.trim() === "" ? 0 : Number(radius),
            },
          };

    try {
      const response = await fetch(`${apiBaseUrl}/api/collect`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      });

      const data = await response.json();

      if (!response.ok) {
        const errorData = data as { error?: string; message?: string };
        if (jobsMode === "category") {
          const message = errorData.message ?? "Request failed";
          setError(
            meta ? `${message} Previous collection results are shown.` : message,
          );
          return;
        }
        setItems([]);
        setSource("");
        setTotal(0);
        setMeta(null);
        setSelectedJobUrls([]);
        setDetailItems([]);
        setLastProcessedUrls([]);
        setError(errorData.message ?? "Request failed");
        return;
      }

      const successData = data as CollectResponse;
      const queryNames =
        jobsMode === "category"
          ? jobsCzCategories
              .filter(({ id }) => categorySearch.categoryIds.includes(id))
              .map(({ name }) => name)
          : [keyword];
      setCsvFileName(createJobsCsvFileName(queryNames));
      setItems(successData.items);
      setResultsPage(1);
      setSource(successData.source);
      setTotal(successData.total);
      setMeta(successData.meta);
      setSelectedJobUrls([]);
      setDetailItems([]);
      setLastProcessedUrls([]);

      if (jobsMode === "keyword") {
        await saveSearchKeyword(keyword);
      }
    } catch {
      if (jobsMode === "category") {
        const message = "Unable to receive category results from the backend.";
        setError(
          meta ? `${message} Previous collection results are shown.` : message,
        );
        return;
      }
      setItems([]);
      setSource("");
      setTotal(0);
      setMeta(null);
      setSelectedJobUrls([]);
      setDetailItems([]);
      setLastProcessedUrls([]);
      setError("Unable to connect to the backend.");
    } finally {
      setLoading(false);
    }
  };

  const toggleJobSelection = (jobUrl: string) => {
    setSelectedJobUrls((currentSelection) =>
      currentSelection.includes(jobUrl)
        ? currentSelection.filter((item) => item !== jobUrl)
        : [...currentSelection, jobUrl],
    );
  };

  const handleSelectAllJobs = () => {
    setSelectedJobUrls(items.map((item) => item.url));
  };

  const handleClearSelectedJobs = () => {
    setSelectedJobUrls([]);
  };

  const handleExtractSelectedDetails = async () => {
    if (selectedJobs.length === 0) {
      return;
    }

    if (selectedJobs.length > maxDetailExtractionJobs) {
      setDetailsError(
        `You can extract details for up to ${maxDetailExtractionJobs} jobs at a time.`,
      );
      return;
    }

    await extractSelectedDetails([...selectedJobs]);
  };

  const extractSelectedDetails = async (requestJobs: Job[]) => {
    setExtractingDetails(true);
    setDetailsError("");
    setDetailItems([]);

    try {
      const response = await fetch(`${apiBaseUrl}/api/extract-details`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jobs: requestJobs,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        const errorData = data as { error?: string; message?: string };
        setDetailsError(errorData.message ?? "Detail extraction failed");
        return;
      }

      const successData = data as DetailExtractionResponse;
      const sourceByUrl = new Map(
        requestJobs.map((job) => [job.url, job.source] as const),
      );

      setDetailItems(
        successData.items.map((item) => ({
          ...item,
          source: item.source ?? sourceByUrl.get(item.originalUrl) ?? "jobs.cz",
        })),
      );
    } catch {
      setDetailsError(
        "Unable to connect to the backend for detail extraction.",
      );
    } finally {
      setExtractingDetails(false);
    }
  };

  const extractManualUrls = async (
    urls: string[],
    processedUrlsSnapshot: string[],
  ) => {
    setExtractingDetails(true);
    setDetailsError("");
    setDetailItems([]);

    try {
      const response = await fetch(`${apiBaseUrl}/api/extract-manual-urls`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          urls,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        const errorData = data as { error?: string; message?: string };
        setDetailsError(errorData.message ?? "Manual URL extraction failed");
        return;
      }

      const successData = data as DetailExtractionResponse;

      setLastProcessedUrls(processedUrlsSnapshot);
      setDetailItems(
        successData.items.map((item) => ({
          ...item,
          source: item.source ?? "manual-url",
        })),
      );
    } catch {
      setDetailsError(
        "Unable to connect to the backend for manual URL extraction.",
      );
    } finally {
      setExtractingDetails(false);
    }
  };

  const prepareManualUrlJobs = (): PreparedManualUrlJobs => {
    const normalizedInputs = manualUrls.map((value) => value.trim());
    const nonEmptyInputs = normalizedInputs
      .map((value, index) => ({
        value,
        index,
      }))
      .filter((item) => item.value !== "");

    if (nonEmptyInputs.length === 0) {
      return { error: "Enter at least one URL to extract details." } as const;
    }

    for (const item of nonEmptyInputs) {
      if (!isSupportedManualUrl(item.value)) {
        return {
          error: `URL ${item.index + 1} must start with http:// or https://.`,
        } as const;
      }
    }

    const uniqueUrls: string[] = [];
    const seenUrls = new Set<string>();

    for (const item of nonEmptyInputs) {
      if (!seenUrls.has(item.value)) {
        seenUrls.add(item.value);
        uniqueUrls.push(item.value);
      }
    }

    if (uniqueUrls.length > maxDetailExtractionJobs) {
      return {
        error: `You can extract details for up to ${maxDetailExtractionJobs} unique URLs at a time.`,
      } as const;
    }

    return {
      urls: uniqueUrls,
      processedUrls: uniqueUrls,
    } as const;
  };

  const handleManualUrlChange = (index: number, value: string) => {
    setManualUrls((currentUrls) =>
      currentUrls.map((item, itemIndex) => (itemIndex === index ? value : item)),
    );
  };

  const handleAddManualUrl = () => {
    setManualUrls((currentUrls) =>
      currentUrls.length >= maxDetailExtractionJobs
        ? currentUrls
        : [...currentUrls, ""],
    );
  };

  const handleRemoveManualUrl = (index: number) => {
    setManualUrls((currentUrls) =>
      currentUrls.length === 1
        ? currentUrls
        : currentUrls.filter((_, itemIndex) => itemIndex !== index),
    );
  };

  const handleExportCsv = () => {
    if (!meta && items.length === 0) {
      return;
    }

    const blob = new Blob([createJobsCsv(items, source || "jobs.cz", meta)], {
      type: "text/csv;charset=utf-8;",
    });
    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = downloadUrl;
    link.download = csvFileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(downloadUrl);
  };

  const handleClearResults = () => {
    setItems([]);
    setResultsPage(1);
    setSource("");
    setTotal(0);
    setMeta(null);
    setSelectedJobUrls([]);
    setDetailItems([]);
    setLastProcessedUrls([]);
    setError("");
    setDetailsError("");
  };

  const handleDownloadDetailsTxt = () => {
    if (!hasDetailItems) {
      return;
    }

    const successCount = detailItems.filter(
      (item) => item.status === "success",
    ).length;
    const errorCount = detailItems.length - successCount;
    const sections = [
      "============================================================",
      "BAVAATLAS JOBS.CZ DETAILS EXPORT",
      "================================",
      "",
      "Generated at:",
      formatTimestamp(new Date()),
      "",
      "Total selected:",
      String(detailItems.length),
      "",
      "Successfully extracted:",
      String(successCount),
      "",
      "Errors:",
      String(errorCount),
      "",
      ...detailItems.flatMap((item, index) => [
        "============================================================",
        `POSITION ${index + 1}`,
        "==========",
        "",
        "Title:",
        item.title,
        "",
        "Company:",
        item.company,
        "",
        "Location:",
        item.location,
        "",
        "Source:",
        item.source,
        "",
        "Original URL:",
        item.originalUrl,
        "",
        "Final URL:",
        item.finalUrl,
        "",
        "Status:",
        item.status.toUpperCase(),
        "",
        "Error:",
        item.error ?? "",
        "",
        "---",
        "",
        "## FULL PAGE TEXT",
        "",
        item.detailText || "*",
        "",
      ]),
    ];

    downloadTextFile(sections.join("\n"), "bava-atlas-job-details.txt");
  };

  const handleDownloadProcessedUrlsTxt = () => {
    if (lastProcessedUrls.length === 0) {
      return;
    }

    downloadTextFile(
      lastProcessedUrls.join("\n"),
      "bava-atlas-processed-urls.txt",
    );
  };

  return (
    <div className="module-stack">
      <form className="glass-card collect-form" onSubmit={handleSubmit}>
        <div className="card-header">
          <div
            className="segmented-control"
            role="group"
            aria-label="Jobs.cz search mode"
          >
            {jobsModes.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                className={
                  jobsMode === id ? "segment-button active" : "segment-button"
                }
                aria-pressed={jobsMode === id}
                onClick={() => {
                  setJobsMode(id);
                  setError("");
                  setDetailsError("");
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {items.length > 0 ? (
            <div className="inline-stats">
              <span className="stat-pill">Found: {total}</span>
              {selectedCount > 0 ? (
                <span className="stat-pill accent">
                  Selected: {selectedCount}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        {jobsMode === "category" ? (
          <CategorySearchFields
            value={categorySearch}
            onChange={setCategorySearch}
            disabled={loading}
          />
        ) : jobsMode === "keyword" ? (
          <div className="field-grid">
            <label className="field">
              <span>Keyword</span>
              <input
                type="text"
                list="search-history"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="e.g. AI, Tester, Systémový analytik..."
              />
            </label>

            <datalist id="search-history">
              {searchHistory.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>

            <label className="field">
              <span>Location</span>
              <input
                type="text"
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                placeholder="Praha"
              />
            </label>

            <label className="field">
              <span>Radius (km)</span>
              <input
                type="number"
                min="0"
                value={radius}
                onChange={(event) => setRadius(event.target.value)}
                placeholder="0"
              />
            </label>
          </div>
        ) : (
          <div className="manual-urls-block">
            <div className="url-input-list">
              {manualUrls.map((urlValue, index) => (
                <div className="url-input-row" key={`manual-url-${index}`}>
                  <label className="field url-input-field">
                    <span>{`URL ${index + 1}`}</span>
                    <input
                      type="url"
                      value={urlValue}
                      onChange={(event) =>
                        handleManualUrlChange(index, event.target.value)
                      }
                      placeholder="https://www.jobs.cz/rpd/..."
                      disabled={extractingDetails}
                    />
                  </label>

                  {manualUrls.length > 1 ? (
                    <button
                      type="button"
                      className="secondary compact-button"
                      onClick={() => handleRemoveManualUrl(index)}
                      disabled={extractingDetails}
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
              ))}
            </div>

            <div className="manual-urls-actions">
              <button
                type="button"
                className="secondary"
                onClick={handleAddManualUrl}
                disabled={
                  extractingDetails ||
                  manualUrls.length >= maxDetailExtractionJobs
                }
              >
                + Add another URL
              </button>
              <p className="hint">
                Only http:// and https:// URLs are accepted. Duplicates are
                removed automatically (up to {maxDetailExtractionJobs} URLs).
              </p>
            </div>
          </div>
        )}

        <div className="collect-form-footer">
          <button
            type="submit"
            disabled={
              loading ||
              extractingDetails ||
              (jobsMode === "category" &&
                categorySearch.categoryIds.length === 0)
            }
          >
            {isPrimaryActionLoading
              ? jobsMode === "manualUrl"
                ? "Extracting..."
                : "Collecting..."
              : jobsMode === "manualUrl"
                ? "Extract URL details"
                : jobsMode === "category"
                  ? "Collect selected categories"
                  : "Collect all results"}
          </button>

          {meta || items.length > 0 ? (
            <div className="collect-form-actions">
              <button
                type="button"
                className="secondary"
                onClick={handleClearResults}
              >
                Clear list
              </button>
              <button type="button" onClick={handleExportCsv}>
                Export CSV
              </button>
            </div>
          ) : null}
        </div>
      </form>

      {error ? <p className="message error">{error}</p> : null}
      {!meta?.categorySearch && meta?.stoppedBy === "safety_max_pages" ? (
        <p className="message warning">
          Collection stopped because the safety limit of {maxJobsCzPages} pages
          was reached.
        </p>
      ) : null}
      {!meta?.categorySearch && meta?.stoppedBy === "captcha_or_block" ? (
        <p className="message warning">
          Jobs.cz returned CAPTCHA/block page. Partial results are available.
          Try again later or reduce request size.
        </p>
      ) : null}

      <section className="glass-card results">
        <div className="results-header">
          <div>
            <h2>Collected Vacancies</h2>
            <p className="hint">
              Source: {source || "jobs.cz"} · Total: {total}
            </p>
            {meta ? <JobsCollectionSummary meta={meta} total={total} /> : null}
          </div>
        </div>

        {items.length > 0 ? (
          <div className="selection-toolbar">
            <div className="selection-toolbar-main">
              <span className="selection-count">Selected: {selectedCount}</span>
              <button
                type="button"
                className="secondary"
                onClick={handleSelectAllJobs}
                disabled={allSelected}
              >
                Select all
              </button>
              <button
                type="button"
                className="secondary"
                onClick={handleClearSelectedJobs}
                disabled={selectedCount === 0}
              >
                Clear selection
              </button>
              <button
                type="button"
                onClick={handleExtractSelectedDetails}
                disabled={
                  loading ||
                  extractingDetails ||
                  selectedCount === 0 ||
                  tooManySelected
                }
              >
                Extract selected details
              </button>
            </div>

            <JobsResultsPagination
              page={page}
              pageCount={pageCount}
              rowsPerPage={rowsPerPage}
              startIndex={startIndex}
              total={items.length}
              onPageChange={setResultsPage}
              onRowsPerPageChange={(rows) => {
                setRowsPerPage(rows);
                setResultsPage(1);
              }}
            />
          </div>
        ) : null}

        {tooManySelected ? (
          <p className="message warning">
            Select no more than {maxDetailExtractionJobs} jobs per extraction
            run.
          </p>
        ) : null}
        {extractingDetails ? (
          <p className="message info">Extracting job details...</p>
        ) : null}
        {detailsError ? <p className="message error">{detailsError}</p> : null}

        <div className="results-table-shell">
          <table aria-label="Job results">
            <thead>
              <tr>
                <th className="col-checkbox">Select</th>
                <th scope="col" className="col-num">
                  No.
                </th>
                <th>Title</th>
                <th>Company</th>
                <th>Location</th>
                <th>Page</th>
                <th>Source</th>
                <th>Category</th>
                <th>Link</th>
              </tr>
            </thead>
            <tbody>
              {items.length > 0 ? (
                pageItems.map((item, index) => {
                  const isSelected = selectedJobUrlSet.has(item.url);

                  return (
                    <tr
                      key={item.url}
                      className={isSelected ? "row-selected" : undefined}
                    >
                      <td>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleJobSelection(item.url)}
                          aria-label={`Select ${item.title}`}
                        />
                      </td>
                      <td>{startIndex + index + 1}</td>
                      <td className="cell-strong">{item.title}</td>
                      <td>{item.company}</td>
                      <td>{item.location}</td>
                      <td>{item.page}</td>
                      <td>
                        <span className="tag-chip">{item.source}</span>
                      </td>
                      <td>{item.categories?.join(", ") ?? "—"}</td>
                      <td>
                        <a href={item.url} target="_blank" rel="noreferrer">
                          Open ↗
                        </a>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={9} className="empty-cell">
                    No vacancies collected yet. Run a keyword or category search
                    above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {items.length > 0 ? (
          <div className="table-footer-pagination">
            <JobsResultsPagination
              page={page}
              pageCount={pageCount}
              rowsPerPage={rowsPerPage}
              startIndex={startIndex}
              total={items.length}
              onPageChange={setResultsPage}
              onRowsPerPageChange={(rows) => {
                setRowsPerPage(rows);
                setResultsPage(1);
              }}
            />
          </div>
        ) : null}
      </section>

      <section className="glass-card results">
        <div className="results-header">
          <div>
            <h2>Extracted Details</h2>
            <p className="hint">Total extracted: {detailItems.length}</p>
          </div>
          {hasDetailItems && !extractingDetails ? (
            <div className="card-actions">
              <button type="button" onClick={handleDownloadDetailsTxt}>
                Download Details TXT
              </button>
              {lastProcessedUrls.length > 0 ? (
                <button
                  type="button"
                  className="secondary"
                  onClick={handleDownloadProcessedUrlsTxt}
                >
                  Download Processed URLs TXT
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="results-table-shell">
          <table>
            <thead>
              <tr>
                <th>Title</th>
                <th>Company</th>
                <th>Status</th>
                <th>Final URL</th>
                <th>Preview</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {detailItems.length > 0 ? (
                detailItems.map((item) => (
                  <tr
                    key={`${item.originalUrl}-${item.status}-${item.finalUrl}`}
                  >
                    <td className="cell-strong">{item.title}</td>
                    <td>{item.company}</td>
                    <td>
                      <span
                        className={
                          item.status === "success"
                            ? "status-chip success"
                            : "status-chip error"
                        }
                      >
                        {item.status}
                      </span>
                    </td>
                    <td className="url-cell">
                      {item.finalUrl ? (
                        <a
                          href={item.finalUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {item.finalUrl}
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="detail-preview">
                      {item.detailText
                        ? createDetailPreview(item.detailText)
                        : "—"}
                    </td>
                    <td>
                      {item.error ? (
                        <>
                          {item.error}
                          {item.errorCode ? ` (${item.errorCode})` : ""}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="empty-cell">
                    No extracted details yet. Select rows above or use Manual
                    URLs mode.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
