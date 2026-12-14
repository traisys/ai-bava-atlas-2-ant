import { writeFile } from "node:fs/promises";
import path from "node:path";

import type { AcquireMode } from "../acquisition/UniversalAcquisitionService";
import type { BavaCoreRuntime } from "../core/runtime";
import type { SciencePortalSource } from "../gateway/science/ScienceService";
import { markdownToCleanText } from "../processing";
import { resolveSafePath } from "../security/pathSafety";
import type { DocumentSection } from "../storage/fileStore";

export const MCP_PROTOCOL_VERSION = "2025-03-26";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpToolCallResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "search_local",
    description:
      "Full-text (FTS5) search across the local BavaAtlas document library. Returns lightweight metadata and snippets; use get_document_outline and get_document_section to read full content progressively.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query (keywords or phrase). Leave empty to list recent documents.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 10,
          description: "Maximum number of results to return (default 10).",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "search_scientific",
    description:
      "Search peer-reviewed scientific and medical literature across Europe PMC, PubMed, ClinicalTrials.gov, or OpenAlex.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Scientific/medical search query.",
        },
        source: {
          type: "string",
          enum: ["europepmc", "pubmed", "clinicaltrials", "openalex"],
          default: "europepmc",
          description: "Target scientific portal.",
        },
        openAccessOnly: {
          type: "boolean",
          default: true,
          description: "Restrict to Open Access articles when supported.",
        },
        fromYear: {
          type: "integer",
          description: "Minimum publication year (e.g. 2020).",
        },
        journal: {
          type: "string",
          description: "Optional journal name filter.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 30,
          default: 10,
        },
      },
      required: ["query"],
    },
  },
  {
    name: "fetch_and_extract",
    description:
      "Safely fetch a public HTTP/HTTPS web page or PDF (with SSRF protection and immutable raw storage), extract structured Markdown sections, and return the document ID + outline preview.",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public http:// or https:// URL to fetch and extract.",
        },
        mode: {
          type: "string",
          enum: ["auto", "http", "browser"],
          default: "auto",
          description: "Acquisition mode: auto (HTTP with Playwright fallback), http, or browser.",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "verify_source",
    description:
      "Verify source provenance, DOI validity, retraction status, citation count, and license via OpenAlex and Crossref. Accepts either a local documentId or a raw DOI.",
    inputSchema: {
      type: "object",
      properties: {
        documentId: {
          type: "string",
          description: "Local BavaAtlas document ID to verify and update.",
        },
        doi: {
          type: "string",
          description: "Optional explicit DOI (e.g. 10.1056/NEJMoa2032183).",
        },
      },
    },
  },
  {
    name: "get_document_outline",
    description:
      "Progressive Disclosure Step 1: Returns document metadata, verification status, and the table of contents (sections list with char/token counts) without dumping full text.",
    inputSchema: {
      type: "object",
      properties: {
        documentId: {
          type: "string",
          description: "Local BavaAtlas document ID.",
        },
      },
      required: ["documentId"],
    },
  },
  {
    name: "get_document_section",
    description:
      "Progressive Disclosure Step 2: Reads a specific section of a local document by sectionIndex (0-based) or sectionId.",
    inputSchema: {
      type: "object",
      properties: {
        documentId: {
          type: "string",
          description: "Local BavaAtlas document ID.",
        },
        sectionIndex: {
          type: "integer",
          minimum: 0,
          description: "0-based section index from get_document_outline.",
        },
        sectionId: {
          type: "string",
          description: "Optional sectionId from get_document_outline (alternative to sectionIndex).",
        },
        maxChars: {
          type: "integer",
          minimum: 200,
          maximum: 50000,
          default: 16000,
          description: "Maximum characters to return from the section.",
        },
      },
      required: ["documentId"],
    },
  },
  {
    name: "export_dataset",
    description:
      "Export selected or queried local documents into storage/exports/ as JSONL or Markdown with full provenance metadata (URL, DOI, SHA-256, license, verification status). Subject to HITL approval for large batches.",
    inputSchema: {
      type: "object",
      properties: {
        documentIds: {
          type: "array",
          items: { type: "string" },
          description: "Explicit list of local document IDs to export.",
        },
        query: {
          type: "string",
          description: "Optional FTS5 search query to select documents if documentIds is omitted.",
        },
        format: {
          type: "string",
          enum: ["jsonl", "markdown"],
          default: "jsonl",
        },
        name: {
          type: "string",
          description: "Short filename label for the exported dataset.",
        },
        approvedTaskId: {
          type: "string",
          description: "Optional HITL-approved task ID returned when a large export required confirmation.",
        },
      },
    },
  },
];

