import { createApp } from "./app";
import type { WorkerEnv } from "./auth";
export { CallSession } from "./call-session";

export default {
  fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Response | Promise<Response> {
    return createApp(env).fetch(request, env, ctx);
  },
};
