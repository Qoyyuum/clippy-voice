import React, { useState } from "react";

export function ClippyVoiceDashboardWidget() {
  return <section style={{ border: "1px solid #ccd6e4", borderRadius: 12, padding: 16 }}>
    <h3>Clippy Voice</h3>
    <p>Voice operations are managed in the connected Clippy Voice dashboard. Open the Clippy Voice page to finish pairing.</p>
  </section>;
}

export function ClippyVoicePage(props: any) {
  const [status, setStatus] = useState("Not paired yet");
  async function completePairing() {
    setStatus("Pairing…");
    try {
      const result = await props.host?.api?.request?.("pair", { method: "POST" });
      setStatus(result?.ok ? "Paired. You can now place a test call from Clippy Voice." : result?.error ?? "Pairing failed");
    } catch {
      setStatus("Pairing failed. Check the SaaS URL and pairing code in plugin settings.");
    }
  }
  return <main style={{ padding: 24 }}>
    <h1>Clippy Voice</h1>
    <p>This free connector pairs your Paperclip company with the hosted Clippy Voice service. Voice usage is billed by the SaaS subscription, not by Paperclip.</p>
    <ol>
      <li>Create or sign in to a Clippy Voice organization.</li>
      <li>Connect this Paperclip instance with an API token.</li>
      <li>Generate a pairing code and save it in this plugin's settings.</li>
      <li>Complete pairing, then set a voice PIN and place a test call.</li>
    </ol>
    <button onClick={() => void completePairing()}>Complete pairing</button>
    <p>{status}</p>
  </main>;
}
