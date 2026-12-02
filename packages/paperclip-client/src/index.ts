export interface PaperclipAgent { id: string; name?: string; status?: string; [key: string]: unknown }
export interface PaperclipIssue { id: string; title?: string; status?: string; [key: string]: unknown }
export interface PaperclipRoutine { id: string; title?: string; status?: string; [key: string]: unknown }
export interface PaperclipIssueListQuery { status?: string; displayStatus?: string; limit?: number; assigneeAgentId?: string; search?: string }
export interface CreateIssueInput { title: string; description?: string; assigneeAgentId?: string; priority?: string; projectId?: string }
export interface UpdateIssueInput { title?: string; description?: string; assigneeAgentId?: string; status?: string; priority?: string; comment?: string }
export interface AddIssueCommentInput { body: string }
export interface WakeAgentInput { reason?: string; source?: "timer" | "assignment" | "on_demand" | "automation"; triggerDetail?: "manual" | "ping" | "callback" | "system"; payload?: unknown; idempotencyKey?: string; forceFreshSession?: boolean }
export interface RetryIssueInput { idempotencyKey: string; observedRunId: string | null }

type FetchLike = typeof fetch;

export class PaperclipClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(options: { baseUrl: string; token: string; fetchImpl?: FetchLike; timeoutMs?: number }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  private url(path: string, query?: Record<string, string | number | undefined>): string {
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
    }
    return url.toString();
  }

  private async request<T>(method: string, path: string, options: { query?: Record<string, string | number | undefined>; body?: unknown } = {}): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(this.url(path, options.query), {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: "application/json",
          ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`Paperclip request failed (${response.status})`);
      }
      return (text ? JSON.parse(text) : null) as T;
    } finally {
      clearTimeout(timeout);
    }
  }

  health(): Promise<unknown> { return this.request("GET", "/api/health"); }
  listAgents(companyId: string): Promise<PaperclipAgent[]> { return this.request("GET", `/api/companies/${encodeURIComponent(companyId)}/agents`); }
  getAgent(companyId: string, agentRef: string): Promise<PaperclipAgent> { return this.request("GET", `/api/agents/${encodeURIComponent(agentRef)}`, { query: { companyId } }); }
  listIssues(companyId: string, query: PaperclipIssueListQuery = {}): Promise<PaperclipIssue[]> {
    return this.request("GET", `/api/companies/${encodeURIComponent(companyId)}/issues`, { query: { ...query } });
  }
  getIssue(issueId: string): Promise<PaperclipIssue> { return this.request("GET", `/api/issues/${encodeURIComponent(issueId)}`); }
  listRoutines(companyId: string): Promise<PaperclipRoutine[]> { return this.request("GET", `/api/companies/${encodeURIComponent(companyId)}/routines`); }
  listActivity(companyId: string, limit = 20): Promise<unknown> { return this.request("GET", `/api/companies/${encodeURIComponent(companyId)}/activity`, { query: { limit } }); }
  createIssue(companyId: string, input: CreateIssueInput): Promise<PaperclipIssue> { return this.request("POST", `/api/companies/${encodeURIComponent(companyId)}/issues`, { body: input }); }
  updateIssue(issueId: string, input: UpdateIssueInput): Promise<PaperclipIssue> { return this.request("PATCH", `/api/issues/${encodeURIComponent(issueId)}`, { body: input }); }
  addIssueComment(issueId: string, input: AddIssueCommentInput): Promise<unknown> { return this.request("POST", `/api/issues/${encodeURIComponent(issueId)}/comments`, { body: input }); }
  wakeAgent(agentId: string, input: WakeAgentInput): Promise<unknown> { return this.request("POST", `/api/agents/${encodeURIComponent(agentId)}/wakeup`, { body: input }); }
  invokeAgentHeartbeat(agentId: string): Promise<unknown> { return this.request("POST", `/api/agents/${encodeURIComponent(agentId)}/heartbeat/invoke`, { body: {} }); }
  runRoutine(routineId: string): Promise<unknown> { return this.request("POST", `/api/routines/${encodeURIComponent(routineId)}/run`, { body: {} }); }
  retryIssue(issueId: string, input: RetryIssueInput): Promise<unknown> { return this.request("POST", `/api/issues/${encodeURIComponent(issueId)}/retry`, { body: input }); }
  pauseAgent(agentId: string): Promise<unknown> { return this.request("POST", `/api/agents/${encodeURIComponent(agentId)}/pause`, { body: {} }); }
  resumeAgent(agentId: string): Promise<unknown> { return this.request("POST", `/api/agents/${encodeURIComponent(agentId)}/resume`, { body: {} }); }
}
