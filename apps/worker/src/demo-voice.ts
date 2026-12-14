import type { Context } from "hono";
import type { WorkerEnv } from "./auth";
import { llmConfig, OpenAiCompatibleLlmClient, type LlmMessage } from "./llm";
import { conversationRelayTwiML, validateTwilioSignature } from "./twilio";

interface RelayMessage {
  type?: string;
  voicePrompt?: string;
  last?: boolean;
}

export async function demoVoiceWebhook(c: Context<{ Bindings: WorkerEnv }>): Promise<Response> {
  const form = await c.req.parseBody();
  const params = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, String(value)]));
  const valid = await validateTwilioSignature({ authToken: c.env.TWILIO_AUTH_TOKEN, url: c.req.url, params, signature: c.req.header("X-Twilio-Signature") ?? null });
  if (!valid && c.env.ENABLE_DEV_MIGRATIONS !== "true") return c.text("Invalid Twilio signature", 401);
  const websocketUrl = new URL("/twilio/demo-relay", c.env.BETTER_AUTH_URL);
  websocketUrl.protocol = "wss:";
  return c.text(conversationRelayTwiML({ websocketUrl: websocketUrl.toString(), welcomeGreeting: "Connecting you to the Clippy Voice demo agent." }), 200, { "Content-Type": "text/xml" });
}

export async function demoRelayWebSocket(c: Context<{ Bindings: WorkerEnv }>): Promise<Response> {
  if (c.env.ENABLE_DEV_MIGRATIONS !== "true") {
    const requestUrl = new URL(c.req.url);
    const wssUrl = `wss://${requestUrl.host}${requestUrl.pathname}`;
    const httpsUrl = `https://${requestUrl.host}${requestUrl.pathname}`;
    const signature = c.req.header("X-Twilio-Signature") ?? null;
    const valid = await validateTwilioSignature({ authToken: c.env.TWILIO_AUTH_TOKEN, url: wssUrl, params: {}, signature })
      || await validateTwilioSignature({ authToken: c.env.TWILIO_AUTH_TOKEN, url: httpsUrl, params: {}, signature });
    if (!valid) return c.text("Invalid Twilio signature", 401);
  }
  if (c.req.header("Upgrade") !== "websocket") return c.text("Expected websocket", 426);

  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();
  const maxDemoTurns = 8;
  let completedTurns = 0;
  const messages: LlmMessage[] = [{
    role: "system",
    content: "You are Clippy Voice Demo, a concise and friendly phone assistant. Answer in short spoken sentences. Do not claim access to Paperclip or any external system. If the caller says goodbye, end the call politely.",
  }];

  const say = (text: string, end = false) => {
    server.send(JSON.stringify({ type: "text", token: text, last: true, interruptible: true, preemptible: true }));
    if (end) server.send(JSON.stringify({ type: "end" }));
  };

  server.addEventListener("message", (event) => {
    void (async () => {
      const message = JSON.parse(String(event.data)) as RelayMessage;
      if (message.type === "setup") {
        say("Hi, this is the Clippy Voice demo agent. Ask me a quick question, or say goodbye to end the call.");
        return;
      }
      if (message.type !== "prompt" || message.last === false) return;
      const prompt = String(message.voicePrompt ?? "").trim();
      if (!prompt) return;
      if (completedTurns >= maxDemoTurns) {
        say("Thanks for trying the demo. This demo call has reached its question limit. Goodbye.", true);
        return;
      }
      messages.push({ role: "user", content: prompt });
      const llm = new OpenAiCompatibleLlmClient({ ...llmConfig(c.env), includeTools: false });
      completedTurns += 1;
      const result = await llm.complete([messages[0], ...messages.slice(1).slice(-8)]);
      if (result.type === "tool_calls") {
        say("I am only configured for basic conversation right now.");
        return;
      }
      messages.push({ role: "assistant", content: result.content });
      const normalizedPrompt = prompt.toLowerCase().replace(/[,.!?]+/g, " ").replace(/\s+/g, " ").trim();
      const asksAboutFarewell = /\b(how|what|why|when|where|who|say|tell|translate|mean|spell|pronounce)\b/.test(normalizedPrompt);
      const negatesFarewell = /\b(don't|do not|not)\s+(goodbye|hang up|end the call)\b/.test(normalizedPrompt);
      const farewell = !asksAboutFarewell && !negatesFarewell && /(?:^|\s)(?:please\s+)?(?:goodbye|bye|hang up|end the call)(?:\s+please)?$/.test(normalizedPrompt);
      say(result.content, farewell);
    })().catch(() => {
      server.send(JSON.stringify({ type: "text", token: "I hit an internal error. Please try again.", last: true, interruptible: true, preemptible: true }));
    });
  });

  return new Response(null, { status: 101, webSocket: client });
}
