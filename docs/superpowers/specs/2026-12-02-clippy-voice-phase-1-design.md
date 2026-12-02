# Clippy Voice Phase 1 Design

Date: 2026-12-02
Status: proposed
Working name: Clippy Voice

## Intent and why

Clippy Voice is a multi-tenant SaaS that lets a team operate one or more Paperclip instances through a real phone call. A Paperclip operator installs a free plugin, connects the instance to a Clippy Voice organization, and can try the voice assistant within a limited free tier before upgrading to a paid subscription. Members of that organization can authenticate with a voice PIN, ask what is happening, and safely delegate or control work without opening the Paperclip board.

The first release is also a Twilio Voice AI Hackathon Track 1 entry. It must show a real-time interactive voice agent doing useful work through Twilio Conversation Relay or Agent Connect, not just answering questions. The hackathon submission needs a public open-source repository, a working phone number or outbound-call trigger, and a demo video under three minutes. Submission deadline: January 25, 2027 at 5:00 PM PT.

## Users

- **Organization owner/admin**: manages billing, members, Paperclip connections, phone numbers, voice access, and audit history.
- **Organization member/operator**: monitors Paperclip through the dashboard and uses the voice assistant according to their role.
- **Paperclip instance operator**: installs the free plugin and authorizes the connection from the Paperclip side.
- **Hackathon judge**: calls the demo number or triggers an outbound demo call without needing a Paperclip account.

## Goals

Phase 1 delivers:

1. A Cloudflare-native SaaS dashboard with Better Auth multi-tenant organizations, invitations, owner/admin/member roles, organization-scoped free-tier quotas, and Paddle-backed paid subscriptions.
2. A free Paperclip plugin distributed as an npm package, with a thin Paperclip UI/status surface and onboarding flow.
3. Multiple Paperclip instances per SaaS organization, each mapped to a Paperclip company and protected credentials.
4. A voice assistant reachable through Twilio phone calls using Conversation Relay.
5. Caller authentication using a per-member voice PIN, with role-aware capabilities and write-action confirmation.
6. Read-oriented voice operations for agents, issues, runs, routines, activity, and blockers.
7. A small set of confirmed write operations: create/assign/comment on issues, wake or invoke an agent, run a routine manually, retry an issue, and pause/resume an agent.
8. Dashboard pages for onboarding, connections, team management, subscription state, phone numbers, call history, transcripts, and audit logs.
9. Outbound demo calls initiated by an authenticated organization member so judges can test without knowing the inbound number.
10. Open-source documentation sufficient for a judge or self-hoster to run and evaluate the project.

## Non-goals for Phase 1

- Phase 2 customer-support agent or Zammad integration.
- Raw media streaming or custom speech-to-text/text-to-speech; Conversation Relay handles those layers.
- Automatic carrier-grade phone-number purchasing, porting, or subaccount management.
- A marketplace/revenue-share system for plugins.
- Full replacement of the Paperclip web UI.
- Highly destructive operations such as deleting agents, terminating agents, deleting companies, rotating secrets, or changing permissions.
- Enterprise compliance features such as SSO enforcement, SCIM, data residency controls, retention policies, or audit export signing.

## Anti-goals

A technically working implementation still fails if it:

- leaks Paperclip credentials, transcripts, or customer data across organizations;
- lets an unauthenticated caller control a Paperclip instance;
- executes write or destructive actions without explicit confirmation;
- depends on Paperclip's alpha plugin runtime for the latency-critical voice command path;
- requires hackathon judges to install Paperclip or understand its internals before seeing value;
- hides errors behind generic voice responses when a connection or permission failure is actionable.

## Constraints and external facts

