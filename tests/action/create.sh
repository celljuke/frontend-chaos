#!/usr/bin/env bash
# A small app in its own Git repository. Its second commit adds a problem to a
# page that already had one.
set -euo pipefail
mkdir "$1"
cd "$1"
git init -q -b main
commit() {
  git add -A
  git -c user.name=test -c user.email=test@example.com commit -qm "$1"
}
printf '.frontend-chaos\nready.txt\n' >.gitignore
echo 'export default { origin: "http://127.0.0.1:4310" };' >frontend-chaos.config.ts
cat >server.mjs <<'JS'
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
readFileSync("ready.txt");
createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(readFileSync("orders.html"));
}).listen(4310, "127.0.0.1");
JS
page='<!doctype html><html lang="en"><title>Orders</title><style>button{width:120px;height:48px}</style><main><h1>Orders</h1><button>Filter</button><script>undefined.name</script>'
echo "$page" >orders.html
commit "Old problem"
echo "$page<div style=\"position:relative;height:60px\"><button style=\"position:absolute\">Save</button><i style=\"position:absolute;width:120px;height:48px;background:#fd5\"></i></div>" >orders.html
commit "New problem"