function okResult(payload: unknown): McpToolCallResult {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function errorResult(message: string, details?: Record<string, unknown>): McpToolCallResult {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify(
          {
            error: message,
            ...(details ?? {}),
          },
          null,
          2,
        ),
      },
    ],
  };
}

export class BavaMcpServer {
  public constructor(private readonly core: BavaCoreRuntime) {}

  public listTools(): McpToolDefinition[] {
    return MCP_TOOLS;
  }

  public async handleJsonRpc(
    request: JsonRpcRequest,
  ): Promise<JsonRpcResponse | null> {
    const id = request.id ?? null;

    // Notifications (no id) require no JSON-RPC response
    if (request.id === undefined && request.method.startsWith("notifications/")) {
      return null;
    }

    try {
      switch (request.method) {
        case "initialize":
          return {
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: MCP_PROTOCOL_VERSION,
              capabilities: {
                tools: {
                  listChanged: false,
                },
              },
              serverInfo: {
                name: "bava-atlas",
                version: "0.1.1",
              },
            },
          };

        case "ping":
          return {
            jsonrpc: "2.0",
            id,
            result: {},
          };

        case "tools/list":
          return {
            jsonrpc: "2.0",
            id,
            result: {
              tools: this.listTools(),
            },
          };

        case "tools/call": {
          const params = request.params ?? {};
          const toolName =
            typeof params.name === "string" ? params.name.trim() : "";
          const args =
            params.arguments && typeof params.arguments === "object"
              ? (params.arguments as Record<string, unknown>)
              : {};

          if (!toolName) {
            return {
              jsonrpc: "2.0",
              id,
              error: {
                code: -32602,
                message: "Missing tool name in tools/call.",
              },
            };
          }

          const toolResult = await this.callTool(toolName, args);
          return {
            jsonrpc: "2.0",
            id,
            result: toolResult,
          };
        }

        default:
          return {
            jsonrpc: "2.0",
            id,
            error: {
              code: -32601,
              message: `Method not found: ${request.method}`,
            },
          };
      }
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : "Internal MCP error",
        },
      };
    }
  }

  public async callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<McpToolCallResult> {
    try {
      switch (name) {
        case "search_local":
          return this.toolSearchLocal(args);
        case "search_scientific":
          return await this.toolSearchScientific(args);
        case "fetch_and_extract":
          return await this.toolFetchAndExtract(args);
        case "verify_source":
          return await this.toolVerifySource(args);
        case "get_document_outline":
          return await this.toolGetDocumentOutline(args);
        case "get_document_section":
          return await this.toolGetDocumentSection(args);
        case "export_dataset":
          return await this.toolExportDataset(args);
        default:
          return errorResult(`Unknown MCP tool: ${name}`);
      }
    } catch (err) {
      return errorResult(
        err instanceof Error ? err.message : `Tool ${name} failed.`,
      );
    }
  }

  private toolSearchLocal(args: Record<string, unknown>): McpToolCallResult {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    const limitRaw =
      typeof args.limit === "number" ? Math.floor(args.limit) : 10;
    const limit = Math.max(1, Math.min(50, limitRaw));

    if (!query) {
      const recent = this.core.database.listDocuments(limit);
      return okResult({
        mode: "recent",
        total: recent.length,
        items: recent.map((doc) => ({
          documentId: doc.id,
          title: doc.title,
          url: doc.url,
          doi: doc.doi,
          sourceModule: doc.sourceModule,
          verificationStatus: doc.verificationStatus,
          sectionsCount: doc.sectionsCount,
          createdAt: doc.createdAt,
        })),
      });
    }

    const hits = this.core.database.searchLocalDocuments(query, limit);
    return okResult({
      mode: "fts",
      query,
      total: hits.length,
      items: hits,
    });
  }

  private async toolSearchScientific(
    args: Record<string, unknown>,
  ): Promise<McpToolCallResult> {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    if (!query) {
      return errorResult("query is required for search_scientific.");
    }

    const sourceRaw =
      typeof args.source === "string" ? args.source.trim().toLowerCase() : "europepmc";
    const source: SciencePortalSource =
      sourceRaw === "pubmed" ||
      sourceRaw === "clinicaltrials" ||
      sourceRaw === "openalex"
        ? sourceRaw
        : "europepmc";

    const limitRaw =
      typeof args.limit === "number" ? Math.floor(args.limit) : 10;
    const limit = Math.max(1, Math.min(30, limitRaw));

    const result = await this.core.science.searchArticles({
      source,
      query,
      openAccessOnly: args.openAccessOnly !== false,
      fromYear: typeof args.fromYear === "number" ? args.fromYear : undefined,
      journal: typeof args.journal === "string" ? args.journal.trim() || undefined : undefined,
      limit,
    });

    return okResult({
      source,
      query,
      totalHits: result.hitCount,
      returned: result.items.length,
      items: result.items.map((item) => ({
        id: item.id,
        title: item.title,
        doi: item.doi,
        pmid: item.pmid,
        pmcid: item.pmcid,
        journal: item.journal,
        pubYear: item.pubYear,
        isOpenAccess: item.isOpenAccess,
        citedByCount: item.citedByCount,
        url: item.url,
        abstractPreview: item.abstract.slice(0, 400),
      })),
    });
  }

  private async toolFetchAndExtract(
    args: Record<string, unknown>,
  ): Promise<McpToolCallResult> {
    const url = typeof args.url === "string" ? args.url.trim() : "";
    if (!url) {
      return errorResult("url is required for fetch_and_extract.");
    }

    const modeRaw = typeof args.mode === "string" ? args.mode : "auto";
    const mode: AcquireMode =
      modeRaw === "http" || modeRaw === "browser" ? modeRaw : "auto";

    const result = await this.core.acquisition.acquireUrl({
      url,
      mode,
      sourceModule: "mcp",
    });

    // Progressive Disclosure: return metadata + outline only, not the entire document text
    return okResult({
      documentId: result.document.id,
      title: result.document.title,
      url: result.document.url,
      doi: result.document.doi,
      contentType: result.artifact.mimeType,
      sha256: result.artifact.sha256,
      verificationStatus: result.document.verificationStatus,
      sectionsCount: result.sections.length,
      outline: result.sections.map((section, index) => ({
        index,
        sectionId: section.sectionId,
        title: section.title,
        level: section.level,
        charCount: section.charCount,
        estimatedTokens: section.estimatedTokens,
      })),
      hint: "Use get_document_section with documentId and sectionIndex to read specific sections.",
    });
  }

  private async toolVerifySource(
    args: Record<string, unknown>,
  ): Promise<McpToolCallResult> {
    const documentId =
      typeof args.documentId === "string" ? args.documentId.trim() : "";
    let doi = typeof args.doi === "string" ? args.doi.trim() : "";

    let doc = null;
    if (documentId) {
      doc = this.core.database.getDocumentById(documentId);
      if (!doc) {
        return errorResult(`Document not found: ${documentId}`);
      }
      if (!doi && doc.doi) {
        doi = doc.doi;
      }
    }

    if (!doi) {
      return okResult({
        documentId: doc?.id ?? null,
        doi: null,
        status: doc?.verificationStatus ?? "unverified",
        reason: "No DOI provided or associated with this document.",
      });
    }

    const verification = await this.core.verification.verifyDoi(doi);

    if (doc) {
      this.core.database.updateDocumentVerificationStatus(
        doc.id,
        verification.status,
        verification.license,
      );
      for (const check of verification.checks) {
        this.core.database.addVerification({
          documentId: doc.id,
          level: check.level,
          tool: check.tool,
          verdict: check.verdict,
          details: check.details,
        });
      }
    }

    return okResult({
      documentId: doc?.id ?? null,
      ...verification,
    });
  }

  private async loadDocumentSections(
    documentId: string,
  ): Promise<{
    sections: DocumentSection[];
    markdown: string;
  }> {
    const artifacts = this.core.database.listDocumentArtifacts(documentId);
    const primary = artifacts[0];
    let sections: DocumentSection[] = [];
    let markdown = "";

    if (primary?.sectionsPath) {
      try {
        const raw = (
          await this.core.fileStore.readSafeFile(primary.sectionsPath)
        ).toString("utf8");
        sections = JSON.parse(raw) as DocumentSection[];
      } catch {
        sections = [];
      }
    }

    if (primary?.extractedPath) {
      try {
        markdown = (
          await this.core.fileStore.readSafeFile(primary.extractedPath)
        ).toString("utf8");
      } catch {
        markdown = "";
      }
    }

    if (sections.length === 0 && markdown) {
      sections = [
        {
          sectionId: "sec-0",
          title: "Full Document",
          level: 1,
          charCount: markdown.length,
          estimatedTokens: Math.ceil(markdown.length / 4),
          content: markdown,
        },
      ];
    }

    return { sections, markdown };
  }

  private async toolGetDocumentOutline(
    args: Record<string, unknown>,
  ): Promise<McpToolCallResult> {
    const documentId =
      typeof args.documentId === "string" ? args.documentId.trim() : "";
    if (!documentId) {
      return errorResult("documentId is required for get_document_outline.");
    }

    const doc = this.core.database.getDocumentById(documentId);
    if (!doc) {
      return errorResult(`Document not found: ${documentId}`);
    }

    const artifacts = this.core.database.listDocumentArtifacts(documentId);
    const verifications =
      this.core.database.listDocumentVerifications(documentId);
    const { sections } = await this.loadDocumentSections(documentId);

    return okResult({
      documentId: doc.id,
      title: doc.title,
      url: doc.url,
      doi: doc.doi,
      sourceModule: doc.sourceModule,
      verificationStatus: doc.verificationStatus,
      license: doc.license,
      summary: doc.summary,
      createdAt: doc.createdAt,
      primaryArtifact: artifacts[0]
        ? {
            id: artifacts[0].id,
            mimeType: artifacts[0].mimeType,
            sizeBytes: artifacts[0].sizeBytes,
            sha256: artifacts[0].sha256,
          }
        : null,
      verificationsCount: verifications.length,
      totalSections: sections.length,
      outline: sections.map((sec, index) => ({
        index,
        sectionId: sec.sectionId,
        title: sec.title,
        level: sec.level,
        charCount: sec.charCount,
        estimatedTokens: sec.estimatedTokens,
      })),
    });
  }

  private async toolGetDocumentSection(
    args: Record<string, unknown>,
  ): Promise<McpToolCallResult> {
    const documentId =
      typeof args.documentId === "string" ? args.documentId.trim() : "";
    if (!documentId) {
      return errorResult("documentId is required for get_document_section.");
    }

    const doc = this.core.database.getDocumentById(documentId);
    if (!doc) {
      return errorResult(`Document not found: ${documentId}`);
    }

    const { sections } = await this.loadDocumentSections(documentId);
    if (sections.length === 0) {
      return errorResult("Document has no extracted sections available.");
    }

    const requestedId =
      typeof args.sectionId === "string" ? args.sectionId.trim() : "";
    let index =
      typeof args.sectionIndex === "number" ? Math.floor(args.sectionIndex) : -1;

    if (requestedId) {
      index = sections.findIndex((s) => s.sectionId === requestedId);
    } else if (index < 0) {
      index = 0;
    }

    if (index < 0 || index >= sections.length) {
      return errorResult(
        `Section not found. Valid sectionIndex range is 0..${sections.length - 1}.`,
      );
    }

    const maxCharsRaw =
      typeof args.maxChars === "number" ? Math.floor(args.maxChars) : 16_000;
    const maxChars = Math.max(200, Math.min(50_000, maxCharsRaw));

    const section = sections[index];
    const truncated = section.content.length > maxChars;
    const content = truncated
      ? `${section.content.slice(0, maxChars)}\n\n[Truncated at ${maxChars} chars]`
      : section.content;

    return okResult({
      documentId: doc.id,
      documentTitle: doc.title,
      sectionIndex: index,
      totalSections: sections.length,
      sectionId: section.sectionId,
      title: section.title,
      level: section.level,
      charCount: section.charCount,
      estimatedTokens: section.estimatedTokens,
      truncated,
      content,
      navigation: {
        prevIndex: index > 0 ? index - 1 : null,
        nextIndex: index + 1 < sections.length ? index + 1 : null,
      },
    });
  }

  private async toolExportDataset(
    args: Record<string, unknown>,
  ): Promise<McpToolCallResult> {
    const rawIds = Array.isArray(args.documentIds)
      ? args.documentIds.filter(
          (item): item is string => typeof item === "string" && item.trim().length > 0,
        )
      : [];
    const query = typeof args.query === "string" ? args.query.trim() : "";
    const format = args.format === "markdown" ? "markdown" : "jsonl";
    const approvedTaskId =
      typeof args.approvedTaskId === "string"
        ? args.approvedTaskId.trim()
        : undefined;

    let documentIds = [...new Set(rawIds)];
    if (documentIds.length === 0 && query) {
      const hits = this.core.database.searchLocalDocuments(query, 50);
      documentIds = hits.map((h) => h.documentId);
    }
    if (documentIds.length === 0) {
      const recent = this.core.database.listDocuments(10);
      documentIds = recent.map((d) => d.id);
    }

    if (documentIds.length === 0) {
      return errorResult("No documents available to export.");
    }

    // Guardrails & HITL check for bulk dataset export
    const guardrail = this.core.guardrails.evaluateBulkOperation({
      module: "mcp",
      operationType: "export_dataset",
      summary: `Export ${documentIds.length} documents (${format})`,
      estimatedItems: documentIds.length,
      approvedTaskId,
      params: {
        documentIdsCount: documentIds.length,
        format,
        query: query || null,
      },
    });

    if (guardrail.decision === "blocked") {
      return errorResult(guardrail.reason ?? "Blocked by guardrails.", {
        decision: "blocked",
        limits: guardrail.limits,
      });
    }

    if (guardrail.decision === "awaiting_approval") {
      return okResult({
        status: "awaiting_approval",
        taskId: guardrail.taskId,
        reason: guardrail.reason,
        estimatedItems: guardrail.estimatedItems,
        instructions:
          "Approve this task in BavaAtlas Desktop (Tasks & Logs -> Pending Approvals) or POST /api/core/approvals/:taskId/approve, then re-run export_dataset with approvedTaskId.",
      });
    }

    const safeName = (
      typeof args.name === "string" && args.name.trim()
        ? args.name.trim()
        : query || "bava_atlas_export"
    )
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "bava_atlas_export";

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const ext = format === "markdown" ? "md" : "jsonl";
    const relativeExportPath = path.posix.join(
      "exports",
      `${safeName}_${timestamp}.${ext}`,
    );
    const absoluteExportPath = resolveSafePath(
      this.core.fileStore.rootDir,
      relativeExportPath,
    );

    await this.core.fileStore.ensureDirectories();

    const records: Array<Record<string, unknown>> = [];
    for (const docId of documentIds) {
      const doc = this.core.database.getDocumentById(docId);
      if (!doc) {
        continue;
      }
      const artifacts = this.core.database.listDocumentArtifacts(docId);
      const primary = artifacts[0];
      const { markdown } = await this.loadDocumentSections(docId);

      records.push({
        documentId: doc.id,
        title: doc.title,
        url: doc.url,
        doi: doc.doi,
        sourceModule: doc.sourceModule,
        verificationStatus: doc.verificationStatus,
        license: doc.license,
        sha256: primary?.sha256 ?? null,
        createdAt: doc.createdAt,
        text: markdownToCleanText(markdown),
        markdown,
      });
    }

    const outputContent =
      format === "jsonl"
        ? records.map((r) => JSON.stringify(r)).join("\n") + "\n"
        : records
            .map(
              (r) =>
                `# ${String(r.title)}\n\n- Source: ${String(r.url)}\n- DOI: ${String(r.doi ?? "n/a")}\n- Verification: ${String(r.verificationStatus)}\n- SHA-256: ${String(r.sha256 ?? "n/a")}\n\n${String(r.markdown)}\n\n---\n`,
            )
            .join("\n");

    await writeFile(absoluteExportPath, outputContent, "utf8");

    if (guardrail.taskId) {
      this.core.database.updateTask(guardrail.taskId, {
        status: "completed",
        stats: {
          exportedCount: records.length,
          relativeExportPath,
          bytes: Buffer.byteLength(outputContent, "utf8"),
        },
      });
    }

    return okResult({
      exported: true,
      format,
      documentsCount: records.length,
      relativePath: relativeExportPath,
      absolutePath: absoluteExportPath,
      sizeBytes: Buffer.byteLength(outputContent, "utf8"),
    });
  }
}
