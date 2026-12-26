// Runs in the page after an error appeared as text. Undefined means that the
// text was not found again, so nothing can be said about it.
export function isAnnounced(lines: string[]): boolean | undefined {
  const clean = (text: string | null | undefined) =>
    (text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const wanted = lines.map(clean).filter(Boolean);
  const focused = document.activeElement;
  const described = new Set(
    ["aria-describedby", "aria-errormessage"].flatMap(
      (a) => focused?.getAttribute(a)?.split(/\s+/) ?? [],
    ),
  );
  let found: boolean | undefined;
  for (const e of document.body.querySelectorAll<HTMLElement>("*")) {
    const text = clean(e.innerText);
    if (!wanted.some((line) => text.includes(line))) continue;
    // The innermost element that holds the whole line.
    if (
      [...e.children].some((c) =>
        wanted.some((line) =>
          clean((c as HTMLElement).innerText).includes(line),
        ),
      )
    )
      continue;
    found ??= false;
    const spoken = e.closest(
      'output,dialog[open],[role="alert"],[role="status"],[role="log"],[role="dialog"],[role="alertdialog"],[aria-live="polite"],[aria-live="assertive"]',
    );
    let near: Element | null = e;
    while (near && near !== focused && !(near.id && described.has(near.id)))
      near = near.parentElement;
    if (spoken || (near && near !== document.body)) return true;
  }
  return found;
}
