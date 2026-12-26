import { readFileSync } from "node:fs";
import { cleanText } from "@frontend-chaos/network";
import type { ScanInput } from "@frontend-chaos/core";
import type { Row } from "./scan.js";
import { stress } from "@frontend-chaos/playwright";

// Runs inside the ready document. Cross-origin stylesheets may be opaque.
export function mediaWidths() {
  const points = new Set<number>();
  function walk(rules: CSSRuleList) {
    for (const rule of rules) {
      if (
        rule instanceof CSSMediaRule ||
        (typeof CSSContainerRule !== "undefined" &&
          rule instanceof CSSContainerRule)
      ) {
        for (const condition of rule.conditionText.matchAll(
          /\((?:min-|max-)?width\s*(?::|[<>]=?|=)\s*(\d+(?:\.\d+)?)(px|em|rem)\s*\)/gi,
        )) {
          const value = Math.round(
            Number(condition[1]) *
              (condition[2].toLowerCase() === "px" ? 1 : 16),
          );
          if (value >= 241 && value <= 1920) points.add(value);
        }
      }
      if (rule instanceof CSSGroupingRule) walk(rule.cssRules);
    }
  }
  for (const sheet of [
    ...document.styleSheets,
    ...document.adoptedStyleSheets,
  ]) {
    try {
      walk(sheet.cssRules);
    } catch {
      continue;
    }
  }
  return [...points].sort((a, b) => a - b);
}

export function boundaries(points: number[]) {
  // Sample each transition first, then its neighbors. Bound work on CSS-heavy sites.
  const chosen = points.slice(0, 8);
  return [
    ...new Set([
      ...chosen,
      ...chosen.map((w) => w - 1),
      ...chosen.map((w) => w + 1),
    ]),
  ].slice(0, 18);
}

import { measureControls } from "@frontend-chaos/playwright";
import { readyAssets } from "./probes.js";
export { measureControls };