- Twilio Conversation Relay is unavailable on free trial accounts; the hackathon promo credit must be redeemed and the account upgraded.
- Conversation Relay connects to the application over secure WebSockets and sends structured `setup`, `prompt`, `dtmf`, `interrupt`, `info`, and `error` messages. The app returns text/play/control messages.
- Twilio webhooks and WebSocket requests must be signature-validated.
- Paperclip exposes a JSON API under `/api`; bearer tokens can represent board users or agents. Company-scoped endpoints use `/api/companies/{companyId}/...`.
- Paperclip's Assistant MCP OAuth interface exists but is experimental, disabled by default, and not a safe dependency for the hackathon MVP.
- Paperclip plugins are npm packages with a `paperclipPlugin` manifest, a worker entrypoint, and optional UI bundle. The runtime is explicitly alpha.
- Paperclip plugin configuration is company-scoped; plugins serving multiple companies must key state by company and declare `multiCompanyConfig`.
- Better Auth has an organization plugin for tenants, but no official Paddle plugin; billing therefore needs a small custom Paddle integration while Better Auth remains the identity and membership system.
- Better Auth can run on Cloudflare Workers with D1; current versions include native D1 support, while the Drizzle adapter is a documented fallback.
- Cloudflare Workers can serve the dashboard, API, Twilio webhooks, and static assets. Durable Objects provide stateful WebSocket coordination per call.

## Approaches considered

### A. Cloudflare-native SaaS — selected

Use Cloudflare Workers, Workers Static Assets, D1, Durable Objects, and optional AI Gateway. React/Vite provides the dashboard; Hono provides API routing inside the Worker.

Trade-offs:

- Best fit for secure public WebSockets, low latency, low idle cost, and simple deployment.
- D1 and Workers constraints require careful migration and WebSocket design.
- Better Auth on Workers/D1 is newer than conventional Node/Postgres deployment, so implementation must isolate auth/database adapters and test early.

Chosen because the user selected it and it is the fastest route to a coherent hackathon demo and low-cost SaaS MVP.

### B. Cloudflare voice edge plus Node/Postgres backend

Use Cloudflare only at the edge, with a conventional Node API and Postgres behind it.

Trade-offs:

- More mature Better Auth/Postgres path and fewer relational database constraints.
- More services, deployment targets, secrets, local development complexity, and operational cost.
- Duplicates edge/auth plumbing and slows the hackathon build.

Rejected for Phase 1, while keeping the Paperclip and voice layers provider-independent enough to migrate later if scale requires it.

### C. Appwrite-first SaaS

Use Appwrite for auth/data/functions.

Trade-offs:

- Appwrite is convenient for conventional SaaS backends, but the user explicitly wants Better Auth.
- Conversation Relay needs a persistent WebSocket service; Appwrite would still need a separate realtime layer.
- Combining Appwrite with Better Auth duplicates identity and tenancy rather than simplifying the product.

Rejected.

## Selected architecture

### High-level flow

1. A user signs in to the Clippy Voice dashboard and creates or selects a Better Auth organization.
2. The owner installs the free Paperclip plugin from npm or a local development path.
3. The dashboard creates a short-lived pairing code. The Paperclip plugin configuration accepts that code and calls the SaaS pairing endpoint with instance/company metadata.
4. The dashboard guides the operator through creating or selecting credentials for the target Paperclip company. Phase 1 uses a Paperclip API token stored encrypted in the SaaS.
5. The organization can use the free tier immediately. When the owner upgrades, Paddle checkout and webhooks provision the paid entitlement; Paddle is the merchant of record.
6. Paid organizations can assign a platform-controlled Twilio number to an organization/instance connection. Free organizations use the authenticated outbound-call trigger or a shared demo path rather than receiving a dedicated number.
7. Twilio sends inbound calls to the Worker. The Worker validates the request, maps the called number to an organization/instance, checks entitlement, and returns TwiML that connects Conversation Relay to a signed WebSocket URL.
8. Conversation Relay sends caller speech as text prompts to a Durable Object-backed WebSocket session.
9. The voice agent authenticates the caller by PIN, interprets requests with an LLM, calls Paperclip tools, asks for confirmation before writes, executes them, and speaks concise results.
10. Calls, turns, tool invocations, confirmations, and outcomes are written to D1 and surfaced in the dashboard.

