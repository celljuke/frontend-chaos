import type { Request } from "playwright";

type Operation = { type: string; name?: string };
// List the operations in a GraphQL document. Undefined means it could not be
// read with certainty, so the request must be treated as a write.
export function graphqlOperations(source: string): Operation[] | undefined {
  const text = source
    .replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"/g, '""')
    .replace(/#[^\n\r]*/g, " ");
  const found: Operation[] = [];
  let depth = 0,
    current: Operation | undefined;
  for (const [token] of text.matchAll(/[A-Za-z_]\w*|[{}()[\]]/g)) {
    if (/^[{([]$/.test(token)) {
      if (!depth && token === "{" && !current) found.push({ type: "query" });
      depth++;
    } else if (/^[})\]]$/.test(token)) {
      if (--depth < 0) return;
      if (!depth && token === "}") current = undefined;
    } else if (!depth) {
      if (!current) {
        if (!/^(query|mutation|subscription|fragment)$/.test(token)) return;
        found.push((current = { type: token }));
      } else current.name ??= token;
    }
  }
  return depth || current ? undefined : found;
}
export type GraphqlRead = { name?: string; variables: unknown };
// A GraphQL query is a read even when it is sent as a POST. One mutation in the
// document makes the whole request a write.
export function graphqlReads(body: string | null): GraphqlRead[] | undefined {
  let data: unknown;
  try {
    data = JSON.parse(body ?? "");
  } catch {
    return;
  }
  const items = Array.isArray(data) ? data : [data];
  const reads: GraphqlRead[] = [];
  for (const item of items) {
    if (typeof item?.query !== "string") return;
    const operations = graphqlOperations(item.query);
    const queries = operations?.filter((o) => o.type === "query") ?? [];
    if (
      !queries.length ||
      operations!.some((o) => !["query", "fragment"].includes(o.type))
    )
      return;
    reads.push({
      name:
        typeof item.operationName === "string" && item.operationName
          ? item.operationName
          : queries.length === 1
            ? queries[0].name
            : undefined,
      variables: item.variables ?? null,
    });
  }
  return reads.length ? reads : undefined;
}
// The name of the operation a request runs, for a query or a mutation.
export function graphqlName(body: string | null): string | undefined {
  try {
    const data = JSON.parse(body ?? "");
    if (typeof data?.operationName === "string" && data.operationName)
      return data.operationName;
    const named = graphqlOperations(String(data?.query))?.filter(
      (o) => o.type !== "fragment",
    );
    return named?.length === 1 ? named[0].name : undefined;
  } catch {
    return;
  }
}
const hasMutation = (body: string | null) => {
  try {
    const data = JSON.parse(body ?? "");
    return (Array.isArray(data) ? data : [data]).some(
      (item) =>
        typeof item?.query === "string" &&
        /\b(mutation|subscription)\b/.test(item.query),
    );
  } catch {
    return false;
  }
};
// Requests that only read data. The project can list POST paths that do too.
export function isRead(request: Request, postReads: string[] = []) {
  const method = request.method();
  if (method === "GET" || method === "HEAD") return true;
  if (
    method !== "POST" ||
    !["fetch", "xhr"].includes(request.resourceType()) ||
    "next-action" in request.headers()
  )
    return false;
  const body = request.postData();
  return (
    !!graphqlReads(body) ||
    (postReads.includes(new URL(request.url()).pathname) && !hasMutation(body))
  );
}
// How a page opened with a project configuration tells reads from writes.
export const readRules = new WeakMap<
  import("playwright").Page,
  (request: Request) => boolean
>();
