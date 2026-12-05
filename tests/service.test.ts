import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { verifyJwt, AuthError } from "../src/auth.js";
import { ConfigError, DEV_ORIGINS, loadConfig } from "../src/config.js";

const SECRET = "test-secret-0123456789";
const WEB = "https://mercury.example.test";
const now = () => Math.floor(Date.now() / 1000);

function sign(payload: Record<string, unknown>, secret = SECRET, alg = "HS256") {
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const h = b({ alg, typ: "JWT" });
  const p = b(payload);
  const s = createHmac("sha256", secret).update(`${h}.${p}`).digest("base64url");
  return `${h}.${p}.${s}`;
}
const access = (extra: Record<string, unknown> = {}) =>
  sign({ sub: "usr_1", username: "ava", did: "ses_1", typ: "access", ver: 2, iat: now(), exp: now() + 900, ...extra });

const LK = ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"] as const;
afterEach(() => {
  for (const k of LK) delete process.env[k];
});

describe("loadConfig", () => {
  it("refuses * in production", () => {
    expect(() => loadConfig({ NODE_ENV: "production", CORS_ORIGIN: "*", JWT_SECRET: SECRET })).toThrow(ConfigError);
    expect(() => loadConfig({ NODE_ENV: "production", CORS_ORIGIN: `${WEB},*`, JWT_SECRET: SECRET })).toThrow(/refused in production/);
  });
  it("requires CORS_ORIGIN and JWT_SECRET in production", () => {
    expect(() => loadConfig({ NODE_ENV: "production", JWT_SECRET: SECRET })).toThrow(/CORS_ORIGIN is required/);
    expect(() => loadConfig({ NODE_ENV: "production", CORS_ORIGIN: WEB })).toThrow(/JWT_SECRET is required/);
    expect(() => loadConfig({ NODE_ENV: "production", CORS_ORIGIN: "https://a.test/path", JWT_SECRET: SECRET })).toThrow(/not origins/);
  });
  it("uses only the listed origins in production (no localhost)", () => {
    const c = loadConfig({ NODE_ENV: "production", CORS_ORIGIN: `${WEB}/, https://b.test`, JWT_SECRET: SECRET });
    expect(c.cors).toEqual([WEB, "https://b.test"]);
  });
  it("adds local dev origins outside production and warns about anonymous mode", () => {
    const c = loadConfig({});
    expect(c.cors).toEqual(DEV_ORIGINS);
    expect(c.warnings.join(" ")).toMatch(/ANONYMOUS/);
    const w = loadConfig({ CORS_ORIGIN: "*", JWT_SECRET: SECRET });
    expect(w.cors).toBe("any");
    expect(w.warnings.join(" ")).toMatch(/development only/);
  });
});

describe("verifyJwt (api.secrets v2 access tokens)", () => {
  it("accepts v2 access tokens and legacy tokens without typ", () => {
    expect(verifyJwt(access(), SECRET)).toMatchObject({ sub: "usr_1", username: "ava", did: "ses_1" });
    expect(verifyJwt(sign({ sub: "usr_1", username: "ava", did: "d", exp: now() + 60 }), SECRET).sub).toBe("usr_1");
  });
  it("rejects refresh/service tokens, missing exp, expired, bad signature and other algs", () => {
    expect(() => verifyJwt(access({ typ: "refresh" }), SECRET)).toThrow(/access token/);
    expect(() => verifyJwt(access({ typ: undefined, svc: true }), SECRET)).toThrow(/service token/);
    expect(() => verifyJwt(sign({ sub: "u" }), SECRET)).toThrow(/expiry/);
    expect(() => verifyJwt(access({ exp: now() - 120 }), SECRET)).toThrow(/expired/);
    expect(() => verifyJwt(access(), "other-secret")).toThrow(/signature/);
    expect(() => verifyJwt(sign({ sub: "u", exp: now() + 60 }, SECRET, "none"), SECRET)).toThrow(AuthError);
    expect(() => verifyJwt("a.b", SECRET)).toThrow(/Malformed/);
  });
});

