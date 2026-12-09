// Starts the built service for the HTTP tests. node --test runs the test files in parallel, each
// with its own service: the port is one the system just handed out as free, and /health must
// answer from this very child (its SERVICE_NAME), never from another file's service that holds
// the port while this child died on EADDRINUSE.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../..", import.meta.url));
let started = 0;

/** A TCP port free right now: the system picks it for a throwaway listener, closed at once. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const alive = (child) => child.exitCode === null && child.signalCode === null;

/** Spawns once on `port`; resolves to the child once its own /health answers, else undefined. */
async function spawnOn(port, env) {
  const name = `contract-test-${process.pid}-${++started}`;
  const child = spawn(process.execPath, ["service/dist/main.js"], {
    cwd: root,
    env: {
      ...process.env,
      STORAGE_DRIVER: "file",
      NODE_ENV: "development",
      ...env,
      API_PORT: String(port),
      SERVICE_NAME: name,
    },
    stdio: "ignore",
  });
  const base = `http://127.0.0.1:${port}/api/v1`;
  for (let i = 0; i < 80 && alive(child); i++) {
    const service = await fetch(`${base}/health`).then(
      (r) => (r.ok ? r.json().then((body) => body.data?.service) : undefined),
      () => undefined,
    );
    if (service === name && alive(child)) return child;
    await new Promise((done) => setTimeout(done, 250));
  }
  if (alive(child)) {
    child.kill();
    throw new Error("contract did not start");
  }
  return undefined;
}

/**
 * Starts the service with `env` (DATA_DIR and the like) on a free port, or on `port` to restart
 * it on the same storage and address; tries a new free port if the child died on a taken one.
 * Resolves to `{ child, port, base }`, base being the /api/v1 URL.
 */
export async function startService(env = {}, port) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const chosen = port ?? (await freePort());
    const child = await spawnOn(chosen, env);
    if (child)
      return { child, port: chosen, base: `http://127.0.0.1:${chosen}/api/v1` };
  }
  throw new Error("contract did not start: it exited on every port tried");
}

/** Stops a child started here and waits until it has exited. */
export async function stopService(child) {
  if (!child || !alive(child)) return;
  const exited = new Promise((done) => child.once("exit", done));
  child.kill();
  await exited;
}
