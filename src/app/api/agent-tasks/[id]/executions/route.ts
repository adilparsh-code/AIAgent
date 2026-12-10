import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/authz";
import { apiError } from "@/lib/api-error";
import { handleAgentTaskExecutionRequest } from "@/lib/server/agent-execution-endpoint";
import { isAgentExecutionStatus } from "@/lib/execution-contract";

/**
 * Execute an AgentTask through the provider-independent orchestrator.
 * Ownership and permissions remain resolved from the local session/database.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleAgentTaskExecutionRequest(request, id);
}

/** List persisted executions for one task (owner-scoped). */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const user = await requireUser();
    if (typeof id !== "string" || id.length === 0 || id.length > 64) {
      return NextResponse.json({ error: "Invalid task id" }, { status: 400 });
    }
    const url = new URL(request.url);
    const statusParam = url.searchParams.get("status");
    if (statusParam !== null && !isAgentExecutionStatus(statusParam)) {
      return NextResponse.json({ error: "Invalid status filter" }, { status: 400 });
    }
    const limitParam = Number(url.searchParams.get("limit") || 20);
    const limit = Number.isFinite(limitParam) ? Math.min(Math.max(Math.floor(limitParam), 1), 100) : 20;

    const { listExecutionsForTask, getExecutionById } = await import("@/lib/server/execution-repository");
    const { getAgentTask } = await import("@/lib/server/agent-task-repository");
    const task = await getAgentTask(id, user.id);
    if (!task) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const executions = await listExecutionsForTask(id, user.id, limit);
    const filtered = statusParam ? executions.filter((row) => row.status === statusParam) : executions;
    return NextResponse.json({
      taskId: id,
      executions: filtered.map((row) => ({
        id: row.id,
        version: row.version,
        taskId: row.taskId,
        ownerId: row.ownerId,
        opportunityId: row.opportunityId,
        experimentId: row.experimentId,
        integration: row.integration,
        action: row.action,
        capability: row.capability,
        approvalStatus: row.approvalStatus,
        idempotencyKey: row.idempotencyKey,
        status: row.status,
        mode: row.mode,
        dryRun: row.dryRun,
        retryCount: row.retryCount,
        maxAttempts: row.maxAttempts,
        startedAt: row.startedAt?.toISOString() ?? null,
        completedAt: row.completedAt?.toISOString() ?? null,
        durationMs: row.durationMs,
        result: row.result ?? null,
        error: row.error,
        dataClass: row.dataClass,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
      latest: executions.length > 0 ? (await getExecutionById(executions[0].id, user.id))?.id ?? null : null,
    });
  } catch (error) {
    return apiError(error, "Failed to load executions");
  }
}
