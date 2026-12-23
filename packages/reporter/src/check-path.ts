import { lstatSync } from "node:fs";
import { sep } from "node:path";
// Only accept paths constructed here from fixed project-relative names.
export function checkPath(file: string) {
  let p = "";
  const parts = file.split(/[\\/]/);
  for (const [index, part] of parts.entries()) {
    p += (p ? sep : "") + part;
    const stat = lstatSync(p, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw Error("Refusing to follow symlink " + p);
    if (stat && index < parts.length - 1 && !stat.isDirectory())
      throw Error("Expected directory " + p);
  }
}
