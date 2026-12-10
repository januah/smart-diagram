// Temporary e2e runner. Vite binds only [::1] (IPv6) on this machine while the
// Excalidraw app squats on 127.0.0.1, so we pin the real stack by address:
//   WEB   -> http://[::1]:5173  (smart-diagram Vite)
//   API   -> http://127.0.0.1:3001 (probe directly)
// The specs read WEB_URL; interactive.spec.mjs also uses relative /api/v1
// fetches through the Vite proxy, which the proxy fix in vite.config.ts pins.
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
process.env.WEB_URL = process.env.WEB_URL ?? "http://[::1]:5173";

const which = process.argv[2] ?? "interactive";
await import(`./e2e/${which}.spec.mjs`);
