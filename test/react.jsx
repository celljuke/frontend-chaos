import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
function Search() {
  const [value, setValue] = useState("");
  const [data, setData] = useState("Idle");
  const [active, setActive] = useState(0);
  const last = useRef(0);
  useEffect(() => {
    if (!value) return;
    const id = ++last.current;
    const timer = setTimeout(async () => {
      setActive((n) => n + 1);
      try {
        const response = await fetch("/search?q=" + value);
        const result = await response.json();
        if (id === last.current || location.search === "?broken")
          setData(result.result);
      } finally {
        setActive((n) => n - 1);
      }
    }, 40);
    return () => clearTimeout(timer);
  }, [value]);
  return (
    <>
      <input
        id="query"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <output id="result">{data}</output>
      <p id="status">{active ? "Pending" : "Settled"}</p>
    </>
  );
}
createRoot(document.getElementById("app")).render(<Search />);
