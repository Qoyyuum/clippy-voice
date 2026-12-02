# Clippy Voice Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the approved Cloudflare-native multi-tenant voice AI SaaS for operating Paperclip instances, including the free Paperclip plugin, Paddle-backed paid entitlement, limited free tier, dashboard, and hackathon deployment documentation.

**Architecture:** A pnpm TypeScript monorepo contains a Cloudflare Worker API/voice service, a Vite/React dashboard, a typed Paperclip REST client, and a thin Paperclip plugin. Better Auth organizations provide tenancy; D1 stores application records; Durable Objects coordinate Conversation Relay calls; Paddle webhooks mirror billing state; free/paid usage quotas are enforced in the voice path.

**Tech Stack:** TypeScript, pnpm workspaces, Hono, Cloudflare Workers/D1/Durable Objects/Static Assets, Better Auth, React/Vite, Paddle Billing, Twilio Conversation Relay, Vitest, Paperclip Plugin SDK.

**Spec:** `docs/superpowers/specs/2026-12-02-clippy-voice-phase-1-design.md`

## Global Constraints

- Public open-source repository; license is MIT.
- TypeScript + pnpm workspaces; package manager version pinned in root `package.json`.
- Cloudflare-native: Workers, D1, Durable Objects, Workers Static Assets.
- Better Auth is required for users, organizations, invitations, and roles.
- Paddle is the payment gateway; do not use Stripe.
- Every organization starts on a free tier with configurable limits: 1 instance, 3 members, 300 voice seconds/month, 120 seconds/call, 10 confirmed write actions/month, outbound-only access, no dedicated inbound number.
- Paid entitlements are derived from mirrored Paddle subscription state; usage quotas still apply to prevent runaway cost.
- Voice write actions require exact-payload confirmation by “confirm” or DTMF `1`.
- Never support voice deletion/termination/credential rotation/permission changes.
- Paperclip tokens are AES-GCM encrypted at rest and never returned to the browser or exposed to the LLM.
- Twilio and Paddle signatures are mandatory in production paths; tests must cover invalid signatures.
- Production Paperclip base URLs must be HTTPS; insecure localhost URLs are development-only.
- Plugin runtime is alpha: the Paperclip plugin is onboarding/status only, not the voice command path.
- Conversation Relay handles STT/TTS; do not use raw media streams in Phase 1.
- Hackathon output requires public repo, instructions, live-call demo path, and optional architecture write-up.

## Review Focus

1. Cross-tenant organization ids: every API/voice/database read must be scoped server-side by membership; test cross-tenant denial in Tasks 3, 7, and 8.
2. Caller authentication and spoofing: caller ID alone must never authorize write actions; test wrong PIN, lockout, and unauthenticated write denial in Task 6.
3. Confirmation replay/ambiguity: only the stored payload may execute after “confirm” or DTMF `1`; test changed speech and cancellation in Task 6.
4. Webhook authenticity and replay: invalid Twilio/Paddle signatures must be rejected, and duplicate Paddle event ids must be idempotent; test in Tasks 4 and 6.
5. Quota bypass: websocket disconnects must not erase usage; test final usage reconciliation and call-duration cap in Tasks 4 and 6.

---

### Task 1: Monorepo foundation

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `LICENSE`, `README.md`
- Create: `apps/worker/package.json`, `apps/web/package.json`, `packages/shared/package.json`, `packages/paperclip-client/package.json`, `packages/paperclip-plugin/package.json`
- Test: `packages/shared/src/index.test.ts`

**Interfaces:**
- Produces: workspace packages `@clippy-voice/shared`, `@clippy-voice/paperclip-client`, `@clippy-voice/paperclip-plugin`, apps `worker` and `web`; root scripts `build`, `test`, `typecheck`, `lint`.
- Produces shared type `Result<T> = { ok: true; value: T } | { ok: false; error: string }` in `packages/shared/src/index.ts`.

