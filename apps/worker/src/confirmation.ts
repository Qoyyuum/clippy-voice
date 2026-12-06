export type ConfirmationState =
  | { status: "idle" }
  | { status: "awaiting_confirmation"; action: string; payload: unknown; prompt?: string }
  | { status: "confirmed"; action: string; payload: unknown }
  | { status: "cancelled"; reason: string };
export type ConfirmationEvent =
  | { type: "propose"; action: string; payload: unknown; prompt?: string }
  | { type: "speech"; text: string }
  | { type: "dtmf"; digit: string }
  | { type: "timeout" }
  | { type: "interrupted" };
export const initialConfirmationState: ConfirmationState = { status: "idle" };
export function confirmationReducer(state: ConfirmationState, event: ConfirmationEvent): ConfirmationState {
  if (event.type === "propose") return { status: "awaiting_confirmation", action: event.action, payload: event.payload, prompt: event.prompt };
  if (state.status !== "awaiting_confirmation") return state;
  if (event.type === "dtmf" && event.digit === "1") return { status: "confirmed", action: state.action, payload: state.payload };
  if (event.type === "dtmf") return { status: "cancelled", reason: "dtmf_cancelled" };
  if (event.type === "speech" && event.text.trim().toLowerCase() === "confirm") return { status: "confirmed", action: state.action, payload: state.payload };
  if (event.type === "speech") return { status: "cancelled", reason: event.text.trim().toLowerCase() === "cancel" ? "caller_cancelled" : "confirmation_not_exact" };
  if (event.type === "timeout") return { status: "cancelled", reason: "confirmation_timeout" };
  if (event.type === "interrupted") return { status: "cancelled", reason: "interrupted" };
  return state;
}