const framed = (id: string) => /^frame \d+ · /.test(id);
export function geometrySpec(
  rows: Row[],
  input: ScanInput,
  origin: string,
  session: boolean,
  standalone = false,
  typed = false,
  allowOrigins: string[] = [],
  postReads: string[] = [],
) {
  const cases = rows
    .filter(
      (r) =>
        r.geometry &&
        r.status !== "incomplete" &&
        (r.geometry.ids.length || r.confirmedErrors),
    )
    .map((r) => ({
      name: r.name,
      width: r.width,
      height: r.height ?? 800,
      mode: r.mode,
      counts: r.geometry!.counts,
      ...(r.confirmedErrors ? { exceptions: r.confirmedErrors } : {}),
      windows: (r.windowFiles ?? [])
        .filter((w) => w.attempt === 1)
        .map((w) => ({
          offset: w.offset,
          ids: r
            .geometry!.problems.filter((p) => p.windowIndex === w.index)
            .map((p) => p.id),
        })),
      targets: r
        .geometry!.problems.filter(
          (p) => p.windowIndex === undefined && !framed(p.id),
        )
        .map((p) => ({
          id: p.id,
          kind: p.id.split("@")[0],
        })),
    }));
  if (!cases.length) return;
  const frames = rows.some((r) =>
    r.geometry?.problems.some((p) => framed(p.id)),
  );
  // Only a page that reads with POST needs more than GET and HEAD.
  const reads = rows.some((r) => r.postReads);
  const clean = cleanText.toString();
  const cleanMessage =
    "(" + (typed ? clean.replace("(text)", "(text:string)") : clean) + ")";
  const path = input.path.includes("?")
    ? "process.env.CHAOS_PATH"
    : JSON.stringify(input.path);
  const functions = typed
    ? readFileSync(
        new URL("../../../geometry-source.txt", import.meta.url),
        "utf8",
      )
    : [measureControls, readyAssets, stress]
        .map((f) => "const " + f.name + "=" + f.toString())
        .join("\n");
  return `// Review route and ready selector. Use a local synthetic fixture for dynamic lists.
import {test,expect} from "@playwright/test"
${functions}
${
  reads
    ? `const reads=(request${typed ? ':import("@playwright/test").Request' : ""})=>{
 if(["GET","HEAD"].includes(request.method()))return true
 const body=request.postData()??""
 if(request.method()!=="POST"||/\\b(mutation|subscription)\\b/.test(body))return false
 if((${JSON.stringify(postReads)}${typed ? " as string[]" : ""}).includes(new URL(request.url()).pathname))return true
 try{return /^\\s*(query\\b|\\{)/.test(JSON.parse(body).query)}catch{return false}
}
`
    : ""
}const checks${typed ? ":Array<{name:string,width:number,height:number,mode?:string,counts:Record<string,number>,exceptions?:string[],windows:Array<{offset:number,ids:string[]}>,targets:{id:string,kind:string}[]}>" : ""}=${JSON.stringify(cases, null, 2)}
test.use({serviceWorkers:"block",...(process.env.CHAOS_STORAGE_STATE?{storageState:process.env.CHAOS_STORAGE_STATE}:{})})
for(const check of checks)test(check.name+" control geometry",async({browser,page:fixture,baseURL})=>{
 const override=process.env.CHAOS_ORIGIN||(process.env.BASE_URL==="/"?undefined:process.env.BASE_URL)||baseURL
 const origin=new URL(override||${standalone ? '"http://localhost:3000"' : JSON.stringify(origin)}).origin
 const path=${path}
 if(!path||!path.startsWith("/")||new URL(path,origin).origin!==origin)throw Error("Set CHAOS_PATH to a relative path")
 let page=fixture
 ${
   standalone
     ? ""
     : `if(!override){
 const {readProject,createLocalPage}=await import("frontend-chaos/project")
 const config=readProject()??{origin,storageState:undefined}
 if(new URL(config.origin).origin!==origin)throw Error("Project origin changed")
 ${session ? "config.storageState=process.env.CHAOS_STORAGE_STATE||" + (input.auth ? '".frontend-chaos/session/state.json"' : "config.storageState") + ';if(!config.storageState)throw Error("Set CHAOS_STORAGE_STATE")' : "delete config.storageState"}
 page=await createLocalPage(browser,config)
 }`
 }
 if(page===fixture){
 if(!/^https?:$/.test(new URL(origin).protocol)||!["localhost","127.0.0.1","[::1]"].includes(new URL(origin).hostname))throw Error("Use a loopback CI baseURL or the managed local project export")
${allowOrigins.length ? " const allowed=" + JSON.stringify(allowOrigins.map((v) => new URL(v).origin)) + "\n" : ""} await page.route("**/*",route=>${allowOrigins.length ? "[origin,...allowed].includes(new URL(route.request().url()).origin)" : "new URL(route.request().url()).origin===origin"}&&${reads ? "reads(route.request())" : '["GET","HEAD"].includes(route.request().method())'}?route.continue():route.abort())
 await page.routeWebSocket("**/*",ws=>ws.close())
 }
 const thrown${typed ? ":string[]" : ""}=[]
 page.on("pageerror",error=>thrown.push((error.name||"Error")+": "+error.message))
 try{
 page.setDefaultTimeout(${input.timeoutMs ?? 15000})
 await page.setViewportSize({width:check.width,height:check.height})
 const response=await page.goto(new URL(path,origin).href,{waitUntil:"domcontentloaded"})
 expect(response?.ok()).toBe(true)
 await page.locator(${JSON.stringify(input.ready ?? "body")}).filter({visible:true}).first().waitFor({state:"visible"})
 expect(new URL(page.url()).pathname).toBe(new URL(path,origin).pathname)
 await page.evaluate(readyAssets,2000)
 for(const message of check.exceptions??[])expect(thrown.map(${cleanMessage}),"Uncaught exception").not.toContain(message)
 if(check.mode){await page.locator("body").evaluate(stress,check.mode);await page.evaluate(readyAssets,2000)}
 const result=await page.evaluate(measureControls)
 for(const [kind,n] of Object.entries(check.counts))expect(result.counts[kind]??0,kind+" disappeared").toBeGreaterThanOrEqual(n)
 for(const target of check.targets)expect(result.ids,target.kind+" moved or disappeared").toContain(target.id)
${
  frames
    ? ` for(const frame of page.frames().slice(1,11))if(await (await frame.frameElement()).isVisible())result.errors.push(...(await frame.evaluate(measureControls)).errors)
`
    : ""
} expect(result.errors).toEqual([])
 for(const window of check.windows){
  await page.evaluate(async offset=>{
   const item=[...document.querySelectorAll("[data-index],[aria-rowindex],[data-chaos-row]")].find(el=>el.getClientRects().length)
   if(!item)throw Error("List marker missing")
   let root=document.scrollingElement
   for(let p=item.parentElement;p;p=p.parentElement){
    if(/auto|scroll/.test(getComputedStyle(p).overflowY)&&p.scrollHeight>p.clientHeight){root=p;break}
   }
   if(!root)throw Error("List scroller missing")
   root.scrollTo({top:offset,behavior:"instant"})
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  },window.offset)
  const later=await page.evaluate(measureControls)
  for(const id of window.ids)expect(later.ids,"Virtual control moved or disappeared").toContain(id)
  expect(later.errors,"List offset "+window.offset).toEqual([])
 }
 }finally{if(page!==fixture)await page.close()}
})
`;
}