- [ ] **Step 1: Initialize git and write the failing shared-package test**

Test that `packages/shared` exports `Result` and a passing type-level/runtime fixture:

```ts
import { describe, expect, it } from "vitest";
import type { Result } from "./index";

describe("shared Result", () => {
  it("represents success and failure", () => {
    const ok: Result<number> = { ok: true, value: 1 };
    const bad: Result<number> = { ok: false, error: "no" };
    expect(ok.ok).toBe(true);
    expect(bad.ok).toBe(false);
  });
});
```

- [ ] **Step 2: Run `corepack pnpm --filter @clippy-voice/shared test` and verify it fails because the package/export does not exist**
- [ ] **Step 3: Create the workspace scaffold, MIT license, package manifests, TypeScript configs, and minimal `packages/shared/src/index.ts`**
- [ ] **Step 4: Run `corepack pnpm install`, `corepack pnpm -r typecheck`, and `corepack pnpm --filter @clippy-voice/shared test`; expect all to pass**
- [ ] **Step 5: Commit `chore: scaffold clippy voice monorepo`**

---

### Task 2: Application schema and security primitives

**Files:**
- Create: `apps/worker/migrations/0001_app_schema.sql`
- Create: `apps/worker/src/lib/crypto.ts`
- Create: `apps/worker/src/lib/pin.ts`
- Create: `apps/worker/src/lib/sql.ts`
- Test: `apps/worker/src/lib/crypto.test.ts`, `apps/worker/src/lib/pin.test.ts`, `apps/worker/src/lib/sql.test.ts`

**Interfaces:**
- Produces `encryptSecret(plaintext: string, keyBase64: string): Promise<string>` and `decryptSecret(payload: string, keyBase64: string): Promise<string>`; payload format `v1.<ivBase64url>.<ciphertextBase64url>`.
- Produces `hashPin(pin: string): Promise<string>` and `verifyPin(pin: string, storedHash: string): Promise<boolean>` using PBKDF2-SHA256 with random salt and constant-time comparison.
- Produces `nowIso(): string`, `newId(prefix: string): string`, and `monthKey(date?: Date): string` in `sql.ts`.
- Produces D1 migration tables matching the spec: `paperclip_instances`, `phone_numbers`, `pairing_codes`, `voice_access_profiles`, `voice_calls`, `call_turns`, `voice_action_audit`, `connection_events`, `billing_accounts`, `billing_subscriptions`, `billing_events`, `usage_counters`.

- [ ] **Step 1: Write failing crypto tests**

Cover round-trip, wrong-key failure, tampered ciphertext failure, and refusal of malformed payloads.

- [ ] **Step 2: Write failing PIN tests**

Cover correct PIN verification, wrong PIN failure, unique salts for two hashes of the same PIN, and rejection of non-4-to-8-digit PINs.

- [ ] **Step 3: Implement `crypto.ts`, `pin.ts`, and `sql.ts` using WebCrypto-compatible APIs**
- [ ] **Step 4: Write the migration SQL with foreign keys/indexes on organization ids, call ids, Paddle ids, phone number, and usage month**
- [ ] **Step 5: Run `corepack pnpm --filter worker test -- crypto pin sql`; expect pass**
- [ ] **Step 6: Commit `feat: add application schema and security primitives`**

---

### Task 3: Better Auth organizations on the Worker

**Files:**
- Create: `apps/worker/src/auth.ts`
- Create: `apps/worker/src/db.ts`
- Create: `apps/worker/src/session.ts`
- Create: `apps/worker/src/index.ts`
- Create: `apps/worker/wrangler.toml`
- Test: `apps/worker/src/auth.test.ts`, `apps/worker/src/session.test.ts`