### Components

#### Cloudflare Worker API

Responsibilities:

- Better Auth routes and session handling.
- Organization-aware application API.
- Paddle checkout/session creation and webhook endpoints.
- Twilio voice webhook, TwiML generation, Conversation Relay WebSocket entry, outbound-call endpoint, and Twilio status callbacks.
- Paperclip pairing, credential verification, health checks, and proxying no sensitive data to the browser.
- Static dashboard assets through Workers Static Assets.

Hono is the preferred lightweight router because it is Worker-native and composes cleanly with Better Auth handlers.

#### D1 database

Stores Better Auth tables plus application tables. Drizzle is the preferred typed access layer unless the current Better Auth native D1 path proves simpler during implementation; the schema must remain migration-driven rather than ad hoc SQL.

Application tables:

- `paperclip_instances`: organization id, display name, base URL, company id, company name, plugin installation metadata, credential metadata, encrypted credential blob, status, last verified time.
- `phone_numbers`: organization id, instance id, E.164 number, Twilio SID when known, assignment state, inbound webhook state.
- `pairing_codes`: organization id, hashed code, expiry, consumption state, creator.
- `voice_access_profiles`: organization id, user id, PIN hash, enabled state, failed attempts, lockout time.
- `voice_calls`: organization id, instance id, Twilio call/session ids, caller/called numbers, direction, status, authenticated user id when known, timestamps, error summary.
- `call_turns`: call id, sequence, speaker/actor, transcript or response text, tool metadata, latency, status.
- `voice_action_audit`: organization id, instance id, call id, acting user, action type, risk level, input digest, confirmation state, result summary, error, timestamp.
- `connection_events`: organization id, instance id, type, severity, message, timestamp.
- `billing_accounts`: organization id, Paddle customer id, status, timestamps.
- `billing_subscriptions`: organization id, Paddle subscription id, price/product identifiers, status, current period, cancel/pause metadata, raw event revision.
- `billing_events`: Paddle event id, type, processed status, payload digest, timestamps; used for idempotent webhook processing.
- `usage_counters`: organization id, usage month, voice seconds, call count, write-action count, outbound-call count, updated atomically.

Secrets never appear in plaintext in D1. Paperclip tokens are encrypted with AES-GCM using a versioned Worker secret such as `TOKEN_ENCRYPTION_KEY_V1`.

#### Durable Object: `CallSession`

One Durable Object per Twilio Conversation Relay session/call. It owns:

- WebSocket lifecycle and sequence numbering;
- current organization/instance connection;
- authenticated caller state and PIN throttling;
- LLM conversation state;
- pending write-action confirmation;
- interruption/barge-in state;
- transcript batching and final persistence.

D1 remains the system of record; the Durable Object is coordination state, not permanent storage.

#### AI orchestration

Twilio performs STT and TTS. The Worker only needs a text-oriented LLM.

