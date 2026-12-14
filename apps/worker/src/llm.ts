export interface LlmMessage { role: "system" | "user" | "assistant" | "tool"; content: string; tool_call_id?: string; name?: string }
export interface LlmToolCall { id: string; name: string; arguments: Record<string, unknown> }
export type LlmResult = { type: "message"; content: string } | { type: "tool_calls"; calls: LlmToolCall[] };


type ToolParameters = { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties: boolean };
function params(properties: Record<string, unknown>, required: string[] = []): ToolParameters {
  return { type: "object", properties, required, additionalProperties: false };
}
const stringField = (description: string) => ({ type: "string", description });
export const voiceToolDefinitions = [
  { function: { name: "get_connection_status", description: "Check Paperclip connectivity and health", parameters: params({}) } },
  { function: { name: "list_agents", description: "List Paperclip agents in the connected company", parameters: params({}) } },
  { function: { name: "get_agent", description: "Get one Paperclip agent by id or shortname", parameters: params({ agentRef: stringField("Agent id or company-unique shortname") }, ["agentRef"]) } },
  { function: { name: "list_open_issues", description: "List open Paperclip issues", parameters: params({ limit: { type: "number", description: "Maximum issues, default 10" } }) } },
  { function: { name: "get_issue_status", description: "Get the status of one Paperclip issue", parameters: params({ issueId: stringField("Issue UUID or human identifier") }, ["issueId"]) } },
  { function: { name: "list_blocked_or_stalled_work", description: "List blocked or stalled Paperclip issues", parameters: params({ limit: { type: "number", description: "Maximum issues, default 10" } }) } },
  { function: { name: "list_routines", description: "List Paperclip routines", parameters: params({}) } },
  { function: { name: "get_recent_activity", description: "Get recent Paperclip activity", parameters: params({ limit: { type: "number", description: "Maximum activity rows, default 10" } }) } },
  { function: { name: "create_issue", description: "Prepare creating a Paperclip issue; requires voice confirmation", parameters: params({ title: stringField("Issue title"), description: stringField("Issue description"), assigneeAgentId: stringField("Optional assignee agent id"), priority: stringField("Optional priority") }, ["title"]) } },
  { function: { name: "assign_issue", description: "Prepare assigning a Paperclip issue; requires voice confirmation", parameters: params({ issueId: stringField("Issue UUID or identifier"), assigneeAgentId: stringField("Assignee agent id") }, ["issueId", "assigneeAgentId"]) } },
  { function: { name: "comment_on_issue", description: "Prepare commenting on a Paperclip issue; requires voice confirmation", parameters: params({ issueId: stringField("Issue UUID or identifier"), body: stringField("Comment text") }, ["issueId", "body"]) } },
  { function: { name: "wake_agent", description: "Prepare waking a Paperclip agent; requires voice confirmation", parameters: params({ agentId: stringField("Agent id"), reason: stringField("Reason for waking") }, ["agentId"]) } },
  { function: { name: "invoke_agent_heartbeat", description: "Prepare invoking an agent heartbeat; requires voice confirmation", parameters: params({ agentId: stringField("Agent id") }, ["agentId"]) } },
  { function: { name: "run_routine", description: "Prepare running a Paperclip routine; requires voice confirmation", parameters: params({ routineId: stringField("Routine id") }, ["routineId"]) } },
  { function: { name: "retry_issue", description: "Prepare retrying a Paperclip issue; requires voice confirmation", parameters: params({ issueId: stringField("Issue UUID or identifier"), reason: stringField("Retry reason") }, ["issueId"]) } },
  { function: { name: "pause_agent", description: "Prepare pausing a Paperclip agent; requires voice confirmation", parameters: params({ agentId: stringField("Agent id") }, ["agentId"]) } },
  { function: { name: "resume_agent", description: "Prepare resuming a Paperclip agent; requires voice confirmation", parameters: params({ agentId: stringField("Agent id") }, ["agentId"]) } },
] as const;

export interface LlmEnvironment {
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  OPENAI_MODEL?: string;
  OPENROUTER_API_KEY?: string;
  OPENROUTER_BASE_URL?: string;
  OPENROUTER_MODEL?: string;
}

export function llmConfig(env: LlmEnvironment): { apiKey?: string; baseUrl?: string; model?: string } {
  if (env.OPENROUTER_API_KEY) {
    return {
      apiKey: env.OPENROUTER_API_KEY,
      baseUrl: env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1",
      model: env.OPENROUTER_MODEL ?? env.OPENAI_MODEL ?? "openai/gpt-4o-mini",
    };
  }
  return { apiKey: env.OPENAI_API_KEY, baseUrl: env.OPENAI_BASE_URL, model: env.OPENAI_MODEL };
}

export class OpenAiCompatibleLlmClient {
  constructor(private readonly options: { apiKey?: string; baseUrl?: string; model?: string; fetchImpl?: typeof fetch; includeTools?: boolean }) {}

  async complete(messages: LlmMessage[]): Promise<LlmResult> {
    if (!this.options.apiKey) return { type: "message", content: "The voice model is not configured yet. Please add an OpenRouter or OpenAI-compatible API key." };
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const baseUrl = (this.options.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    const response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.options.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.options.model ?? "gpt-4.1-mini",
        messages,
        ...(this.options.includeTools === false ? {} : {
          tools: voiceToolDefinitions.map((tool) => ({ type: "function", function: tool.function })),
          tool_choice: "auto",
        }),
        temperature: 0.2,
      }),
    });
    if (!response.ok) return { type: "message", content: "I could not reach the voice model. Please try again." };
    const body = await response.json() as { choices?: Array<{ message?: { content?: string | null; tool_calls?: Array<{ id: string; function?: { name?: string; arguments?: string } }> } }> };
    const message = body.choices?.[0]?.message;
    if (message?.tool_calls?.length) {
      return {
        type: "tool_calls",
        calls: message.tool_calls.map((call) => ({
          id: call.id,
          name: call.function?.name ?? "",
          arguments: safeJson(call.function?.arguments),
        })).filter((call) => call.name),
      };
    }
    return { type: "message", content: message?.content?.trim() || "I did not understand that. Could you repeat it?" };
  }
}

function safeJson(value: string | undefined): Record<string, unknown> {
  try { return value ? JSON.parse(value) as Record<string, unknown> : {}; } catch { return {}; }
}