**Interfaces:**
- Consumes: D1 migration tables from Task 2.
- Produces `createAuth(env: WorkerEnv): ReturnType<typeof betterAuth>` configured with `database: env.DB`, email/password enabled, and `organization()`.
- Produces `requireMember(request: Request, env: WorkerEnv, organizationId: string): Promise<{ user: AuthUser; member: AuthMember }>`; throws `HttpError(401|403)`.
- Produces Worker mount `app.on(["GET","POST"], "/api/auth/*", c => createAuth(c.env).handler(c.req.raw))`.
- Produces `POST /api/dev/migrate-auth` enabled only when `env.ENABLE_DEV_MIGRATIONS === "true"`, using `getMigrations(auth.options)` as in Better Auth Cloudflare D1 docs.

- [ ] **Step 1: Write failing tests for `requireMember`**

Use mocked auth/session lookup: no session returns 401; valid session but wrong organization returns 403; owner/member in the organization returns the user/member.

- [ ] **Step 2: Implement `auth.ts`, `db.ts`, `session.ts`, and minimal Hono Worker entrypoint**
- [ ] **Step 3: Configure wrangler with D1 binding `DB`, Durable Object binding placeholder `CALL_SESSIONS`, static assets directory, compatibility date, and required environment variable typings**
- [ ] **Step 4: Add a Better Auth organization smoke test or scripted check that signs up a user and creates an organization against local D1**
- [ ] **Step 5: Run worker tests and typecheck; expect pass**
- [ ] **Step 6: Commit `feat: add better auth organizations worker`**

---

### Task 4: Paddle billing, entitlement, and usage quotas

**Files:**
- Create: `apps/worker/src/billing/paddle-signature.ts`
- Create: `apps/worker/src/billing/paddle.ts`
- Create: `apps/worker/src/billing/entitlement.ts`
- Create: `apps/worker/src/billing/usage.ts`
- Create: `apps/worker/src/routes/billing.ts`
- Test: corresponding `*.test.ts` files

**Interfaces:**
- Consumes: `monthKey`, database tables, authenticated member context.
- Produces `verifyPaddleWebhook(rawBody: string, header: string, secret: string, nowSeconds: number, toleranceSeconds = 5): Promise<{ valid: boolean; event?: PaddleEvent; reason?: string }>`.
- Produces `processPaddleEvent(db: D1Database, event: PaddleEvent): Promise<{ duplicate: boolean }>`; upserts `billing_accounts`/`billing_subscriptions`, keyed idempotently by Paddle ids and `billing_events.event_id`.
- Produces `getEntitlement(db: D1Database, organizationId: string, now?: Date): Promise<Entitlement>`.
- Produces `checkUsage(entitlement: Entitlement, usage: UsageCounter, action: "voice_call"|"write_action"|"outbound_call"|"dedicated_number"): UsageDecision`.
- Produces `recordUsage(db, organizationId, month, delta: UsageDelta): Promise<void>`.
- Produces routes `POST /webhooks/paddle`, `GET /api/orgs/:organizationId/billing`, and `GET /api/orgs/:organizationId/billing/checkout-config` returning Paddle environment/client token/price id, never the API key.

Exact exported types:

```ts
type EntitlementTier = "free" | "trial" | "paid" | "grace";
interface Entitlement {
  tier: EntitlementTier;
  maxInstances: number;
  maxMembers: number;
  maxVoiceSecondsPerMonth: number;
  maxCallSeconds: number;
  maxWriteActionsPerMonth: number;
  maxOutboundCallsPerMonth: number;
  dedicatedNumbers: boolean;
}
type UsageDecision = { allowed: true } | { allowed: false; reason: string };
```

- [ ] **Step 1: Write failing Paddle signature tests**

Known-vector style test: compute HMAC-SHA256 hex over `${ts}:${rawBody}`; valid passes, altered body fails, stale timestamp fails, malformed header fails.

- [ ] **Step 2: Implement WebCrypto HMAC-SHA256 verification with constant-time hex comparison**
- [ ] **Step 3: Write failing entitlement tests**

Assert exact free defaults from Global Constraints; active and trialing subscriptions produce paid/trial; past_due produces grace; canceled/paused/expired falls back to free.

