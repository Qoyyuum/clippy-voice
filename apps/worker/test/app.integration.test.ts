import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { createBillingCheckoutToken, processPaddleEvent } from "../src/billing";
import type { WorkerEnv } from "../src/auth";

function sqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("src/schema.sql", "utf8"));
  function statement(sql: string, values: unknown[] = []) {
    return {
      bind(...bound: unknown[]) { return statement(sql, bound); },
      async all() {
        const results = sqlite.prepare(sql).all(...values as never[]);
        return { results, success: true, meta: {} };
      },
      async first() {
        return sqlite.prepare(sql).get(...values as never[]) ?? null;
      },
      async run() {
        const result = sqlite.prepare(sql).run(...values as never[]);
        return { success: true, results: [], meta: { changes: result.changes, last_row_id: result.lastInsertRowid } };
      },
    };
  }
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: Array<ReturnType<typeof statement>>) => Promise.all(statements.map((item) => item.all())),
    exec: async (sql: string) => { sqlite.exec(sql); },
  } as unknown as D1Database;
}

function env(db: D1Database): WorkerEnv {
  return {
    DB: db,
    CALL_SESSION: { idFromName: () => ({}), get: () => ({ fetch: async () => new Response("not implemented") }) } as never,
    BETTER_AUTH_SECRET: "integration-test-secret-integration-test-secret",
    BETTER_AUTH_URL: "http://localhost:8787",
    TOKEN_ENCRYPTION_KEY_V1: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    TWILIO_ACCOUNT_SID: "ACtest",
    TWILIO_AUTH_TOKEN: "twilio-test",
    TWILIO_DEFAULT_FROM_NUMBER: "+15550000000",
    ENABLE_DEV_MIGRATIONS: "true",
  };
}

