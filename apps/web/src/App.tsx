import React, { useEffect, useState } from "react";
import { initializePaddle, type Paddle } from "@paddle/paddle-js";
import "./styles.css";

type Overview = { entitlement?: Record<string, unknown>; subscription?: Record<string, unknown> | null; usage?: Record<string, number>; instances?: Array<Record<string, unknown>> };

async function api(path: string, options: RequestInit = {}) {
  const response = await fetch(path, { credentials: "include", ...options, headers: { "Content-Type": "application/json", ...(options.headers ?? {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? body.message ?? `Request failed (${response.status})`);
  return body;
}

export function App() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [organizationId, setOrganizationId] = useState(() => localStorage.getItem("organizationId") ?? "");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [calls, setCalls] = useState<Array<Record<string, unknown>>>([]);
  const [audit, setAudit] = useState<Array<Record<string, unknown>>>([]);
  const [organizations, setOrganizations] = useState<Array<Record<string, unknown>>>([]);
  const [notice, setNotice] = useState("");
  const [paddle, setPaddle] = useState<Paddle | undefined>();

  useEffect(() => { localStorage.setItem("organizationId", organizationId); }, [organizationId]);
  useEffect(() => { void loadOrganizations().catch(() => undefined); }, []);
  useEffect(() => {
    if (!organizationId) return;
    void refresh().catch((error) => setNotice(error.message));
  }, [organizationId]);

  async function refresh() {
    if (!organizationId) return;
    setOverview(await api(`/api/orgs/${organizationId}/overview`));
    setCalls((await api(`/api/orgs/${organizationId}/calls`)).calls ?? []);
    setAudit((await api(`/api/orgs/${organizationId}/audit`)).audit ?? []);
  }

  async function auth(mode: "sign-in" | "sign-up") {
    const body = mode === "sign-up" ? { email, password, name } : { email, password };
    await api(`/api/auth/${mode}/email`, { method: "POST", body: JSON.stringify(body) });
    setNotice("Signed in.");
    await loadOrganizations();
  }

  async function loadOrganizations() {
    const result = await api("/api/auth/organization/list");
    const list = Array.isArray(result) ? result : result.organizations ?? [];
    setOrganizations(list);
    if (!organizationId && list[0]?.id) setOrganizationId(String(list[0].id));
  }

  async function createOrganization(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget).entries());
    const result = await api("/api/auth/organization/create", { method: "POST", body: JSON.stringify({ name: data.orgName, slug: data.orgSlug }) });
    const createdId = result?.id ?? result?.organization?.id;
    if (createdId) setOrganizationId(String(createdId));
    await loadOrganizations();
    setNotice("Organization created.");
  }

  async function submitForm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget).entries());
    const action = String(data.action);
    try {
      if (action === "connect") {
        await api(`/api/orgs/${organizationId}/instances`, { method: "POST", body: JSON.stringify({ name: data.name, companyId: data.companyId, baseUrl: data.baseUrl, token: data.token }) });
        setNotice("Paperclip instance connected.");
      }
      if (action === "pin") {
        await api(`/api/orgs/${organizationId}/voice-access/pin`, { method: "POST", body: JSON.stringify({ pin: data.pin, phoneNumber: data.phoneNumber }) });
        setNotice("Voice PIN saved.");
      }
      if (action === "invite") {
        const result = await api(`/api/auth/organization/invite-member`, { method: "POST", body: JSON.stringify({ organizationId, email: data.inviteEmail, role: data.inviteRole ?? "member" }) });
        setNotice(`Invitation created for ${result.email ?? data.inviteEmail}. Share invitation ID: ${result.id}`);
      }
      if (action === "accept") {
        await api(`/api/auth/organization/accept-invitation`, { method: "POST", body: JSON.stringify({ invitationId: data.invitationId }) });
        setNotice("Invitation accepted. Reloading organizations.");
        await loadOrganizations();
      }
      if (action === "pair") {
        const result = await api(`/api/orgs/${organizationId}/pairing-codes`, { method: "POST", body: JSON.stringify({ instanceId: data.instanceId }) });
        setNotice(`Pairing code: ${result.code}`);
      }
      if (action === "outbound") {
        const result = await api(`/api/orgs/${organizationId}/instances/${data.instanceId}/outbound-call`, { method: "POST", body: JSON.stringify({ to: data.to }) });
        setNotice(`Outbound call queued: ${result.callId}`);
      }
      (event.target as HTMLFormElement).reset();
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Request failed");
      await refresh().catch(() => undefined);
    }
  }

  async function checkout() {
    if (!organizationId) return setNotice("Select or create an organization before upgrading.");
    const config = await api("/api/billing/public-config");
    if (!config.clientToken || !config.priceId) return setNotice("Paddle is not configured yet.");
    const instance = paddle ?? await initializePaddle({ environment: config.environment, token: config.clientToken });
    setPaddle(instance);
    const { checkoutToken } = await api(`/api/orgs/${organizationId}/billing/checkout-token`);
    instance?.Checkout.open({ items: [{ priceId: config.priceId, quantity: 1 }], customData: { organizationId, checkoutToken } });
  }

  return <main>
    <header>
      <div><p className="eyebrow">Paperclip operations by phone</p><h1>Clippy Voice</h1></div>
      <p>Multi-tenant voice AI assistant with audited, confirmed write actions.</p>
    </header>
    {notice && <section className="notice">{notice}</section>}
    <section className="grid two">
      <article><h2>Account</h2>
        <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <input placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input placeholder="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <div className="row"><button onClick={() => void auth("sign-up").catch((e) => setNotice(e.message))}>Sign up</button><button onClick={() => void auth("sign-in").catch((e) => setNotice(e.message))}>Sign in</button></div>
        <label>Organization ID<input value={organizationId} onChange={(e) => setOrganizationId(e.target.value)} placeholder="org id" /></label>
        <form onSubmit={(e) => void createOrganization(e).catch((error) => setNotice(error.message))}><input name="orgName" placeholder="New organization name" required /><input name="orgSlug" placeholder="organization-slug" required /><button>Create organization</button></form>
        {organizations.map((org) => <button key={String(org.id)} onClick={() => setOrganizationId(String(org.id))}>{String(org.name)}</button>)}
        <form onSubmit={(e) => void submitForm(e)}><input type="hidden" name="action" value="invite" /><input name="inviteEmail" type="email" placeholder="member@example.com" required /><select name="inviteRole"><option value="member">member</option><option value="admin">admin</option></select><button>Invite member</button></form>
        <form onSubmit={(e) => void submitForm(e)}><input type="hidden" name="action" value="accept" /><input name="invitationId" placeholder="Invitation ID" required /><button>Accept invitation</button></form>
      </article>
      <article><h2>Billing</h2>
        <p>Free tier: one instance, five voice minutes monthly, ten confirmed writes. Upgrade for production limits and dedicated numbers.</p>
        <pre>{JSON.stringify({ entitlement: overview?.entitlement, usage: overview?.usage }, null, 2)}</pre>
        <button onClick={() => void checkout().catch((e) => setNotice(e.message))}>Upgrade with Paddle</button>
      </article>
    </section>
    <section className="grid two">
      <article><h2>Connect Paperclip</h2><form onSubmit={(e) => void submitForm(e)}>
        <input type="hidden" name="action" value="connect" />
        <input name="name" placeholder="Display name" required />
        <input name="companyId" placeholder="Paperclip company ID" required />
        <input name="baseUrl" placeholder="https://clippy.programmerq.dev" required />
        <input name="token" placeholder="Paperclip API token" type="password" required />
        <button>Connect instance</button>
      </form></article>
      <article><h2>Voice access</h2><form onSubmit={(e) => void submitForm(e)}>
        <input type="hidden" name="action" value="pin" />
        <input name="phoneNumber" placeholder="+15551234567" required />
        <input name="pin" placeholder="4-8 digit PIN" pattern="\d{4,8}" required />
        <button>Save voice PIN</button>
      </form>
      <form onSubmit={(e) => void submitForm(e)}>
        <input type="hidden" name="action" value="pair" />
        <input name="instanceId" placeholder="Instance ID (optional)" />
        <button>Generate plugin pairing code</button>
      </form></article>
    </section>
    <section><h2>Connected instances</h2><div className="cards">{(overview?.instances ?? []).map((instance) => <article key={String(instance.id)}>
      <h3>{String(instance.name)}</h3><p>{String(instance.base_url)}</p><p>Status: {String(instance.status)}</p><code>{String(instance.id)}</code>
      <form onSubmit={(e) => void submitForm(e)}><input type="hidden" name="action" value="outbound" /><input type="hidden" name="instanceId" value={String(instance.id)} /><input name="to" placeholder="+15551234567" required /><button>Place test call</button></form>
    </article>)}</div></section>
    <section className="grid two"><article><h2>Recent calls</h2>{calls.map((call) => <p key={String(call.id)}><strong>{String(call.status)}</strong> {String(call.from_number)} → {String(call.to_number)} ({Number(call.duration_seconds ?? 0)}s)</p>)}</article>
    <article><h2>Write audit</h2>{audit.map((row) => <p key={String(row.id)}><strong>{String(row.action)}</strong>: {String(row.result)} at {String(row.created_at)}</p>)}</article></section>
  </main>;
}
