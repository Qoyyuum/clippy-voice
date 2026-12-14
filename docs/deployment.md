# Clippy Voice deployment

## Architecture

Clippy Voice is a Cloudflare-native multi-tenant SaaS:

- Cloudflare Worker: Better Auth, tenant APIs, Paddle webhooks, Twilio webhooks, Conversation Relay WebSocket endpoint.
- D1: users, organizations, connected Paperclip instances, voice access profiles, calls, audit rows, billing mirror, usage counters.
- Durable Object `CallSession`: one live voice session, PIN verification, LLM orchestration, exact-payload write confirmation, usage persistence.
- Workers Static Assets: React dashboard.
- Paperclip plugin package: free thin onboarding/status connector. Voice operations use the Paperclip REST API directly because the plugin runtime is alpha.

## Required accounts

1. Cloudflare account with Workers, D1, and Static Assets enabled.
2. Twilio upgraded account with Conversation Relay access and a voice-capable number.
3. Paddle Billing sandbox or production account.
4. OpenAI-compatible API account.
5. Paperclip instance, for example `https://clippy.programmerq.dev`, plus a Paperclip API token and company ID.

## Local setup

```sh
corepack pnpm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars
# fill apps/worker/.dev.vars
corepack pnpm -r typecheck
corepack pnpm -r test
corepack pnpm -r build
```

Start the API:

```sh
cd apps/worker
corepack pnpm wrangler dev
```

For another terminal, apply local D1 migrations:

```sh
cd apps/worker
corepack pnpm wrangler d1 migrations apply clippy-voice --local
```

The dashboard is built into `apps/web/dist` and served by the same Worker. For UI development only:

```sh
cd apps/web
corepack pnpm dev
```

## Secrets

Never commit `.dev.vars`. Set production values with `wrangler secret put` from `apps/worker`:

| Secret | Purpose |
|---|---|
| `BETTER_AUTH_SECRET` | Better Auth signing secret, at least 32 random bytes |
| `TOKEN_ENCRYPTION_KEY_V1` | base64-encoded 32-byte AES-GCM key for Paperclip tokens |
| `TWILIO_ACCOUNT_SID` | platform Twilio account SID |
| `TWILIO_AUTH_TOKEN` | validates inbound signatures and creates outbound calls |
| `OPENROUTER_API_KEY` | preferred OpenRouter LLM key for the voice agent |
| `OPENAI_API_KEY` | optional fallback OpenAI-compatible LLM key |
| `PADDLE_CLIENT_TOKEN` | Paddle.js client token |
| `PADDLE_WEBHOOK_SECRET` | Paddle notification endpoint secret |
| `PADDLE_API_KEY` | optional reserved server-side Paddle API key |
| `PLATFORM_ADMIN_SECRET` | required for platform-operator phone-number assignment API calls |

Public/non-secret vars in `wrangler.jsonc` include `BETTER_AUTH_URL`, `TWILIO_DEFAULT_FROM_NUMBER`, `OPENROUTER_BASE_URL`, `OPENROUTER_MODEL`, `OPENAI_BASE_URL`, `OPENAI_MODEL`, `PADDLE_ENVIRONMENT`, and `PADDLE_PRICE_ID`. If `OPENROUTER_API_KEY` is set, the voice agent uses the OpenRouter base/model; otherwise it falls back to the OpenAI-compatible settings. Set `ENABLE_DEV_MIGRATIONS` only for local development; it also relaxes Twilio signature rejection for local simulation.

Generate keys:

```sh
openssl rand -base64 32
```

## Cloudflare deployment

Create D1 once:

```sh
cd apps/worker
corepack pnpm wrangler d1 create clippy-voice
```

Copy the returned `database_id` into the `env.production` D1 binding in `wrangler.jsonc`, then:

