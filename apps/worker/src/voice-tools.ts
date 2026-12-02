import type { PaperclipClient } from "@clippy-voice/paperclip-client";

export const readToolNames = ["get_connection_status", "list_agents", "get_agent", "list_open_issues", "get_issue_status", "list_blocked_or_stalled_work", "list_routines", "get_recent_activity"] as const;
export const writeToolNames = ["create_issue", "assign_issue", "comment_on_issue", "wake_agent", "invoke_agent_heartbeat", "run_routine", "retry_issue", "pause_agent", "resume_agent"] as const;
export type ReadToolName = typeof readToolNames[number];
export type WriteToolName = typeof writeToolNames[number];
export type ToolName = ReadToolName | WriteToolName;
const forbidden = new Set(["delete_issue", "terminate_agent", "rotate_key", "change_permissions", "delete_agent", "cancel_subscription"]);

export function isWriteTool(name: string): name is WriteToolName {
  return (writeToolNames as readonly string[]).includes(name);
}
export function isReadTool(name: string): name is ReadToolName {
  return (readToolNames as readonly string[]).includes(name);
}
export function assertAllowedTool(name: string): asserts name is ToolName {
  if (forbidden.has(name) || (!isReadTool(name) && !isWriteTool(name))) throw new Error(`Unsupported or forbidden voice tool: ${name}`);
}

export async function executeReadTool(client: PaperclipClient, companyId: string, name: ReadToolName, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case "get_connection_status": return client.health();
    case "list_agents": return client.listAgents(companyId);
    case "get_agent": return client.getAgent(companyId, String(args.agentRef ?? args.agentId ?? ""));
    case "list_open_issues": return client.listIssues(companyId, { status: String(args.status ?? "todo,in_progress"), limit: Number(args.limit ?? 10) });
    case "get_issue_status": return client.getIssue(String(args.issueId ?? ""));
    case "list_blocked_or_stalled_work": return client.listIssues(companyId, { displayStatus: "blocked", limit: Number(args.limit ?? 10) });
    case "list_routines": return client.listRoutines(companyId);
    case "get_recent_activity": return client.listActivity(companyId, Number(args.limit ?? 10));
  }
}

export async function executeWriteTool(client: PaperclipClient, companyId: string, name: WriteToolName, payload: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case "create_issue": return client.createIssue(companyId, payload as never);
    case "assign_issue": return client.updateIssue(String(payload.issueId), { assigneeAgentId: String(payload.assigneeAgentId) });
    case "comment_on_issue": return client.addIssueComment(String(payload.issueId), { body: String(payload.body) });
    case "wake_agent": return client.wakeAgent(String(payload.agentId), { reason: String(payload.reason ?? "Requested by voice"), source: "on_demand", triggerDetail: "manual" });
    case "invoke_agent_heartbeat": return client.invokeAgentHeartbeat(String(payload.agentId));
    case "run_routine": return client.runRoutine(String(payload.routineId));
    case "retry_issue": {
      const issue = await client.getIssue(String(payload.issueId));
      const interruption = issue.interruption as Record<string, unknown> | undefined;
      const observedRunId = interruption?.observedRunId ?? issue.latestRunId ?? null;
      return client.retryIssue(String(payload.issueId), { idempotencyKey: crypto.randomUUID(), observedRunId: observedRunId == null ? null : String(observedRunId) });
    }
    case "pause_agent": return client.pauseAgent(String(payload.agentId));
    case "resume_agent": return client.resumeAgent(String(payload.agentId));
  }
}

export function validateWritePayload(name: WriteToolName, payload: Record<string, unknown>): string[] {
  const missing: string[] = [];
  const need = (field: string) => { if (!payload[field] || typeof payload[field] !== "string") missing.push(field); };
  if (name === "create_issue") need("title");
  if (name === "assign_issue") { need("issueId"); need("assigneeAgentId"); }
  if (name === "comment_on_issue") { need("issueId"); need("body"); }
  if (name === "wake_agent" || name === "invoke_agent_heartbeat" || name === "pause_agent" || name === "resume_agent") need("agentId");
  if (name === "run_routine") need("routineId");
  if (name === "retry_issue") need("issueId");
  return missing;
}
