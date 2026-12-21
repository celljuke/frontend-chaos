"use client";
import { useRef, useState } from "react";

export default function SearchPage() {
  const latest = useRef(0);
  const [pending, setPending] = useState(0);
  const [result, setResult] = useState("Idle");
  async function search(query: string) {
    const id = ++latest.current;
    if (!query) return setResult("Idle");
    setPending((n) => n + 1);
    try {
      const response = await fetch("/search?q=" + encodeURIComponent(query));
      if (!response.ok) throw Error("Search failed");
      const data: { result: string } = await response.json();
      if (id === latest.current) setResult(data.result);
    } catch {
      if (id === latest.current) setResult("Search failed");
    } finally {
      setPending((n) => n - 1);
    }
  }
  return (
    <main>
      <label>
        City{" "}
        <input
          id="query"
          onChange={(e) => void search(e.currentTarget.value)}
        />
      </label>
      <output id="fixed">{result}</output>
      <p id="status">{pending ? "Pending" : "Settled"}</p>
    </main>
  );
}