Implementation uses a provider abstraction with an OpenAI-compatible provider first. `OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `OPENAI_MODEL` are configurable so OpenAI, OpenRouter, or another compatible endpoint can be used. Cloudflare AI Gateway can sit in front of the provider for observability, caching controls, and spend visibility. The exact default model is an implementation/configuration detail rather than a product constraint.

The voice agent uses constrained tool definitions rather than free-form HTTP access. Tool outputs are summarized for speech; the full structured result is stored or linked for the dashboard.

#### Paddle billing, free tier, and entitlement

Better Auth remains the source of truth for users, organizations, members, and roles. Paddle is the source of truth for paid billing state. Because Better Auth does not ship an official Paddle plugin, the Worker implements a small billing module: Paddle checkout creation, webhook signature verification, idempotent event processing, customer/subscription mirroring, and entitlement calculation.

Every organization starts on a free tier so users can evaluate the service without payment. Proposed initial free limits, adjustable in configuration:

- 1 connected Paperclip instance;
- up to 3 organization members;
- 5 voice minutes per calendar month;
- 2 minutes maximum per call;
- 10 confirmed voice write actions per month;
- outbound test/demo calls only, with strict rate limits;
- no dedicated inbound phone number.

The paid Phase 1 plan is a flat monthly organization subscription. It raises/removes those limits, allows a dedicated platform-controlled number assignment, supports more instances/members, and permits longer calls. Exact pricing and paid quotas are configuration, not hard-coded product logic. Internal usage quotas remain even on paid plans to prevent runaway Twilio/LLM cost; they are product limits, not Paddle metered billing in Phase 1.

Entitlement states are derived locally from mirrored Paddle subscription status. Active and trialing subscriptions enable paid features. Past-due subscriptions enter a grace state; canceled/paused/expired subscriptions fall back to free-tier limits. Dashboard read access remains available in all states. If a free organization exhausts a quota, voice calls still answer briefly and explain the limit rather than failing silently.

In-call duration enforcement lives in the `CallSession` Durable Object. It tracks elapsed seconds, warns near the free-tier limit, ends the call politely at the cap, and persists final usage. Usage is also reconciled from Twilio status callbacks where available so a websocket failure cannot bypass monthly accounting.

#### Authentication and React dashboard

Phase 1 uses Better Auth email/password authentication as the lowest-friction self-hostable default. OAuth/social login can be added later without changing the tenant model. Email verification and password reset are desirable production hardening but can be configuration-gated for the hackathon MVP.

Vite + React + TypeScript, served as static assets. Initial pages:

- sign in/sign up and organization creation/switching;
- organization members/invitations;
- onboarding checklist;
- Paperclip connections and health;
- phone number assignment and outbound test-call form;
- subscription/billing state;
- call list, call detail, transcript, tool executions, and errors;
- audit log;
- settings for voice PINs and write-action enablement.

The dashboard should use the existing Better Auth organization client APIs rather than parallel custom membership logic.

#### Paperclip plugin

Package working name: `@clippy-voice/paperclip-plugin`.

The plugin is intentionally thin because Paperclip's plugin runtime is alpha. It provides:

- a Paperclip UI status/settings surface;
- pairing-code entry and pairing test;
- instance/company metadata discovery where plugin capabilities permit;
- connection health display;
- deep links back to the SaaS dashboard;
- optional event notifications to the SaaS when useful, but not the primary voice command path.

The SaaS voice path uses the Paperclip REST API directly. This keeps voice latency and failure behavior independent of plugin worker availability. The plugin remains free; the SaaS free tier allows limited evaluation and the paid subscription unlocks sustained/production voice usage.

#### Paperclip credentials

Phase 1 starts with explicit API-token setup because Paperclip's Assistant MCP OAuth is experimental and disabled by default.

Preferred setup path:

1. The operator creates or selects a Paperclip company.
2. The operator creates a credential with the minimum permissions available for the voice operator use case.
3. The operator pastes the token into the SaaS connection form.
4. The SaaS verifies company access with read-only calls before saving it encrypted.
5. The original token can be rotated or replaced later from the dashboard.

If implementation shows that a bootstrap board token can safely create a dedicated `Voice Operator` agent and agent key, the setup can be improved to store only that narrower company-bound agent credential. That is an implementation optimization, not a requirement for the first demo.

## Voice experience

### Caller authentication

Every organization member who may use voice access gets a numeric PIN, stored only as a hash. On call:

1. The assistant greets the caller and asks for the PIN.
2. DTMF input is preferred; spoken digits are accepted as fallback.
3. The PIN identifies the organization member and applies their role and enabled permissions.
4. Repeated failures lock voice access temporarily and are audited.
5. Caller ID may be shown as a hint in the dashboard but is not sufficient authentication because caller ID can be spoofed.

The hackathon demo can use a documented demo PIN. The demo script should show authentication quickly rather than treating it as dead air.

### Read operations

Initial tools:

- `get_connection_status`: health, company, last verification, obvious configuration problems.
- `list_agents`: compact status, lifecycle, paused/idle/working state.
- `get_agent`: details for a named or shortnamed agent.
- `list_open_issues`: status/project/assignee/priority filters, compact identifiers and titles.
- `get_issue_status`: status, assignee, blockers, recent activity, run state, interruption/recovery summary.
- `list_blocked_or_stalled_work`: blocked issues, recovery actions, stalled dependencies.
- `list_routines`: routines and latest run state.
- `get_recent_activity`: recent audit/activity events relevant to the company.

### Confirmed write operations

Initial tools, each disabled unless the member's role and organization settings allow it:

- `create_issue`: title, description, optional assignee/project/priority.
- `assign_issue`: assign an existing issue to an agent.
- `comment_on_issue`: add a concise operator comment.
- `wake_agent` or `invoke_agent_heartbeat`: ask an agent to start/check work.
- `run_routine`: manually run a routine.
- `retry_issue`: retry a failed/interrupted task where Paperclip supports it.
- `pause_agent` / `resume_agent`: operational control, but never terminate/delete.

Confirmation protocol:

1. The assistant restates the exact action and target in plain language.
2. The caller says “confirm” or presses DTMF 1.
3. The Durable Object executes exactly the stored payload; it does not reinterpret new speech as part of confirmation.
4. The result is spoken and written to `voice_action_audit` with actor, target, action, confirmation, and outcome.
5. “Cancel,” timeout, call interruption, or a second ambiguous instruction cancels the pending action.

Write operations never include deleting/terminating agents, rotating credentials, changing permissions, deleting issues, or altering billing.

### Conversation quality

The voice persona is concise and operations-focused. It should:

- answer in short spoken summaries before offering detail;
- spell or slowly read identifiers only when needed;
- handle interruptions using Conversation Relay interrupt messages;
- distinguish “I don't know” from “Paperclip denied access” and “the instance cannot be reached”;
- avoid reading secrets, tokens, environment values, or long logs aloud;
- offer a dashboard link only when voice is the wrong interface.

## Dashboard experience

### Onboarding checklist

1. Create organization.
2. Invite members.
3. Install the free Paperclip plugin.
4. Generate pairing code.
5. Pair plugin/instance.
6. Add and verify Paperclip API credential.
7. Set voice PINs.
8. Trigger a free-tier outbound test call.
9. Upgrade through Paddle when the user needs a dedicated number, higher limits, or production usage.

### Operational views

- connection health per Paperclip instance;
- active call banner;
- recent calls and searchable transcripts;
- action audit and failures;
- voice access PIN rotation/lockout reset;
- subscription state and billing portal;
- test outbound call form with rate limits and audit logging.

## Security and privacy design

- Every application query is scoped by Better Auth organization membership; server-side code never trusts organization ids alone from the client.
- Paperclip credentials are encrypted at rest, decrypted only inside the Worker when making a Paperclip request, and never returned to the browser.
- Voice PINs are hashed and rate-limited.
- Twilio webhook signatures are validated for HTTP callbacks and Conversation Relay WebSocket setup where the documented signature material is available.
- Paddle webhook signatures are validated using the raw request body and endpoint signing secret.
- WebSocket URLs carry only a short-lived signed session reference, not organization credentials or Paperclip tokens.
- Paperclip base URLs must be valid HTTPS URLs in production; localhost/insecure HTTP is allowed only in explicit development configuration.
- Paperclip responses are size-capped and timeout-bound; errors are normalized before reaching the LLM so secrets are not echoed.
- Tool arguments are validated with schemas before any Paperclip call.
- Audit records store summaries and digests rather than raw secret-bearing payloads.
- Cross-tenant tests must verify that users cannot read or mutate another organization's instances, calls, billing, or audit data.

## Reliability and failure handling

- If Twilio cannot reach the Worker, the call fails before pickup; no partial state is expected.
- If entitlement or quota checks block service, TwiML plays a short unavailable/quota message rather than connecting the expensive voice session.
- If the Paperclip instance is unreachable, the assistant can still explain the connection problem and use cached dashboard metadata, but does not invent live status.
- If the LLM provider fails mid-call, the assistant apologizes and offers to retry or end the call; the failure is attached to the call record.
- Durable Object state must tolerate WebSocket reconnects by using call/session ids and sequence numbers.
- Background persistence failures do not interrupt the caller unless they affect the requested Paperclip action.
- Every external call has explicit timeouts. Voice responses favor concise partial answers over long waits.

## Testing and verification

Implementation verification includes:

- unit tests for tenant authorization, credential encryption, PIN verification/lockout, Twilio signature validation, confirmation state transitions, and tool argument validation;
- mocked Paperclip API tests for each voice tool;
- mocked Paddle webhook tests for entitlement transitions and idempotent delivery handling;
- Durable Object/WebSocket tests with simulated Conversation Relay messages;
- React dashboard smoke tests for onboarding and call detail rendering;
- end-to-end local test using Twilio's documented webhook shape or a local simulator;
- final live test against `https://clippy.programmerq.dev` and a real Twilio number once credits are available.

