export async function panel(action, path, id) {
  if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname))
    throw Error("Local tabs only");
  const key = Symbol.for("frontend-chaos.queue");
  let state = window[key];
  if (action === "arm") {
    if (state) throw Error("Stop the current queue first");
    if (!/^\/[^?#]*$/.test(path))
      throw Error("Enter an exact path without query string");
    const original = window.fetch;
    state = window[key] = { original, queue: [], next: 0, path };
    state.wrapper = window.fetch = async function (input, init) {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        document.baseURI,
      );
      const method =
        init?.method ?? (input instanceof Request ? input.method : "GET");
      if (
        method.toUpperCase() !== "GET" ||
        url.origin !== location.origin ||
        url.pathname !== path
      )
        return original.call(this, input, init);
      const n = ++state.next;
      const result = await original.call(this, input, init);
      if (window[key] !== state) return result;
      return new Promise((resolve) =>
        state.queue.push({ id: n, release: () => resolve(result) }),
      );
    };
  }
  if (!state) return { active: false, ids: [] };
  const release = (item) => {
    state.queue.splice(state.queue.indexOf(item), 1);
    item.release();
  };
  if (action === "one") {
    const item = state.queue.find((x) => x.id === id);
    if (item) release(item);
  }
  if (action === "reverse" || action === "reset") {
    if (action === "reset") {
      if (window.fetch === state.wrapper) window.fetch = state.original;
      delete window[key];
    }
    for (const item of [...state.queue].sort((a, b) => b.id - a.id)) {
      if (state.queue.includes(item)) release(item);
      if (action === "reverse")
        await new Promise((resolve) => setTimeout(resolve, 120));
    }
  }
  return {
    active: !!window[key],
    path: state.path,
    ids: state.queue.map((item) => item.id),
  };
}
