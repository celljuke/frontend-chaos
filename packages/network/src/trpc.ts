// Never include input strings in reports. They only identify retries in memory.
export function procedures(url: URL, endpoint = "/api/trpc") {
  if (!url.pathname.startsWith(endpoint + "/")) return [];
  const names = url.pathname.slice(endpoint.length + 1).split(",");
  return names.length <= 100 &&
    names.every(
      (n) => /^[a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*)*$/.test(n) && n.length <= 160,
    )
    ? names
    : [];
}

export function trpcRead(url: URL, endpoint: string, procedure: string) {
  const names = procedures(url, endpoint);
  const index = names.indexOf(procedure);
  if (index < 0) return;
  const batch = url.searchParams.get("batch") === "1";
  if (
    names.lastIndexOf(procedure) !== index ||
    (!batch && names.length > 1) ||
    url.searchParams.getAll("input").length > 1
  )
    throw Error("Ambiguous tRPC read");
  let raw;
  try {
    raw = JSON.parse(url.searchParams.get("input") ?? "null");
  } catch {
    throw Error("Invalid tRPC input");
  }
  const value = batch ? raw?.[index] : raw;
  const siblings = names.filter((_, i) => i !== index);
  const peerURL = new URL(url);
  if (siblings.length) {
    peerURL.pathname = endpoint + "/" + siblings.join(",");
    const inputs: Record<number, unknown> = {};
    names.forEach((_, i) => {
      if (i !== index && raw?.[i] !== undefined)
        inputs[i < index ? i : i - 1] = raw[i];
    });
    if (url.searchParams.has("input"))
      peerURL.searchParams.set("input", JSON.stringify(inputs));
  }
  return {
    batch,
    index,
    count: names.length,
    input: JSON.stringify(value) ?? "undefined",
    peerURL,
  };
}

// Keep the local CA and pinned address for the other GETs in a mixed batch.
export const peerReads = new WeakMap<
  import("playwright").Page,
  (route: import("playwright").Route, url: URL) => Promise<unknown>
>();