## Hackathon success criteria

The demo should show, in under three minutes:

1. a live phone call in the first 10–15 seconds;
2. caller authentication;
3. a real answer derived from the live Paperclip instance;
4. one useful write action with explicit confirmation;
5. the result appearing in Paperclip and in the SaaS audit/transcript;
6. a short explanation that installation is free, limited voice evaluation is free, and production usage is subscription-gated;
7. the multi-tenant organization dashboard.

## Deployment and distribution

- Public GitHub repository with an open-source license; MIT is the proposed default.
- Monorepo layout with the Worker/dashboard and Paperclip plugin package separated but versioned together.
- Cloudflare deployment through Wrangler; D1 migrations and Durable Object bindings checked into configuration.
- Twilio number webhooks point to the deployed Worker.
- Paddle uses sandbox mode for development and hackathon judging; live mode is a later operational decision.
- npm publication of the Paperclip plugin is desirable but not required for the first local demo because Paperclip supports local-path installs.

## Proposed monorepo shape

```text
clippy-voice/
  apps/
    web/                  # React dashboard static assets
    worker/               # Cloudflare Worker API, auth, Twilio, DOs
  packages/
    paperclip-client/     # typed Paperclip REST client and schemas
    paperclip-plugin/     # @clippy-voice/paperclip-plugin
    shared/               # shared types/constants
  docs/
  drizzle/ or migrations/
  wrangler config(s)
  package.json / pnpm workspace
```

