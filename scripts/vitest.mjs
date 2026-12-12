// Runs Vitest from the project's canonical path.
//
// On Windows a working directory with a lowercase drive letter (c:\…, common in VS Code
// terminals) makes Node load two copies of Vitest — module URLs are case-sensitive — and every
// test file then fails with "Vitest failed to find the runner". Starting Vitest from the real,
// canonical path (C:\…) avoids it. On other systems this simply runs Vitest.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";

const root = realpathSync.native(path.resolve(import.meta.dirname, ".."));
const vitest = path.join(root, "node_modules", "vitest", "vitest.mjs");

const { status, signal } = spawnSync(process.execPath, [vitest, ...process.argv.slice(2)], { cwd: root, stdio: "inherit" });
process.exit(signal ? 1 : (status ?? 1));