- [ ] **Step 4: Implement entitlement and usage decision logic**
- [ ] **Step 5: Write failing webhook idempotency tests**

The same `event_id` processed twice returns `{ duplicate: true }` on the second call and does not duplicate subscription rows.

- [ ] **Step 6: Implement webhook processing and billing routes with member authorization**
- [ ] **Step 7: Run tests/typecheck; expect pass**
- [ ] **Step 8: Commit `feat: add paddle billing entitlements and usage quotas`**

---

### Task 5: Paperclip REST client and voice tool layer

**Files:**
- Create: `packages/paperclip-client/src/index.ts`
- Create: `packages/paperclip-client/src/client.ts`
- Create: `packages/paperclip-client/src/types.ts`
- Create: `apps/worker/src/voice/tools.ts`
- Create: `apps/worker/src/voice/tool-definitions.ts`
- Test: `packages/paperclip-client/src/client.test.ts`, `apps/worker/src/voice/tools.test.ts`

**Interfaces:**
- Produces `new PaperclipClient({ baseUrl: string, token: string, fetchImpl?: typeof fetch, timeoutMs?: number })`.
- Produces methods:

```ts
health(): Promise<unknown>;
listAgents(companyId: string): Promise<PaperclipAgent[]>;
getAgent(companyId: string, agentRef: string): Promise<PaperclipAgent>;
listIssues(companyId: string, query?: PaperclipIssueListQuery): Promise<PaperclipIssue[]>;
getIssue(issueId: string): Promise<PaperclipIssue>;
listRoutines(companyId: string): Promise<PaperclipRoutine[]>;
createIssue(companyId: string, input: CreateIssueInput): Promise<PaperclipIssue>;
updateIssue(issueId: string, input: UpdateIssueInput): Promise<PaperclipIssue>;
addIssueComment(issueId: string, input: AddIssueCommentInput): Promise<unknown>;
wakeAgent(agentId: string, input: WakeAgentInput): Promise<unknown>;
invokeAgentHeartbeat(agentId: string): Promise<unknown>;
runRoutine(routineId: string): Promise<unknown>;
retryIssue(issueId: string, input: RetryIssueInput): Promise<unknown>;
pauseAgent(agentId: string): Promise<unknown>;
resumeAgent(agentId: string): Promise<unknown>;
```

- Produces `VoiceToolDefinition` entries for the read/write tools listed in the spec, each with `name`, `description`, `risk: "read" | "write"`, `jsonSchema`, and `execute(input, context)`.
- Produces `executeVoiceTool(name, input, context): Promise<VoiceToolResult>`; unknown tools and schema failures return structured errors without throwing secrets.

- [ ] **Step 1: Write failing Paperclip client tests with a mocked `fetchImpl`**

Assert exact Authorization bearer header, company-scoped paths, JSON bodies, timeout error normalization, non-2xx error normalization, and redaction of token values from errors.

- [ ] **Step 2: Implement the client and exported types**
- [ ] **Step 3: Write failing voice tool tests**

For each write tool, schema validation rejects missing required fields. Read tools call the expected client method. Error results contain `code` and a safe message.

- [ ] **Step 4: Implement tool definitions and executor**
- [ ] **Step 5: Run client and worker tests; expect pass**
- [ ] **Step 6: Commit `feat: add paperclip voice tools`**

---

### Task 6: Twilio Conversation Relay voice pipeline

**Files:**
- Create: `apps/worker/src/twilio/signature.ts`
- Create: `apps/worker/src/twilio/twiml.ts`
- Create: `apps/worker/src/twilio/client.ts`
- Create: `apps/worker/src/routes/twilio.ts`
- Create: `apps/worker/src/voice/llm.ts`
- Create: `apps/worker/src/voice/prompt.ts`
- Create: `apps/worker/src/durable/CallSession.ts`
- Test: corresponding unit/integration tests

