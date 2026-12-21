import { buildApp } from "../src/app.ts";
import type { BuiltApp } from "../src/app.ts";
import type { Config } from "../src/config.ts";

export const OWNER = { email: "owner@example.test", name: "Olive Owner", role: "owner", password: "correct horse battery" };

export async function testApp(config: Partial<Config> = {}) {
  const built = buildApp({ config: { dbPath: ":memory:", ...config } });
  await built.ready;
  return built;
}

export interface Client {
  built: BuiltApp;
  token: string | null;
  req(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; json: any; res: Response }>;
  login(email: string, password: string, totp?: string): Promise<{ status: number; json: any }>;
}

export function client(built: BuiltApp): Client {
  const c: Client = {
    built,
    token: null,
    async req(method, path, body, headers = {}) {
      const h: Record<string, string> = { ...headers };
      if (c.token) h.authorization = `Bearer ${c.token}`;
      let payload: string | undefined;
      if (body !== undefined) {
        h["content-type"] = "application/json";
        payload = JSON.stringify(body);
      }
      const res = await built.app.request(path, { method, headers: h, body: payload });
      const text = await res.text();
      let json: any = null;
      try { json = text ? JSON.parse(text) : null; } catch { json = text; }
      return { status: res.status, json, res };
    },
    async login(email, password, totp) {
      const r = await c.req("POST", "/api/auth/login", { email, password, totp });
      if (r.status === 200) c.token = r.json.token;
      return r;
    },
  };
  return c;
}

/** Creates a user directly and returns a logged-in client. */
export async function loggedIn(built: BuiltApp, role = "owner", email = `${role}@example.test`) {
  const password = "correct horse battery";
  await built.auth.createUser({ email, name: `${role} user`, role, password });
  const c = client(built);
  const r = await c.login(email, password);
  if (r.status !== 200) throw new Error("test login failed: " + JSON.stringify(r.json));
  return c;
}
