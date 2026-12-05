# Changelog

All notable changes to voice.secretsapi. Dates are UTC.

## [0.2.0] - 2026-12-05

### Security
- CORS is an exact allow-list from `CORS_ORIGIN`; the default is no longer `*`.
- With `NODE_ENV=production` the service refuses to start when `CORS_ORIGIN` is missing, contains `*` or a
  non-origin, or `JWT_SECRET` is unset (no anonymous mode in production). The Vercel function answers
  `500 misconfigured` with the reason instead of serving.
- Outside production, the local dev origins (`localhost`/`127.0.0.1` on 5173, 4173, 3000, 8080) are allowed;
  `CORS_ORIGIN=*` is a logged, development-only opt-in.
- JWT: `exp` is required; `typ` other than `"access"` and service tokens (`svc: true`) are refused. Compatible
  with api.secrets auth contract v2 access tokens (`sub`, `username`, `did`, `typ: "access"`) and older tokens without `typ`.

### Added
- Vitest suite (`pnpm test`): config guard rails, JWT claims, CORS reflection, 401 and 503 responses, token subject binding.
- CI runs the tests.
