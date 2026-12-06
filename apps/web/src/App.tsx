import React, { useEffect, useState, type ReactNode } from "react";
import { initializePaddle, type Paddle } from "@paddle/paddle-js";
import { Activity, Building2, Copy, CreditCard, KeyRound, LayoutDashboard, Link2, Menu, Phone, ShieldCheck, User, Users, Zap } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import "./styles.css";

type Page = "overview" | "account" | "team" | "connect" | "voice" | "billing" | "activity";
type Overview = { entitlement?: Record<string, unknown>; subscription?: Record<string, unknown> | null; usage?: Record<string, number>; instances?: Array<Record<string, unknown>> };

async function api(path: string, options: RequestInit = {}) {
  const response = await fetch(path, { credentials: "include", ...options, headers: { "Content-Type": "application/json", ...(options.headers ?? {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? body.message ?? `Request failed (${response.status})`);
  return body;
}

function numberValue(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <Label className="w-full flex-col items-start gap-1.5">
    <span>{label}</span>
    {children}
  </Label>;
}

function EmptyState({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-dashed bg-muted/40 px-4 py-8 text-center text-sm text-muted-foreground">{children}</div>;
}

function UsageMeter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return <div className="space-y-2">
    <div className="flex items-center justify-between text-sm"><span className="text-muted-foreground">{label}</span><span className="font-medium">{used} / {limit}</span></div>
    <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${percent}%` }} /></div>
  </div>;
}

function StatCard({ icon, label, value, detail }: { icon: ReactNode; label: string; value: string; detail: string }) {
  return <Card size="sm" className="bg-background/80 backdrop-blur">
    <CardContent className="flex items-center gap-3">
      <div className="flex size-10 items-center justify-center rounded-2xl bg-primary/10 text-primary">{icon}</div>
      <div><div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div><div className="text-xl font-semibold">{value}</div><div className="text-xs text-muted-foreground">{detail}</div></div>
    </CardContent>
  </Card>;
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
  const [page, setPage] = useState<Page>("overview");
  const [menuOpen, setMenuOpen] = useState(false);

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

  async function copyInstanceId(instanceId: string) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(instanceId);
      setNotice("Instance ID copied.");
    } catch {
      setNotice("Clipboard unavailable. Select the instance ID field and copy it manually.");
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

  const entitlement = overview?.entitlement ?? {};
  const usage = overview?.usage ?? {};
  const instances = overview?.instances ?? [];
  const tier = String(entitlement.tier ?? "free");
  const voiceSeconds = numberValue(usage.voiceSeconds);
  const writeActions = numberValue(usage.writeActions);
  const outboundCalls = numberValue(usage.outboundCalls);

  const pages: Array<{ id: Page; label: string; icon: ReactNode }> = [
    { id: "overview", label: "Overview", icon: <LayoutDashboard className="size-4" /> },
    { id: "account", label: "Account", icon: <User className="size-4" /> },
    { id: "team", label: "Team access", icon: <Users className="size-4" /> },
    { id: "connect", label: "Connect Paperclip", icon: <Link2 className="size-4" /> },
    { id: "voice", label: "Voice access", icon: <KeyRound className="size-4" /> },
    { id: "billing", label: "Billing", icon: <CreditCard className="size-4" /> },
    { id: "activity", label: "Activity", icon: <Activity className="size-4" /> },
  ];
  const navigation = <nav className="space-y-1">{pages.map((item) => <button key={item.id} type="button" onClick={() => { setPage(item.id); setMenuOpen(false); }} className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left text-sm font-medium transition ${page === item.id ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>{item.icon}{item.label}</button>)}</nav>;

  return <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,color-mix(in_oklch,var(--primary)_14%,transparent),transparent_34rem),linear-gradient(to_bottom,var(--background),color-mix(in_oklch,var(--muted)_55%,var(--background)))]">
    <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8">
      <header className="flex items-center gap-3 rounded-[2rem] border bg-card/85 p-4 shadow-sm backdrop-blur">
        <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
          <SheetTrigger asChild><Button variant="outline" size="icon" className="lg:hidden" aria-label="Open navigation"><Menu className="size-4" /></Button></SheetTrigger>
          <SheetContent side="left" className="w-80 overflow-y-auto p-5"><SheetHeader className="mb-6"><SheetTitle>Clippy Voice</SheetTitle><SheetDescription>Paperclip operations by phone</SheetDescription></SheetHeader>{navigation}</SheetContent>
        </Sheet>
        <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><Zap className="size-4 text-primary" /><h1 className="truncate text-2xl font-semibold tracking-tight">Clippy Voice</h1></div><p className="text-sm text-muted-foreground">Audited Paperclip operations by phone</p></div>
        <Badge variant="outline" className="capitalize">{tier} plan</Badge>
      </header>

      {notice && <Alert><Activity className="size-4" /><AlertTitle>Status</AlertTitle><AlertDescription>{notice}</AlertDescription></Alert>}

      <section hidden={page !== "overview"} className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={<Building2 className="size-5" />} label="Instances" value={`${instances.length} / ${numberValue(entitlement.maxInstances, 1)}`} detail="Paperclip connections" />
        <StatCard icon={<Phone className="size-5" />} label="Voice usage" value={`${Math.floor(voiceSeconds / 60)}m`} detail={`${numberValue(entitlement.maxVoiceSecondsPerMonth, 300)} seconds monthly cap`} />
        <StatCard icon={<ShieldCheck className="size-5" />} label="Write actions" value={String(writeActions)} detail={`${numberValue(entitlement.maxWriteActionsPerMonth, 10)} confirmed monthly`} />
        <StatCard icon={<Users className="size-5" />} label="Organizations" value={String(organizations.length)} detail="Teams you can access" />
      </section>

      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <aside className="space-y-6">
          <div className="sticky top-6 hidden rounded-3xl border bg-card/85 p-3 shadow-sm lg:block">{navigation}</div>
        </aside>

        <div key={organizationId} className="space-y-6">
          <Card hidden={page !== "account"}>
            <CardHeader><CardTitle>Account</CardTitle><CardDescription>Sign in and choose the organization you want to manage.</CardDescription></CardHeader>
            <CardContent className="space-y-4">
              <Field label="Name"><Input placeholder="Ada Lovelace" value={name} onChange={(e) => setName(e.target.value)} /></Field>
              <Field label="Email"><Input placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
              <Field label="Password"><Input placeholder="••••••••" type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
              <div className="grid grid-cols-2 gap-2"><Button onClick={() => void auth("sign-up").catch((e) => setNotice(e.message))}>Sign up</Button><Button variant="secondary" onClick={() => void auth("sign-in").catch((e) => setNotice(e.message))}>Sign in</Button></div>
              <Separator />
              <form className="space-y-3" onSubmit={(e) => void createOrganization(e).catch((error) => setNotice(error.message))}>
                <Field label="New organization"><Input name="orgName" placeholder="Acme Operations" required /></Field>
                <Field label="Slug"><Input name="orgSlug" placeholder="acme-operations" required /></Field>
                <Button className="w-full">Create organization</Button>
              </form>
              <Separator />
              <div className="space-y-2">
                <Label>Your organizations</Label>
                {organizations.length === 0 ? <EmptyState>No organizations loaded yet.</EmptyState> : organizations.map((org) => <button key={String(org.id)} className={`w-full rounded-2xl border px-3 py-2 text-left text-sm transition hover:bg-muted ${String(org.id) === organizationId ? "border-primary bg-primary/10" : "bg-background"}`} onClick={() => setOrganizationId(String(org.id))} type="button"><span className="block font-medium">{String(org.name)}</span><span className="block truncate text-xs text-muted-foreground">{String(org.id)}</span></button>)}
              </div>
            </CardContent>
          </Card>

          <Card hidden={page !== "team"}>
            <CardHeader><CardTitle>Team access</CardTitle><CardDescription>Invite operators or accept an invitation.</CardDescription></CardHeader>
            <CardContent className="space-y-4">
              <form className="space-y-3" onSubmit={(e) => void submitForm(e)}>
                <input type="hidden" name="action" value="invite" />
                <Field label="Member email"><Input name="inviteEmail" type="email" placeholder="member@example.com" required disabled={!organizationId} /></Field>
                <Field label="Role"><select className="h-8 w-full rounded-2xl border border-transparent bg-input/50 px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30" name="inviteRole" defaultValue="member"><option value="member">member</option><option value="admin">admin</option></select></Field>
                <Button className="w-full" disabled={!organizationId}>Invite member</Button>
              </form>
              <Separator />
              <form className="space-y-3" onSubmit={(e) => void submitForm(e)}>
                <input type="hidden" name="action" value="accept" />
                <Field label="Invitation ID"><Input name="invitationId" placeholder="invitation id" required /></Field>
                <Button variant="secondary" className="w-full">Accept invitation</Button>
              </form>
            </CardContent>
          </Card>

          <section className="space-y-6">
            <Card hidden={page !== "connect"}>
              <CardHeader><CardTitle className="flex items-center gap-2"><Link2 className="size-4" /> Connect Paperclip</CardTitle><CardDescription>Connect a company-scoped Paperclip API token. Tokens are encrypted and never shown again.</CardDescription></CardHeader>
              <CardContent><form className="space-y-3" onSubmit={(e) => void submitForm(e)}>
                <input type="hidden" name="action" value="connect" />
                <Field label="Display name"><Input name="name" placeholder="Production Paperclip" required disabled={!organizationId} /></Field>
                <Field label="Company ID"><Input name="companyId" placeholder="Paperclip company ID" required disabled={!organizationId} /></Field>
                <Field label="Base URL"><Input name="baseUrl" placeholder="https://clippy.programmerq.dev" required disabled={!organizationId} /></Field>
                <Field label="API token"><Input name="token" placeholder="Paperclip API token" type="password" required disabled={!organizationId} /></Field>
                <Button className="w-full" disabled={!organizationId}>Connect instance</Button>
              </form></CardContent>
            </Card>

            <Card hidden={page !== "voice"}>
              <CardHeader><CardTitle className="flex items-center gap-2"><KeyRound className="size-4" /> Voice access</CardTitle><CardDescription>Authorize a caller phone number and generate plugin pairing codes.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <form className="space-y-3" onSubmit={(e) => void submitForm(e)}>
                  <input type="hidden" name="action" value="pin" />
                  <Field label="Phone number"><Input name="phoneNumber" placeholder="+15551234567" required disabled={!organizationId} /></Field>
                  <Field label="PIN"><Input name="pin" placeholder="4-8 digit PIN" pattern="\d{4,8}" required disabled={!organizationId} /></Field>
                  <Button className="w-full" disabled={!organizationId}>Save voice PIN</Button>
                </form>
                <Separator />
                <form className="space-y-3" onSubmit={(e) => void submitForm(e)}>
                  <input type="hidden" name="action" value="pair" />
                  <Field label="Instance ID (optional)"><Input name="instanceId" placeholder="Use first connected instance" disabled={!organizationId} /></Field>
                  <Button variant="secondary" className="w-full" disabled={!organizationId}>Generate plugin pairing code</Button>
                </form>
              </CardContent>
            </Card>
          </section>

          <Card hidden={page !== "billing"}>
            <CardHeader><CardTitle className="flex items-center gap-2"><CreditCard className="size-4" /> Billing</CardTitle><CardDescription>Free tier includes limited monthly usage. Upgrade when the team is ready for production voice operations.</CardDescription></CardHeader>
            <CardContent className="grid gap-5 lg:grid-cols-[1fr_auto] lg:items-center">
              <div className="grid gap-4 sm:grid-cols-3">
                <UsageMeter label="Voice seconds" used={voiceSeconds} limit={numberValue(entitlement.maxVoiceSecondsPerMonth, 300)} />
                <UsageMeter label="Confirmed writes" used={writeActions} limit={numberValue(entitlement.maxWriteActionsPerMonth, 10)} />
                <UsageMeter label="Outbound calls" used={outboundCalls} limit={numberValue(entitlement.maxOutboundCallsPerMonth, 5)} />
              </div>
              <Button size="lg" onClick={() => void checkout().catch((e) => setNotice(e.message))} disabled={!organizationId}>Upgrade with Paddle</Button>
            </CardContent>
          </Card>

          <Card hidden={!["overview", "connect"].includes(page)}>
            <CardHeader><CardTitle>Connected instances</CardTitle><CardDescription>Validate connectivity and place outbound test calls.</CardDescription></CardHeader>
            <CardContent>
              {instances.length === 0 ? <EmptyState>No Paperclip instances connected yet.</EmptyState> : <div className="grid gap-4 xl:grid-cols-2">{instances.map((instance) => <div className="rounded-3xl border bg-muted/20 p-4" key={String(instance.id)}>
                <div className="mb-3 flex items-start justify-between gap-3"><div><h3 className="font-medium">{String(instance.name)}</h3><p className="truncate text-sm text-muted-foreground">{String(instance.base_url)}</p></div><Badge variant={String(instance.status) === "connected" ? "secondary" : "outline"}>{String(instance.status)}</Badge></div>
                <div className="mb-3 flex gap-2">
                  <Input readOnly value={String(instance.id)} className="font-mono text-xs" aria-label="Instance ID" />
                  <Button type="button" variant="outline" size="icon" aria-label="Copy instance ID" onClick={() => void copyInstanceId(String(instance.id))}><Copy className="size-4" /></Button>
                </div>
                <form className="flex gap-2" onSubmit={(e) => void submitForm(e)}>
                  <input type="hidden" name="action" value="outbound" />
                  <input type="hidden" name="instanceId" value={String(instance.id)} />
                  <Input name="to" placeholder="+15551234567" required />
                  <Button variant="secondary"><Phone className="size-4" /> Test call</Button>
                </form>
              </div>)}</div>}
            </CardContent>
          </Card>

          <section hidden={page !== "activity"} className="grid gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>Recent calls</CardTitle><CardDescription>Latest inbound and outbound voice sessions.</CardDescription></CardHeader>
              <CardContent>{calls.length === 0 ? <EmptyState>No calls yet.</EmptyState> : <Table><TableHeader><TableRow><TableHead>Status</TableHead><TableHead>Route</TableHead><TableHead>Duration</TableHead></TableRow></TableHeader><TableBody>{calls.map((call) => <TableRow key={String(call.id)}><TableCell><Badge variant="outline">{String(call.status)}</Badge></TableCell><TableCell className="max-w-56 truncate">{String(call.from_number)} → {String(call.to_number)}</TableCell><TableCell>{numberValue(call.duration_seconds)}s</TableCell></TableRow>)}</TableBody></Table>}</CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Write audit</CardTitle><CardDescription>Confirmed Paperclip mutations initiated by voice.</CardDescription></CardHeader>
              <CardContent>{audit.length === 0 ? <EmptyState>No confirmed write actions yet.</EmptyState> : <Table><TableHeader><TableRow><TableHead>Action</TableHead><TableHead>Result</TableHead><TableHead>Time</TableHead></TableRow></TableHeader><TableBody>{audit.map((row) => <TableRow key={String(row.id)}><TableCell><Badge variant="secondary">{String(row.action)}</Badge></TableCell><TableCell className="max-w-40 truncate">{String(row.result)}</TableCell><TableCell className="text-muted-foreground">{String(row.created_at)}</TableCell></TableRow>)}</TableBody></Table>}</CardContent>
            </Card>
          </section>
        </div>
      </div>
    </div>
  </main>;
}