**Interfaces:**
- Consumes: entitlement/usage, Paperclip tools, encrypted instance token, organization voice profiles.
- Produces `validateTwilioSignature({ authToken, url, params, signature, algorithm? }): Promise<boolean>` implementing sorted POST parameter concatenation and HMAC-SHA1 base64 by default, with HMAC-SHA256 support when Twilio settings request it.
- Produces `conversationRelayTwiML({ websocketUrl, welcomeGreeting }): string` emitting `<Response><Connect><ConversationRelay ...><Parameter name="callReference" value="..."/></ConversationRelay></Connect></Response>`.
- Produces `OpenAiCompatibleLlmClient.complete(messages, tools): Promise<LlmResult>` using non-streaming `/chat/completions`; returned text is chunked by the voice layer into Conversation Relay text messages.
- Produces Durable Object class `CallSession` with `fetch(request)` WebSocket handling and methods internally separated as `handleSetup`, `handlePrompt`, `handleDtmf`, `handleInterrupt`, `executePendingAction`, `finishCall`.
- Produces routes:
  - `POST /twilio/voice/incoming`
  - `GET /twilio/conversation-relay/:callReference`
  - `POST /twilio/status`
  - `POST /api/orgs/:organizationId/instances/:instanceId/outbound-call`

- [ ] **Step 1: Write failing Twilio signature tests**

Use the documented algorithm: full URL, sorted POST params concatenated as name+value, HMAC-SHA1, base64; valid passes, wrong param order still passes because sorting is canonical, altered param fails.

- [ ] **Step 2: Implement signature validation and TwiML generation with XML escaping**
- [ ] **Step 3: Write failing LLM tests**

Mock OpenAI-compatible responses for final text and tool calls; assert tool schema is sent, errors are normalized, and no bearer key appears in thrown errors.

- [ ] **Step 4: Implement the LLM client and system prompt**

System prompt must require concise spoken answers, PIN authentication, no secrets, and exact confirmation for write actions.

- [ ] **Step 5: Write failing call-state tests**

Simulate `setup`, wrong PIN prompts, correct PIN authentication, read tool prompt, write action request, modified speech before confirmation, DTMF `1` execution, cancel, free-tier 120-second cap, and disconnect persistence.

- [ ] **Step 6: Implement `CallSession` with Durable Object state, PIN throttling, pending-action confirmation, tool execution, usage accounting, transcript persistence, and interrupt handling**
- [ ] **Step 7: Implement inbound/status/outbound routes**

Inbound maps called number to instance/org; free shared/outbound demo path is explicit. Outbound uses Twilio REST API with account SID/auth token and is rate/quota limited.

- [ ] **Step 8: Run tests/typecheck; expect pass**
- [ ] **Step 9: Commit `feat: add twilio conversation relay voice pipeline`**

---

### Task 7: Tenant administration API

**Files:**
- Create: `apps/worker/src/routes/instances.ts`
- Create: `apps/worker/src/routes/pairing.ts`
- Create: `apps/worker/src/routes/voice-access.ts`
- Create: `apps/worker/src/routes/calls.ts`
- Test: route/service tests beside each file or under `apps/worker/src/routes/__tests__/`

**Interfaces:**
- Consumes: auth member context, entitlement/usage, encrypted tokens, Paperclip client.
- Produces owner/admin-only routes:
  - `POST /api/orgs/:organizationId/instances` — validate HTTPS base URL, company id, token; verify read access; store encrypted.
  - `PATCH /api/orgs/:organizationId/instances/:instanceId`
  - `DELETE /api/orgs/:organizationId/instances/:instanceId`
  - `POST /api/orgs/:organizationId/pairing-codes`
  - `POST /api/orgs/:organizationId/voice-access/pin`
  - `POST /api/orgs/:organizationId/phone-numbers/assign` — paid/manual assignment only.