```sh
corepack pnpm --filter web build
corepack pnpm wrangler d1 migrations apply clippy-voice --remote
corepack pnpm wrangler secret put BETTER_AUTH_SECRET
corepack pnpm wrangler secret put TOKEN_ENCRYPTION_KEY_V1
corepack pnpm wrangler secret put TWILIO_ACCOUNT_SID
corepack pnpm wrangler secret put TWILIO_AUTH_TOKEN
corepack pnpm wrangler secret put OPENROUTER_API_KEY
# optional fallback: corepack pnpm wrangler secret put OPENAI_API_KEY
corepack pnpm wrangler secret put PADDLE_CLIENT_TOKEN
corepack pnpm wrangler secret put PADDLE_WEBHOOK_SECRET
corepack pnpm wrangler secret put PLATFORM_ADMIN_SECRET
corepack pnpm wrangler deploy --env production
```

Set production `BETTER_AUTH_URL` to the deployed HTTPS Worker/custom-domain URL before deploying.

## Paddle setup

1. Create a monthly subscription product and price.
2. Put the price ID in `PADDLE_PRICE_ID`.
3. Create a notification destination pointing to `https://<worker-host>/api/webhooks/paddle` and subscribe to `subscription.activated`, `subscription.created`, `subscription.updated`, `subscription.canceled`, `subscription.paused`, and payment-failure events you want mirrored.
4. Save the endpoint secret as `PADDLE_WEBHOOK_SECRET`.
5. Paddle checkout sends `organizationId` in checkout custom data; webhooks use it to mirror subscription state. Verify this field name in the live Paddle event and adjust `processPaddleEvent` if your checkout serializes it differently.


For a minimal Twilio/OpenRouter voice test before Paperclip is running, configure a Twilio number voice webhook as `POST https://<worker-host>/twilio/voice/demo`. That endpoint uses the standalone demo Conversation Relay agent and does not require a Paperclip instance or voice PIN. The production inbound agent remains `POST https://<worker-host>/twilio/voice/incoming`.

## Twilio setup

Manual platform-operator flow for the hackathon:

1. Buy or choose a voice number in the upgraded Twilio account.
2. Set its voice webhook to `POST https://<worker-host>/twilio/voice/incoming`.
3. Set the status callback to `POST https://<worker-host>/twilio/status`.
4. In the dashboard, assign that number to a paid organization by calling `/api/orgs/:organizationId/phone-numbers/assign` with the `x-platform-admin` header; organization admins cannot claim arbitrary Twilio numbers themselves.
5. Free organizations use `TWILIO_DEFAULT_FROM_NUMBER` for limited outbound test/demo calls and do not receive dedicated inbound numbers.

Conversation Relay uses the `<Connect><ConversationRelay>` TwiML returned by those routes and opens `wss://<worker-host>/twilio/conversation-relay/<callReference>`.

## Paperclip setup

1. In Paperclip, create a board/API token that can read agents, issues, routines, and activity and perform only the intended operational writes.
2. In Clippy Voice, create an organization, connect the Paperclip instance with company ID, HTTPS base URL, and token.
3. Generate a pairing code.
4. Install the free `@clippy-voice/paperclip-plugin` package in Paperclip, configure the SaaS URL and pairing code, and complete pairing from its page.
5. Save each caller's E.164 phone number and 4–8 digit PIN in Voice access. Keypad entry ends with `#`; speech can say the PIN.
6. Place an outbound test call from the instance card.

The Paperclip token is AES-GCM encrypted before storage. It is never returned to the browser and is not included in LLM prompts.

## Voice safety contract

Read operations may answer directly. Write operations are never executed immediately. Clippy Voice restates the exact action and payload; only the exact spoken word `confirm` or DTMF `1` executes the originally stored payload. Any changed sentence, cancellation, timeout, interruption, or ambiguity cancels it. Forbidden voice operations are deletion, termination, credential rotation, permission changes, and billing changes.

## Hackathon submission checklist

- Public repository with MIT license.
- Deployed Worker/custom domain.
- Working Twilio voice number or outbound demo trigger.
- Demo video under 3 minutes; ideally show a live call in the first 10–15 seconds.
- Explain multi-tenant SaaS, Better Auth organizations, Paddle free/paid entitlement, Paperclip plugin pairing, confirmed write actions, audit logs, and Cloudflare architecture.
- Show one read operation (`list blocked work` or agent status) and one confirmed write (`comment on issue` or `wake agent`).
- State clearly that the Paperclip plugin is free and the hosted voice service is the paid product.
