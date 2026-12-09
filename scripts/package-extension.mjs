import { readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import { zipSync } from "fflate";
const files = {};
for (const name of await readdir("extension"))
  files[name] = new Uint8Array(await readFile(`extension/${name}`));
await mkdir("dist", { recursive: true });
await writeFile("dist/untangle-extension.zip", zipSync(files));
console.log("Packaged dist/untangle-extension.zip");
