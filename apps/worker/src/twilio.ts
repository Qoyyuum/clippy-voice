async function hmacSha1Base64(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return btoa(String.fromCharCode(...signature));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return diff === 0;
}

export async function validateTwilioSignature(options: { authToken: string; url: string; params: Record<string, string>; signature: string | null }): Promise<boolean> {
  if (!options.signature) return false;
  const data = Object.keys(options.params).sort().map((key) => `${key}${options.params[key]}`).join("");
  const expected = await hmacSha1Base64(options.authToken, options.url + data);
  return safeEqual(expected, options.signature);
}

function xmlEscape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

export function conversationRelayTwiML(options: { websocketUrl: string; welcomeGreeting: string; callReference?: string }): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <ConversationRelay url="${xmlEscape(options.websocketUrl)}" welcomeGreeting="${xmlEscape(options.welcomeGreeting)}" interruptible="true" dtmfDetection="true">${options.callReference ? `
      <Parameter name="callReference" value="${xmlEscape(options.callReference)}" />` : ""}
    </ConversationRelay>
  </Connect>
</Response>`;
}
