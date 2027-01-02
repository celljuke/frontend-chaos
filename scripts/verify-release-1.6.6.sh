#!/usr/bin/env bash
# Run from a checkout containing the release commit. No publishing or credentials.
set -euo pipefail
base=21c43de158735ff1caf23c47e8a476360ec56e07
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/src" "$tmp/local" "$tmp/registry"
git archive "$base" | tar -xf - -C "$tmp/src"
cd "$tmp/src"
echo "Building $base using $(node -v), npm $(npm -v), pnpm $(pnpm -v)"
if [[ ${1:-} == --offline && $# == 1 ]]; then
  pnpm install --offline --frozen-lockfile
elif [[ $# == 0 ]]; then
  pnpm install --frozen-lockfile
else
  echo 'Expected no arguments or --offline' >&2
  exit 2
fi
name=frontend-chaos-1.6.6.tgz
npm pack --ignore-scripts --pack-destination "$tmp/local" --silent
# dist.integrity from the official 1.6.6 manifest, retrieved 2027-01-02.
pinned='sha512-KzoAvSh0cmguK2Kd9oEPa3LjzoRd0VkQ4LaQ9BAFN8XRVWznw4NpFlAjSxoEYwAsRPLLLTjdb2s3XwIJ+45bfA=='
if [[ ${1:-} == --offline ]]; then
  node - "$tmp/local/$name" "$pinned" <<'NODE'
const [, , archive, expected] = process.argv;
const bytes = require("node:fs").readFileSync(archive);
const actual = "sha512-" + require("node:crypto").createHash("sha512").update(bytes).digest("base64");
if (actual !== expected) throw Error("Archive differs from pinned npm integrity. Run the online comparison to inspect file differences.");
console.log("Matched pinned npm integrity for frontend-chaos@1.6.6");
NODE
  exit 0
fi
registry=https://registry.npmjs.org/
npm view frontend-chaos dist-tags.latest --registry="$registry"
npm view frontend-chaos@1.6.6 dist.integrity --registry="$registry" > "$tmp/integrity"
if [[ $(cat "$tmp/integrity") != "$pinned" ]]; then
  echo "Registry integrity changed since the baseline" >&2
  exit 1
fi
npm pack frontend-chaos@1.6.6 --ignore-scripts --registry="$registry" --pack-destination "$tmp/registry" --silent
python3 - "$tmp" "$name" <<'PY'
import base64, hashlib, pathlib, sys, tarfile
root = pathlib.Path(sys.argv[1])
def contents(source):
    path = root / source / sys.argv[2]
    integrity = "sha512-" + base64.b64encode(hashlib.sha512(path.read_bytes()).digest()).decode()
    print(source, integrity)
    if source == "registry" and integrity != (root / "integrity").read_text().strip():
        sys.exit("Registry integrity mismatch")
    result = {}
    with tarfile.open(path) as archive:
        for entry in archive:
            if entry.isdir():
                continue
            if not entry.isfile() or entry.name in result:
                sys.exit("Unexpected archive entry")
            result[entry.name] = (entry.mode & 0o111, hashlib.sha256(archive.extractfile(entry).read()).digest())
    if "package/package.json" not in result:
        sys.exit("No package manifest")
    return result
local, published = contents("local"), contents("registry")
changes = sorted(k for k in local.keys() | published.keys() if local.get(k) != published.get(k))
if changes:
    for key in changes:
        print("Mismatch", repr(key))
    sys.exit("Published files differ from the pinned checkout")
print(f"Matched {len(local)} files and executable bits")
PY