describe("HTTP", () => {
  const prodEnv = { NODE_ENV: "production", CORS_ORIGIN: WEB, JWT_SECRET: SECRET };

  it("refuses to build in production with an open config", async () => {
    await expect(buildApp({ NODE_ENV: "production", CORS_ORIGIN: "*", JWT_SECRET: SECRET }, { logger: false })).rejects.toThrow(ConfigError);
    await expect(buildApp({ NODE_ENV: "production", CORS_ORIGIN: WEB }, { logger: false })).rejects.toThrow(/JWT_SECRET/);
  });

  it("reflects only listed origins", async () => {
    const app = await buildApp(prodEnv, { logger: false });
    const ok = await app.inject({ method: "OPTIONS", url: "/v1/rooms", headers: { origin: WEB, "access-control-request-method": "POST" } });
    expect(ok.headers["access-control-allow-origin"]).toBe(WEB);
    const bad = await app.inject({ method: "OPTIONS", url: "/v1/rooms", headers: { origin: "https://evil.test", "access-control-request-method": "POST" } });
    expect(bad.headers["access-control-allow-origin"]).toBeUndefined();
    const local = await app.inject({ method: "GET", url: "/health", headers: { origin: "http://localhost:5173" } });
    expect(local.headers["access-control-allow-origin"]).toBeUndefined();
    await app.close();
  });

  it("allows the vite dev origin in development", async () => {
    const app = await buildApp({ JWT_SECRET: SECRET }, { logger: false });
    const r = await app.inject({ method: "GET", url: "/health", headers: { origin: "http://localhost:5173" } });
    expect(r.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    await app.close();
  });

  it("401 without a token, 401 for a refresh token, 503 livekit_not_configured with a valid token", async () => {
    const app = await buildApp(prodEnv, { logger: false });
    const body = { conversation_id: "c1", kind: "voice" };
    const none = await app.inject({ method: "POST", url: "/v1/rooms", payload: body });
    expect(none.statusCode).toBe(401);
    expect(none.json().error).toBe("unauthorized");
    const refresh = await app.inject({ method: "POST", url: "/v1/rooms", payload: body, headers: { authorization: `Bearer ${access({ typ: "refresh" })}` } });
    expect(refresh.statusCode).toBe(401);
    const ok = await app.inject({ method: "POST", url: "/v1/rooms", payload: body, headers: { authorization: `Bearer ${access()}` } });
    expect(ok.statusCode).toBe(503);
    expect(ok.json()).toMatchObject({ error: "livekit_not_configured" });
    await app.close();
  });

  it("issues a room token bound to the JWT subject when LiveKit is set", async () => {
    process.env.LIVEKIT_URL = "wss://lk.example.test";
    process.env.LIVEKIT_API_KEY = "devkey";
    process.env.LIVEKIT_API_SECRET = "secret-secret-secret-secret-secret";
    const app = await buildApp(prodEnv, { logger: false });
    const r = await app.inject({ method: "POST", url: "/v1/token", payload: { room: "conv_c1", identity: "spoof" }, headers: { authorization: `Bearer ${access()}` } });
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j).toMatchObject({ url: "wss://lk.example.test", room: "conv_c1" });
    const claims = JSON.parse(Buffer.from(j.token.split(".")[1], "base64url").toString());
    expect(claims.sub).toBe("usr_1");
    await app.close();
  });

  it("health reports auth mode and LiveKit status without secrets", async () => {
    const app = await buildApp(prodEnv, { logger: false });
    const r = await app.inject({ method: "GET", url: "/health" });
    expect(r.json()).toMatchObject({ ok: true, version: "0.2.0", livekit_configured: false, auth: "jwt" });
    expect(r.body).not.toContain(SECRET);
    await app.close();
  });
});
