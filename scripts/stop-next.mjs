import { spawnSync } from "node:child_process";

function terminate(server) {
  if (process.platform !== "win32") return server.kill();
  // Next dev spawns workers. Only stop the tree rooted at our own child.
  return spawnSync("taskkill", ["/pid", String(server.pid), "/t", "/f"], {
    windowsHide: true, timeout: 5000,
  }).status === 0;
}

/** @returns {Promise<void>} */
export async function stopNext(server, request = terminate, timeout = 5000) {
  if (!server) return;
  const exited = () => server.exitCode != null || server.signalCode != null;
  if (exited()) return;
  if (!server.pid) throw Error("Next process unavailable");
  let timer, onExit;
  try {
    await new Promise((resolve, reject) => {
      onExit = () => exited() ? resolve() : reject(Error("Next exit unconfirmed"));
      server.once("exit", onExit);
      if (exited()) return resolve();
      timer = setTimeout(() => exited() ? resolve() : reject(Error("Next shutdown timed out")), timeout);
      if (!request(server) && !exited()) reject(Error("Next shutdown failed"));
    });
  } finally {
    clearTimeout(timer);
    server.off("exit", onExit);
  }
}
