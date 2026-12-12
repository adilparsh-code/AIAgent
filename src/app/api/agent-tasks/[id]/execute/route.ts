import { handleAgentTaskExecutionRequest } from "@/lib/server/agent-execution-endpoint";

/**
 * HIGH-5 — legacy compatibility alias for the hardened execution endpoint.
 *
 * This route delegates to the same execution handler as the plural route,
 * so capability/approval checks, execution limits, auditing and idempotency
 * remain identical.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleAgentTaskExecutionRequest(request, id);
}
