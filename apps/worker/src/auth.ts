import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";

export interface WorkerEnv {
  DB: D1Database;
  CALL_SESSION: DurableObjectNamespace;
  ASSETS?: Fetcher;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  TOKEN_ENCRYPTION_KEY_V1: string;
  TWILIO_ACCOUNT_SID: string;
  TWILIO_AUTH_TOKEN: string;
  TWILIO_DEFAULT_FROM_NUMBER: string;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  OPENAI_MODEL?: string;
  OPENROUTER_API_KEY?: string;
  OPENROUTER_BASE_URL?: string;
  OPENROUTER_MODEL?: string;
  PADDLE_ENVIRONMENT?: string;
  PADDLE_CLIENT_TOKEN?: string;
  PADDLE_PRICE_ID?: string;
  PADDLE_WEBHOOK_SECRET?: string;
  ENABLE_DEV_MIGRATIONS?: string;
  PLATFORM_ADMIN_SECRET?: string;
}

export function createAuth(env: WorkerEnv) {
  return betterAuth({
    database: env.DB as never,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    emailAndPassword: { enabled: true },
    plugins: [organization()],
    trustedOrigins: trustedOrigins(env.BETTER_AUTH_URL),
  });
}

export function trustedOrigins(baseUrl: string): string[] {
  const origins = [baseUrl];
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(baseUrl)) {
    origins.push("http://localhost:5173", "http://127.0.0.1:5173");
  }
  return [...new Set(origins)];
}

export interface AuthUser { id: string; email?: string; name?: string }
export interface AuthMember { id: string; organizationId: string; userId: string; role: string }

export async function requireMember(request: Request, env: WorkerEnv, organizationId: string): Promise<{ user: AuthUser; member: AuthMember }> {
  const auth = createAuth(env);
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user?.id) throw new Response("Unauthorized", { status: 401 });
  const member = await env.DB.prepare("SELECT id, organizationId, userId, role FROM member WHERE organizationId = ? AND userId = ?")
    .bind(organizationId, session.user.id).first<AuthMember>();
  if (!member) throw new Response("Forbidden", { status: 403 });
  return { user: session.user as AuthUser, member };
}

export function requireAdmin(member: AuthMember): void {
  if (!["owner", "admin"].some((role) => member.role.split(",").includes(role))) {
    throw new Response("Admin role required", { status: 403 });
  }
}
