import { buildHelferApp, readHelferConfig } from "./app.js";

const host = process.env.HELFER_HOST?.trim() || "127.0.0.1";
// `||`: ein leer gesetzter Wert ergibt den Standard, nicht Port 0.
const port = Number(process.env.HELFER_PORT?.trim() || 3110);

try {
  const app = await buildHelferApp(readHelferConfig());
  const address = await app.listen({ host, port });
  app.log.info(`Helfer-App läuft auf ${address}`);
} catch (error) {
  console.error(error);
  process.exit(1);
}
