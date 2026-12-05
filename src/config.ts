/**
 * Startup configuration with production guard rails.
 *
 * - CORS is an exact allow-list from CORS_ORIGIN. In production "*" is refused and the list is required.
 *   In development, the usual local web origins are allowed too, and "*" works only as an explicit opt-in.
 * - Anonymous mode (no JWT_SECRET) is a development convenience and is refused in production.
 */
export class ConfigError extends Error {}

export interface ServiceConfig {
  production: boolean;
  /** Exact origins allowed by CORS, or "any" (development opt-in only). */
  cors: string[] | "any";
  jwtSecret: string | undefined;
  warnings: string[];
}

/** Local Mercury dev servers (vite dev, vite preview, landing) on localhost and 127.0.0.1. */
export const DEV_ORIGINS = [5173, 4173, 3000, 8080].flatMap((p) => [`http://localhost:${p}`, `http://127.0.0.1:${p}`]);

export function parseOrigins(raw: string): { origins: string[]; wildcard: boolean; invalid: string[] } {
  const origins: string[] = [];
  const invalid: string[] = [];
  let wildcard = false;
  for (const part of raw.split(",")) {
    const v = part.trim();
    if (!v) continue;
    if (v === "*") {
      wildcard = true;
      continue;
    }
    try {
      const u = new URL(v);
      const bare = (u.pathname === "/" || u.pathname === "") && !u.search && !u.hash && !u.username;
      if ((u.protocol !== "https:" && u.protocol !== "http:") || !bare || v.includes("*")) throw new Error("not an origin");
      if (!origins.includes(u.origin)) origins.push(u.origin);
    } catch {
      invalid.push(v);
    }
  }
  return { origins, wildcard, invalid };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServiceConfig {
  const production = env.NODE_ENV === "production";
  const warnings: string[] = [];
  const raw = env.CORS_ORIGIN?.trim() ?? "";
  const { origins, wildcard, invalid } = parseOrigins(raw);
  const jwtSecret = env.JWT_SECRET?.trim() || undefined;

  if (production) {
    if (wildcard) throw new ConfigError('CORS_ORIGIN="*" is refused in production. Set it to the web app origin(s), e.g. CORS_ORIGIN=https://mercury.example.com');
    if (invalid.length) throw new ConfigError(`CORS_ORIGIN has entries that are not origins: ${invalid.join(", ")}. Use scheme://host[:port], comma separated.`);
    if (!origins.length) throw new ConfigError("CORS_ORIGIN is required in production: set it to the web app origin(s), e.g. CORS_ORIGIN=https://mercury.example.com");
    if (!jwtSecret) throw new ConfigError("JWT_SECRET is required in production (anonymous access is for development only). Use the same secret as the Secrets API.");
    return { production, cors: origins, jwtSecret, warnings };
  }

  if (invalid.length) warnings.push(`CORS_ORIGIN: ignoring entries that are not origins: ${invalid.join(", ")}`);
  if (!jwtSecret) warnings.push("JWT_SECRET is not set: allowing ANONYMOUS access (development only; refused when NODE_ENV=production).");
  if (wildcard) {
    warnings.push('CORS_ORIGIN="*": any website can call this service (development only; refused when NODE_ENV=production).');
    return { production, cors: "any", jwtSecret, warnings };
  }
  return { production, cors: [...new Set([...origins, ...DEV_ORIGINS])], jwtSecret, warnings };
}