describe("Worker integration", () => {
  it("signs up a user and creates a Better Auth organization in D1", async () => {
    const testEnv = env(sqliteD1());
    const app = createApp(testEnv);
    const signup = await app.fetch(new Request("http://localhost/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "owner@example.com", password: "correct-horse-battery", name: "Owner" }),
    }), testEnv as never, {} as never);
    expect(signup.status).toBeLessThan(300);
    const cookie = signup.headers.get("set-cookie")?.split(";")[0];
    expect(cookie).toBeTruthy();
    const createOrg = await app.fetch(new Request("http://localhost/api/auth/organization/create", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: cookie! },
      body: JSON.stringify({ name: "Demo Org", slug: "demo-org" }),
    }), testEnv as never, {} as never);
    expect(createOrg.status).toBeLessThan(300);
    const orgBody = await createOrg.json() as Record<string, unknown>;
    const organizationId = String(orgBody.id ?? (orgBody.organization as Record<string, unknown> | undefined)?.id);
    expect(organizationId).toBeTruthy();
    const overview = await app.fetch(new Request(`http://localhost/api/orgs/${organizationId}/overview`, { headers: { cookie: cookie! } }), testEnv as never, {} as never);
    expect(overview.status).toBe(200);
    const crossTenant = await app.fetch(new Request("http://localhost/api/orgs/org_other/overview", { headers: { cookie: cookie! } }), testEnv as never, {} as never);
    expect(crossTenant.status).toBe(403);
    vi.stubGlobal("fetch", async () => new Response("[]", { status: 200 }));
    const instanceResponse = await app.fetch(new Request(`http://localhost/api/orgs/${organizationId}/instances`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: cookie! },
      body: JSON.stringify({ name: "Demo", companyId: "company-1", baseUrl: "http://localhost:9", token: "paperclip-secret" }),
    }), testEnv as never, {} as never);
    expect(instanceResponse.status).toBe(201);
    const instanceBody = await instanceResponse.json() as { instance: Record<string, unknown> };
    expect(JSON.stringify(instanceBody)).not.toContain("paperclip-secret");
    expect(instanceBody.instance.encrypted_token).toBeUndefined();
    vi.unstubAllGlobals();
  });


  it("supports organization invitation and member access", async () => {
    const testEnv = env(sqliteD1());
    const app = createApp(testEnv);
    const signupOwner = await app.fetch(new Request("http://localhost/api/auth/sign-up/email", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "owner2@example.com", password: "correct-horse-battery", name: "Owner" }),
    }), testEnv as never, {} as never);
    const ownerCookie = signupOwner.headers.get("set-cookie")?.split(";")[0]!;
    const createOrg = await app.fetch(new Request("http://localhost/api/auth/organization/create", {
      method: "POST", headers: { "content-type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ name: "Invite Org", slug: "invite-org" }),
    }), testEnv as never, {} as never);
    const orgBody = await createOrg.json() as Record<string, unknown>;
    const organizationId = String(orgBody.id ?? (orgBody.organization as Record<string, unknown> | undefined)?.id);
    const invite = await app.fetch(new Request("http://localhost/api/auth/organization/invite-member", {
      method: "POST", headers: { "content-type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ organizationId, email: "member@example.com", role: "member" }),
    }), testEnv as never, {} as never);
    expect(invite.status).toBeLessThan(300);
    const invitation = await invite.json() as { id?: string };
    const signupMember = await app.fetch(new Request("http://localhost/api/auth/sign-up/email", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "member@example.com", password: "correct-horse-battery", name: "Member" }),
    }), testEnv as never, {} as never);
    const memberCookie = signupMember.headers.get("set-cookie")?.split(";")[0]!;
    const accept = await app.fetch(new Request("http://localhost/api/auth/organization/accept-invitation", {
      method: "POST", headers: { "content-type": "application/json", cookie: memberCookie },
      body: JSON.stringify({ invitationId: invitation.id }),
    }), testEnv as never, {} as never);
    expect(accept.status).toBeLessThan(300);
    const overview = await app.fetch(new Request(`http://localhost/api/orgs/${organizationId}/overview`, { headers: { cookie: memberCookie } }), testEnv as never, {} as never);
    expect(overview.status).toBe(200);
  });


  it("processes Paddle subscriptions only for signed or already linked checkouts", async () => {
    const db = sqliteD1();
    const secret = "integration-test-secret-integration-test-secret";
    await db.prepare("INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)").bind("org_1", "Org", "org-1", 1).run();
    const token = await createBillingCheckoutToken("org_1", secret);
    const event = (id: string, status: string, occurredAt: string, checkoutToken = token) => ({
      event_id: id,
      event_type: "subscription.updated",
      occurred_at: occurredAt,
      data: { id: "sub_1", customer_id: "cus_1", status, custom_data: { organizationId: "org_1", checkoutToken }, items: [{ price: { id: "price_1" } }] },
    });
    await processPaddleEvent(db, event("evt_bad", "active", "2026-01-01T00:00:00.000Z", "forged"), secret);
    expect(await db.prepare("SELECT * FROM billing_subscriptions WHERE organization_id = ?").bind("org_1").first()).toBeNull();
    await processPaddleEvent(db, event("evt_active", "active", "2026-01-02T00:00:00.000Z"), secret);
    expect((await db.prepare("SELECT status FROM billing_subscriptions WHERE organization_id = ?").bind("org_1").first() as { status: string }).status).toBe("active");
    await processPaddleEvent(db, event("evt_stale", "past_due", "2026-01-01T00:00:00.000Z"), secret);
    expect((await db.prepare("SELECT status FROM billing_subscriptions WHERE organization_id = ?").bind("org_1").first() as { status: string }).status).toBe("active");
    await processPaddleEvent(db, event("evt_linked", "trialing", "2026-01-03T00:00:00.000Z", "old-secret-token"), secret);
    expect((await db.prepare("SELECT status FROM billing_subscriptions WHERE organization_id = ?").bind("org_1").first() as { status: string }).status).toBe("trialing");
  });
});
