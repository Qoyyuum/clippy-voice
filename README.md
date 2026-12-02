# Clippy Voice

Multi-tenant voice AI assistant for operating Paperclip instances by phone.

Clippy Voice is a Cloudflare-native SaaS. Organizations sign up through Better Auth, connect a Paperclip instance, install a free thin Paperclip connector plugin, and use a Twilio Conversation Relay voice assistant to inspect and safely operate Paperclip. Write operations require exact voice/DTMF confirmation and are audit logged. Paddle supplies paid subscription entitlement; every organization starts on a limited free tier.

## Repository layout

- `apps/worker` — Hono Cloudflare Worker, Better Auth organizations, Paddle webhooks, Twilio webhooks, Durable Object voice sessions, tenant APIs.
- `apps/web` — React/Vite dashboard served by the Worker.
- `packages/paperclip-client` — typed Paperclip REST client.
- `packages/paperclip-plugin` — free thin Paperclip connector/onboarding plugin.
- `packages/shared` — shared security/time/id primitives.
- `docs/deployment.md` — deployment and demo setup.
- `docs/superpowers/specs` — approved Phase 1 design.

## Verify

```sh
corepack pnpm install
corepack pnpm -r typecheck
corepack pnpm -r test
corepack pnpm -r build
```

See `docs/deployment.md` for Cloudflare, Paddle, Twilio, Paperclip, and hackathon submission setup.
