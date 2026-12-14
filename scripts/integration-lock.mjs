import { createServer } from "node:net";

// One process per local Compose target. The OS releases the socket even on abrupt exit.
/** @returns {Promise<void>} */
export async function lockDisposableDatabase() {
  // Vitest evaluates global setup in its own module graph within the owning process.
  const key = Symbol.for("demi.disposable.listener");
  if (process[key]?.listening) return;
  const lock = createServer(socket => socket.destroy());
  await new Promise((resolve, reject) => {
    lock.once("error", () => reject(new Error("Disposable database busy or loopback lock port 55433 unavailable")));
    lock.listen(55433, "127.0.0.1", resolve);
  });
  process[key] = lock.unref();
}
