export interface LlmMessage { role: "system" | "user" | "assistant" | "tool"; content: string; tool_call_id?: string; name?: string }
export interface LlmToolCall { id: string; name: string; arguments: Record<string, unknown> }
export type LlmResult = { type: "message"; content: string } | { type: "tool_calls"; calls: LlmToolCall[] };

const voiceTools = [
  "get_connection_status", "list_agents", "get_agent", "list_open_issues", "get_issue_status", "list_blocked_or_stalled_work", "list_routines", "get_recent_activity",
  "create_issue", "assign_issue", "comment_on_issue", "wake_agent", "invoke_agent_heartbeat", "run_routine", "retry_issue", "pause_agent", "resume_agent",
];

export class OpenAiCompatibleLlmClient {
  constructor(private readonly options: { apiKey?: string; baseUrl?: string; model?: string; fetchImpl?: typeof fetch }) {}

  async complete(messages: LlmMessage[]): Promise<LlmResult> {
    if (!this.options.apiKey) return { type: "message", content: "The voice model is not configured yet. Please add an OpenAI-compatible API key." };
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const baseUrl = (this.options.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    const response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.options.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.options.model ?? "gpt-4.1-mini",
        messages,
        tools: voiceTools.map((name) => ({
          type: "function",
          function: {
            name,
            description: `Paperclip operation ${name}`,
            parameters: { type: "object", properties: {}, additionalProperties: true },
          },
        })),
        tool_choice: "auto",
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
