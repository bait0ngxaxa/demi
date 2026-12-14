import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { expect, it } from "vitest";

const acquire = 'import {lockDisposableDatabase} from "./scripts/integration-lock.mjs"; await lockDisposableDatabase();';
const args = (body) => ["--input-type=module", "-e", acquire + body];

it("excludes competing processes through cleanup and releases on normal and abnormal exit", async () => {
  for (const failure of [false, true]) {
    const owner = spawn(process.execPath, args('console.log("ready"); process.stdin.resume();' +
      (failure ? 'process.stdin.on("end",()=>process.exit(2));' : "")), {windowsHide:true});
    const exit = once(owner, "exit");
    try {
      const ready = await Promise.race([once(owner.stdout,"data"), exit]);
      expect(String(ready[0]).trim()).toBe("ready");
      const other = spawnSync(process.execPath, args('console.log("mutation")'), {encoding:"utf8", windowsHide:true});
      expect(other.status).toBe(1);
      expect(other.stderr).toContain("Disposable database busy");
      expect(other.stdout).toBe("");
    } finally {
      owner.stdin.end();
      expect((await exit)[0]).toBe(failure ? 2 : 0);
    }
  }
  expect(spawnSync(process.execPath,args(""),{windowsHide:true}).status).toBe(0);
});
