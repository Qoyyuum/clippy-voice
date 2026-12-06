import { monthKey, newId, nowIso } from "@clippy-voice/shared";
import type { Entitlement, UsageCounter, UsageDecision } from "./billing";

export interface PaperclipInstanceRow {
  id: string;
  organization_id: string;
  company_id: string;
  name: string;
  base_url: string;
  encrypted_token: string;
  token_key_version: number;
  status: string;
  last_health_at: string | null;
  last_error: string | null;
  created_by_user_id: string;
  created_at: string;
  updated_at: string;
}

export async function getUsage(db: D1Database, organizationId: string, month = monthKey()): Promise<UsageCounter> {
  const row = await db.prepare("SELECT voice_seconds, write_actions, outbound_calls FROM usage_counters WHERE organization_id = ? AND month = ?").bind(organizationId, month).first<Record<string, number>>();
  return {
    voiceSeconds: Number(row?.voice_seconds ?? 0),
    writeActions: Number(row?.write_actions ?? 0),
    outboundCalls: Number(row?.outbound_calls ?? 0),
  };
}

export async function recordUsage(db: D1Database, organizationId: string, month: string, delta: Partial<UsageCounter>): Promise<void> {
  await db.prepare(`INSERT INTO usage_counters (organization_id, month, voice_seconds, write_actions, outbound_calls, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(organization_id, month) DO UPDATE SET
      voice_seconds = voice_seconds + excluded.voice_seconds,
      write_actions = write_actions + excluded.write_actions,
      outbound_calls = outbound_calls + excluded.outbound_calls,
      updated_at = excluded.updated_at`)
    .bind(organizationId, month, delta.voiceSeconds ?? 0, delta.writeActions ?? 0, delta.outboundCalls ?? 0, nowIso()).run();
}


export async function consumeUsage(db: D1Database, organizationId: string, month: string, entitlement: Entitlement, action: "outbound_call"): Promise<UsageDecision> {
  await recordUsage(db, organizationId, month, { outboundCalls: 1 });
  const usage = await getUsage(db, organizationId, month);
  const exceeded = usage.outboundCalls > entitlement.maxOutboundCallsPerMonth;
  if (exceeded) {
    await recordUsage(db, organizationId, month, { outboundCalls: -1 });
    return { allowed: false, reason: "Monthly outbound call limit reached" };
  }
  return { allowed: true };
}

export async function insertInstance(db: D1Database, input: { organizationId: string; companyId: string; name: string; baseUrl: string; encryptedToken: string; userId: string }): Promise<PaperclipInstanceRow> {
  const id = newId("instance");
  const now = nowIso();
  await db.prepare(`INSERT INTO paperclip_instances (id, organization_id, company_id, name, base_url, encrypted_token, token_key_version, status, created_by_user_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, 'pending', ?, ?, ?)`)
    .bind(id, input.organizationId, input.companyId, input.name, input.baseUrl, input.encryptedToken, input.userId, now, now).run();
  return (await getInstance(db, input.organizationId, id))!;
}

export async function getInstance(db: D1Database, organizationId: string, instanceId: string): Promise<PaperclipInstanceRow | null> {
  return await db.prepare("SELECT * FROM paperclip_instances WHERE organization_id = ? AND id = ?").bind(organizationId, instanceId).first<PaperclipInstanceRow>() ?? null;
}

export async function listInstances(db: D1Database, organizationId: string): Promise<PaperclipInstanceRow[]> {
  const result = await db.prepare("SELECT * FROM paperclip_instances WHERE organization_id = ? ORDER BY created_at DESC").bind(organizationId).all<PaperclipInstanceRow>();
  return result.results ?? [];
}

export async function countInstances(db: D1Database, organizationId: string): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS count FROM paperclip_instances WHERE organization_id = ?").bind(organizationId).first<Record<string, number>>();
  return Number(row?.count ?? 0);
}

export function publicInstance(row: PaperclipInstanceRow) {
  const { encrypted_token: _encryptedToken, ...rest } = row;
  return rest;
}

export async function auditVoiceAction(db: D1Database, input: { organizationId: string; callId?: string; instanceId?: string; action: string; payload: unknown; confirmed: boolean; result: string; error?: string }): Promise<void> {
  const payloadJson = JSON.stringify(input.payload);
  const digestBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payloadJson)));
  const digest = [...digestBytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  await db.prepare(`INSERT INTO voice_action_audit (id, organization_id, call_id, instance_id, action, payload_digest, payload_json, confirmed, result, error, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(newId("audit"), input.organizationId, input.callId ?? null, input.instanceId ?? null, input.action, digest, payloadJson, input.confirmed ? 1 : 0, input.result, input.error ?? null, nowIso()).run();
}
