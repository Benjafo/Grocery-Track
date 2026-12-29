import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const TEMPLATE = fileURLToPath(new URL("./sw.js", import.meta.url));
const OUTPUT = "sw.js";

/** Every file under `dir`, as paths relative to it. */
function filesUnder(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(path, base) : [relative(base, path)];
  });
}

/**
 * The service worker's text: the template with the list of files to keep and a
 * version that changes when any of them does.
 */
export function serviceWorkerSource(template: string, files: string[], version: string): string {
  const VERSION = '"__VERSION__"';
  const FILES = '["__FILES__"]';
  // Each exactly once: a worker built without its list would keep nothing.
  for (const placeholder of [VERSION, FILES]) {
    if (template.split(placeholder).length !== 2) {
      throw new Error(`The service worker template must contain ${placeholder} exactly once.`);
    }
  }
  return template
    .replace(VERSION, () => JSON.stringify(version))
    .replace(FILES, () => JSON.stringify(files));
}

/**
 * Writes `sw.js` into a finished build. It runs after everything else is on
 * disk and lists what is actually there, so the worker can never name a file
 * the build did not produce. Only for `vite build`: the dev server has no
 * service worker.
 */
export function serviceWorker(): Plugin {
  let outDir = "";
  return {
    name: "grocery-track-service-worker",
    apply: "build",
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
    },
    closeBundle() {
      // A build that failed has nothing to list.
      if (!existsSync(join(outDir, "index.html"))) return;
      const hash = createHash("sha256");
      const files = filesUnder(outDir)
        .filter((file) => file !== OUTPUT && !file.endsWith(".map"))
        .sort();
      for (const file of files) {
        hash.update(file).update(readFileSync(join(outDir, file)));
      }
      const template = readFileSync(TEMPLATE, "utf8");
      hash.update(template);
      writeFileSync(
        join(outDir, OUTPUT),
        serviceWorkerSource(
          template,
          files.map((file) => "/" + file.split(sep).join("/")),
          hash.digest("hex").slice(0, 16),
        ),
      );
    },
  };
}
