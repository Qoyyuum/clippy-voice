import React, { useState } from "react";
import { usePluginAction, usePluginData, type PluginPageProps, type PluginWidgetProps } from "@paperclipai/plugin-sdk/ui";

type PairingState = { paired?: boolean; saasBaseUrl?: string; pairedAt?: string } | null;

export function ClippyVoiceDashboardWidget({ context }: PluginWidgetProps) {
  const { data } = usePluginData<PairingState>("pairing-status", { companyId: context.companyId });
  return <section style={{ border: "1px solid #ccd6e4", borderRadius: 12, padding: 16 }}>
    <h3>Clippy Voice</h3>
    <p>Status: {data?.paired ? "Paired" : "Not paired"}</p>
    <p>Voice operations are managed in the connected Clippy Voice dashboard.</p>
  </section>;
}

export function ClippyVoicePage({ context }: PluginPageProps) {
  const completePairing = usePluginAction("complete-pairing");
  const { data, refresh } = usePluginData<PairingState>("pairing-status", { companyId: context.companyId });
  const [saasBaseUrl, setSaasBaseUrl] = useState(data?.saasBaseUrl ?? "");
  const [pairingCode, setPairingCode] = useState("");
  const [status, setStatus] = useState("Enter the pairing code generated in Clippy Voice.");

  async function submit() {
    setStatus("Pairing…");
    try {
      const result = await completePairing({ companyId: context.companyId, pairingCode, saasBaseUrl }) as { ok?: boolean; error?: string };
      if (result?.ok) {
        setStatus("Paired. You can now place a test call from Clippy Voice.");
        refresh();
      } else {
        setStatus(result?.error ?? "Pairing failed");
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Pairing failed");
    }
  }

  return <main style={{ padding: 24, display: "grid", gap: 12, maxWidth: 720 }}>
    <h1>Clippy Voice</h1>
    <p>This free connector pairs your Paperclip company with the hosted Clippy Voice service. Voice usage is billed by the SaaS subscription, not by Paperclip.</p>
    <ol>
      <li>Create or sign in to a Clippy Voice organization.</li>
      <li>Connect this Paperclip instance with an API token.</li>
      <li>Generate a pairing code in Clippy Voice.</li>
      <li>Enter it here, complete pairing, then set a voice PIN and place a test call.</li>
    </ol>
    <label>Clippy Voice SaaS URL<input value={saasBaseUrl} onChange={(event) => setSaasBaseUrl(event.target.value)} style={{ display: "block", width: "100%" }} /></label>
    <label>Pairing code<input value={pairingCode} onChange={(event) => setPairingCode(event.target.value)} style={{ display: "block", width: "100%" }} /></label>
    <button onClick={() => void submit()} disabled={!context.companyId || !pairingCode}>Complete pairing</button>
    <p>{status}</p>
    <p>Current state: {data?.paired ? `Paired at ${data.pairedAt ?? "unknown time"}` : "Not paired"}</p>
  </main>;
}