- Produces member-readable routes:
  - `GET /api/orgs/:organizationId/overview`
  - `GET /api/orgs/:organizationId/instances`
  - `GET /api/orgs/:organizationId/instances/:instanceId/health`
  - `GET /api/orgs/:organizationId/calls`
  - `GET /api/orgs/:organizationId/calls/:callId`
  - `GET /api/orgs/:organizationId/audit`
- Produces public plugin pairing route `POST /api/plugin-pairing/complete` that accepts a pairing code, consumes it atomically, and stores plugin metadata without exposing organization data.

- [ ] **Step 1: Write failing authorization tests**

Member cannot mutate instances/billing/phone numbers; owner can; other organization's owner receives 403/404 and no row leakage.

- [ ] **Step 2: Implement organization/role guard helpers and route validation**
- [ ] **Step 3: Write failing instance tests**

Reject non-HTTPS production URL, embed credentials in URL, unreachable/401 Paperclip verification, and enforce free-tier one-instance cap.

- [ ] **Step 4: Implement instance create/update/delete/health using PaperclipClient and encryption**
- [ ] **Step 5: Write failing pairing/PIN/call/audit tests**

Pairing codes are hashed, expire, and single-use. PIN hashes are never returned. Call detail includes turns/actions only for the same organization.

- [ ] **Step 6: Implement remaining routes**
- [ ] **Step 7: Run tests/typecheck; expect pass**
- [ ] **Step 8: Commit `feat: add tenant administration api`**

---

### Task 8: React dashboard

**Files:**
- Create: `apps/web/index.html`, `apps/web/vite.config.ts`, `apps/web/src/main.tsx`, `apps/web/src/App.tsx`
- Create: `apps/web/src/auth-client.ts`, `apps/web/src/api.ts`, `apps/web/src/types.ts`
- Create page components under `apps/web/src/pages/` and small reusable components under `apps/web/src/components/`
- Test: `apps/web/src/App.test.tsx`, page smoke tests where valuable

**Interfaces:**
- Consumes: Better Auth client organization APIs and Task 7 routes.
- Produces routes/views:
  - `/sign-in`, `/sign-up`
  - `/` onboarding checklist
  - `/members`
  - `/connections`, `/connections/new`
  - `/billing`
  - `/calls`, `/calls/:callId`
  - `/audit`
  - `/settings/voice`

- [ ] **Step 1: Write failing smoke tests**

Unauthenticated user is redirected to sign-in. Onboarding shows the nine steps from the spec with Paddle upgrade after free test call. Connections page never renders a token field value after save.

- [ ] **Step 2: Implement auth client, API client, organization switcher, and shell navigation**
- [ ] **Step 3: Implement onboarding, members, and billing pages**

Billing uses Paddle.js inline/overlay checkout with client token and price id from `GET /billing/checkout-config`; custom data includes `organizationId`.

- [ ] **Step 4: Implement connections and voice settings pages**

Connection form accepts base URL, company id, display name, token; after submit token input clears and responses show only credential metadata.

- [ ] **Step 5: Implement calls, call detail, audit, and outbound test-call pages**
- [ ] **Step 6: Configure Vite build output for Workers Static Assets and run tests/build**
- [ ] **Step 7: Commit `feat: add saas dashboard`**

---

### Task 9: Paperclip plugin package

**Files:**
- Create/Modify: `packages/paperclip-plugin/package.json`
- Create: `packages/paperclip-plugin/src/worker.ts`
- Create: `packages/paperclip-plugin/src/ui/index.tsx`
- Create: `packages/paperclip-plugin/src/manifest.ts`
- Create: `packages/paperclip-plugin/tests/worker.test.ts`

