import { mkdirSync, readdirSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

function recover(lock) {
  try {
    const [owner] = readdirSync(lock);
    if (!owner) {
      // Allow the winner of mkdir to publish its PID before treating an empty lock as abandoned.
      if (Date.now() - statSync(lock).mtimeMs < 5_000) return;
    } else {
      if (!/^[1-9]\d*$/.test(owner)) throw new Error(`Invalid package build owner: ${owner}`);
      try {
        process.kill(Number(owner), 0);
        return;
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
      unlinkSync(join(lock, owner));
    }
    // Never recursively delete a lock if a concurrent builder has acquired it.
    rmdirSync(lock);
  } catch (error) {
    if (!["ENOENT", "ENOTEMPTY"].includes(error.code)) throw error;
  }
}

export async function acquireBuildLock(lock) {
  const deadline = Date.now() + 180_000;
  while (true) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== "EEXIST" || Date.now() > deadline) throw error;
      recover(lock);
      await delay(200);
    }
  }
  const owner = join(lock, String(process.pid));
  writeFileSync(owner, "", { flag: "wx" });
  return () => {
    unlinkSync(owner);
    rmdirSync(lock);
  };
}