## Calls made by the designer

These are not user commitments; they are implementation defaults open to correction:

- Working product name: Clippy Voice.
- Public repo license: MIT.
- Package ecosystem: TypeScript + pnpm workspaces.
- Router: Hono.
- Dashboard: Vite + React, no server-side rendering for Phase 1.
- Database access: Drizzle/D1 unless Better Auth's native D1 support is clearly simpler during implementation.
- LLM: OpenAI-compatible API, configurable provider/model; Cloudflare AI Gateway optional.
- Telephony ownership: platform-controlled Twilio account for the hackathon, with manual number assignment rather than automatic purchasing; free organizations use outbound/shared access rather than dedicated numbers.
- Plugin is free; usage-limited voice evaluation is free, while the paid Paddle subscription gates sustained/production voice use, not installation or basic connection status.

## Open implementation questions intentionally left to the builder

- Exact Better Auth/D1 adapter path after a small scaffold verification.
- Exact OpenAI-compatible default model based on cost/latency/tool-calling reliability.
- Whether the Paperclip plugin can automate more setup safely without over-relying on alpha APIs.
- Exact plan price and usage limits; Paddle sandbox placeholders are sufficient for the hackathon.
- Whether pause/resume agent is enabled by default or behind an admin toggle after seeing Paperclip permission behavior.

## Builder check

No separate general-purpose subagent tool was available in this session, so this document was reviewed from the perspective of a builder who could not ask follow-up questions. Important potentially ambiguous areas were either resolved above or explicitly left to the builder when a wrong guess would not change the product design.
