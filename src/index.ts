import { buildApp } from "./app.js";
import { ConfigError } from "./config.js";

const port = Number(process.env.PORT) || 8791;
const host = process.env.HOST || "0.0.0.0";

let app: Awaited<ReturnType<typeof buildApp>>;
try {
  app = await buildApp();
} catch (err) {
  if (err instanceof ConfigError) {
    process.stderr.write(`voice.secretsapi: refusing to start: ${err.message}\n`);
    process.exit(1);
  }
  throw err;
}
try {
  await app.listen({ port, host });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    app.close().finally(() => process.exit(0));
  });
}
