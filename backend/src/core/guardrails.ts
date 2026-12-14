import { appConfig } from "../config/env";
import type { BavaDatabase, TaskRecord } from "../storage/database";

export interface GuardrailLimits {
  maxBulkItemsAuto: number;
  maxBulkBytesAuto: number;
  maxBulkItemsHardLimit: number;
  maxBulkBytesHardLimit: number;
}

export interface BulkOperationProposal {
  module: string;
  operationType: string;
  summary: string;
  estimatedItems: number;
  estimatedBytes?: number;
  approvedTaskId?: string;
  params?: Record<string, unknown>;
}

export interface GuardrailEvaluation {
  decision: "allow" | "awaiting_approval" | "blocked";
  taskId?: string;
  reason?: string;
  limits: GuardrailLimits;
  estimatedItems: number;
  estimatedBytes: number;
}

export interface PendingApprovalItem {
  taskId: string;
  module: string;
  type: string;
  summary: string;
  reason: string;
  estimatedItems: number;
  estimatedBytes: number;
  createdAt: string;
  updatedAt: string;
  params: Record<string, unknown>;
  limits: Record<string, unknown>;
}

function parsePositiveEnvInt(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function safeJsonParse(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export class GuardrailsService {
  private readonly limits: GuardrailLimits;

  public constructor(
    private readonly database: BavaDatabase,
    customLimits?: Partial<GuardrailLimits>,
  ) {
    this.limits = {
      maxBulkItemsAuto:
        customLimits?.maxBulkItemsAuto ??
        parsePositiveEnvInt("HITL_MAX_ITEMS_AUTO", 10),
      maxBulkBytesAuto:
        customLimits?.maxBulkBytesAuto ??
        parsePositiveEnvInt("HITL_MAX_BYTES_AUTO", 100 * 1024 * 1024),
      maxBulkItemsHardLimit:
        customLimits?.maxBulkItemsHardLimit ??
        parsePositiveEnvInt("GUARDRAIL_MAX_ITEMS_HARD", 50),
      maxBulkBytesHardLimit:
        customLimits?.maxBulkBytesHardLimit ?? appConfig.maxDatasetDownloadBytes,
    };
  }

  public getLimits(): GuardrailLimits {
    return { ...this.limits };
  }

  public evaluateBulkOperation(
    proposal: BulkOperationProposal,
  ): GuardrailEvaluation {
    const estimatedItems = Math.max(0, Math.floor(proposal.estimatedItems));
    const estimatedBytes = Math.max(0, Math.floor(proposal.estimatedBytes ?? 0));

    if (estimatedItems > this.limits.maxBulkItemsHardLimit) {
      return {
        decision: "blocked",
        reason: `Requested ${estimatedItems} items exceeds hard guardrail limit (${this.limits.maxBulkItemsHardLimit}). Split into smaller batches.`,
        limits: this.getLimits(),
        estimatedItems,
        estimatedBytes,
      };
    }

    if (estimatedBytes > this.limits.maxBulkBytesHardLimit) {
      const mb = (estimatedBytes / (1024 * 1024)).toFixed(1);
      const maxMb = (this.limits.maxBulkBytesHardLimit / (1024 * 1024)).toFixed(1);
      return {
        decision: "blocked",
        reason: `Estimated size (${mb} MB) exceeds hard download guardrail (${maxMb} MB).`,
        limits: this.getLimits(),
        estimatedItems,
        estimatedBytes,
      };
    }

    // Check if the caller provided a user-approved HITL task ID
    if (proposal.approvedTaskId) {
      const existing = this.database.getTaskById(proposal.approvedTaskId);
      if (existing && existing.status === "pending") {
        const stats = safeJsonParse(existing.statsJson);
        if (stats.approvedBy === "user") {
          this.database.updateTask(existing.id, {
            status: "running",
            stats: {
              ...stats,
              resumedAt: new Date().toISOString(),
            },
          });
          return {
            decision: "allow",
            taskId: existing.id,
            limits: this.getLimits(),
            estimatedItems,
            estimatedBytes,
          };
        }
      }
    }

    const needsItemApproval = estimatedItems > this.limits.maxBulkItemsAuto;
    const needsBytesApproval = estimatedBytes > this.limits.maxBulkBytesAuto;

    if (needsItemApproval || needsBytesApproval) {
      const reasons: string[] = [];
      if (needsItemApproval) {
        reasons.push(
          `${estimatedItems} items exceeds automatic threshold (${this.limits.maxBulkItemsAuto})`,
        );
      }
      if (needsBytesApproval) {
        const mb = (estimatedBytes / (1024 * 1024)).toFixed(1);
        const maxMb = (this.limits.maxBulkBytesAuto / (1024 * 1024)).toFixed(1);
        reasons.push(
          `estimated ${mb} MB exceeds automatic threshold (${maxMb} MB)`,
        );
      }

      const reason = `Human approval (HITL) required: ${reasons.join("; ")}.`;
      const task = this.database.createTask({
        module: proposal.module,
        type: proposal.operationType,
        query: proposal.summary,
        status: "awaiting_approval",
        params: {
          ...(proposal.params ?? {}),
          estimatedItems,
          estimatedBytes,
          reason,
        },
        limits: {
          maxBulkItemsAuto: this.limits.maxBulkItemsAuto,
          maxBulkBytesAuto: this.limits.maxBulkBytesAuto,
          maxBulkItemsHardLimit: this.limits.maxBulkItemsHardLimit,
          maxBulkBytesHardLimit: this.limits.maxBulkBytesHardLimit,
        },
      });

      return {
        decision: "awaiting_approval",
        taskId: task.id,
        reason,
        limits: this.getLimits(),
        estimatedItems,
        estimatedBytes,
      };
    }

    return {
      decision: "allow",
      limits: this.getLimits(),
      estimatedItems,
      estimatedBytes,
    };
  }

  public listPendingApprovals(): PendingApprovalItem[] {
    const tasks = this.database.listTasksByStatus("awaiting_approval", 50);
    return tasks.map((task) => this.mapPendingTask(task));
  }

  public approveTask(
    taskId: string,
    note?: string,
  ): { ok: boolean; task?: TaskRecord; error?: string } {
    const task = this.database.getTaskById(taskId);
    if (!task) {
      return { ok: false, error: "Approval task not found." };
    }
    if (task.status !== "awaiting_approval") {
      return {
        ok: false,
        error: `Task is not awaiting approval (current status: ${task.status}).`,
      };
    }

    const prevStats = safeJsonParse(task.statsJson);
    this.database.updateTask(task.id, {
      status: "pending",
      stats: {
        ...prevStats,
        approvedBy: "user",
        approvedAt: new Date().toISOString(),
        ...(note ? { note } : {}),
      },
    });

    return {
      ok: true,
      task: this.database.getTaskById(task.id) ?? task,
    };
  }

  public rejectTask(
    taskId: string,
    reason?: string,
  ): { ok: boolean; task?: TaskRecord; error?: string } {
    const task = this.database.getTaskById(taskId);
    if (!task) {
      return { ok: false, error: "Approval task not found." };
    }
    if (task.status !== "awaiting_approval") {
      return {
        ok: false,
        error: `Task is not awaiting approval (current status: ${task.status}).`,
      };
    }

    const prevStats = safeJsonParse(task.statsJson);
    this.database.updateTask(task.id, {
      status: "cancelled",
      error: reason?.trim() || "Rejected by user (HITL).",
      stats: {
        ...prevStats,
        rejectedBy: "user",
        rejectedAt: new Date().toISOString(),
      },
    });

    return {
      ok: true,
      task: this.database.getTaskById(task.id) ?? task,
    };
  }

  private mapPendingTask(task: TaskRecord): PendingApprovalItem {
    const params = safeJsonParse(task.paramsJson);
    const limits = safeJsonParse(task.limitsJson);

    return {
      taskId: task.id,
      module: task.module,
      type: task.type,
      summary: task.query,
      reason:
        typeof params.reason === "string"
          ? params.reason
          : "Human approval required before proceeding.",
      estimatedItems:
        typeof params.estimatedItems === "number" ? params.estimatedItems : 0,
      estimatedBytes:
        typeof params.estimatedBytes === "number" ? params.estimatedBytes : 0,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      params,
      limits,
    };
  }
}