**Interfaces:**
- Consumes: public pairing route `POST /api/plugin-pairing/complete` from Task 7.
- Produces npm package `@clippy-voice/paperclip-plugin` with `paperclipPlugin` manifest:
  - `id: "clippy-voice.connector"`
  - `apiVersion: 1`
  - `displayName: "Clippy Voice"`
  - `categories: ["connector", "ui"]`
  - capabilities limited to `companies.read`, `agents.read`, `issues.read`, `activity.read`, `http.outbound`, `plugin.state.read`, `plugin.state.write`, `ui.dashboardWidget.register`, `ui.page.register`
  - `entrypoints.worker: "./dist/worker.js"`, `entrypoints.ui: "./dist/ui"`
  - instance config fields `saasBaseUrl` and `pairingCode`
  - a dashboard widget and a non-core page route `clippy-voice`.
- Produces worker hooks `setup`, `onConfigChanged`, `onValidateConfig`, and `onHealth`.
- Produces UI exports `ClippyVoiceDashboardWidget` and `ClippyVoicePage` that display pairing state and link to the SaaS dashboard; they do not treat Paperclip host context as SaaS authentication.

- [ ] **Step 1: Write failing manifest validation test**

Use `pluginManifestV1Schema` or exported SDK validation utilities; exact capabilities and config schema are asserted.

- [ ] **Step 2: Write failing worker tests with `@paperclipai/plugin-sdk/testing`**

Invalid pairing config produces validation errors. Valid config calls SaaS pairing endpoint through `ctx.http` once, stores resulting status by company, and health reports paired/error state.

- [ ] **Step 3: Implement manifest, worker, UI components, and build configuration**
- [ ] **Step 4: Run package tests and `npm pack --dry-run` equivalent; verify worker/UI assets are included**
- [ ] **Step 5: Commit `feat: add paperclip connector plugin`**

---

### Task 10: Deployment, verification, and hackathon materials

**Files:**
- Modify: `README.md`
- Create: `.env.example`
- Create: `docs/architecture.md`
- Create: `docs/deployment.md`
- Create: `docs/demo-script.md`
- Create: `docs/hackathon-submission.md`
- Create: `apps/worker/test/conversation-relay.e2e.test.ts`

**Interfaces:**
- Consumes: all earlier tasks.
- Produces reproducible local setup instructions, required secrets list, Cloudflare resource creation commands, Twilio webhook configuration, Paddle sandbox setup, Paperclip local-path plugin install instructions, and three-minute demo script.

- [ ] **Step 1: Write a Conversation Relay end-to-end simulator test**

POST inbound webhook with signed test params, extract websocket reference, drive simulated `setup`, PIN `dtmf`/prompt messages, read prompt, write prompt, confirm, and assert persisted call/transcript/action rows.

- [ ] **Step 2: Run the simulator and fix integration failures**
- [ ] **Step 3: Document exact environment variables**

Required: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `TOKEN_ENCRYPTION_KEY_V1`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_DEFAULT_FROM_NUMBER`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL`, `PADDLE_ENVIRONMENT`, `PADDLE_CLIENT_TOKEN`, `PADDLE_PRICE_ID`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_API_KEY` if server-side API calls are added, `ENABLE_DEV_MIGRATIONS` for local only.

- [ ] **Step 4: Document Cloudflare/Twilio/Paddle/Paperclip setup and include hackathon architecture write-up**
- [ ] **Step 5: Run full `corepack pnpm -r test`, `typecheck`, and `build`; fix all failures**
- [ ] **Step 6: Commit `docs: add deployment and hackathon materials`**

---

## Self-review notes

- Spec coverage: auth/tenancy (Task 3), Paddle/free quota (Task 4), Paperclip operations (Task 5), Conversation Relay/security/confirmation (Task 6), admin APIs (Task 7), dashboard (Task 8), plugin (Task 9), deployment/hackathon materials (Task 10).
- No task implements Phase 2/Zammad, automatic number purchasing, or destructive actions, matching the approved non-goals.
- Types used across tasks are named consistently: `Entitlement`, `UsageDecision`, `PaperclipClient`, `VoiceToolDefinition`, `CallSession`, `requireMember`.
- The riskiest integration points are intentionally tested before UI polish: webhook signatures, cross-tenant authorization, confirmation state, and quota persistence.
