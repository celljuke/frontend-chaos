import { coverageSummary } from "./coverage.js";
import type { Row } from "./scan.js";
type Geometry = NonNullable<Row["geometry"]>;
type Probe = Geometry["horizontalChecks"][number];
export function explainScroll({ name, probe }: Probe) {
  const containers = probe.containers ?? [];
  const needed = containers.filter((c) => c.required);
  const moved = containers.filter((c) => c.start !== c.used);
  const steps = (needed.length ? needed : moved).map(
    (c) =>
      c.name +
      " " +
      (c.used - c.start > 0 ? "+" : "") +
      Math.round(c.used - c.start) +
      "px",
  );
  const action =
    probe.outcome === "reachable"
      ? steps.length
        ? (needed.length ? "Reachable with " : "Reached after ") +
          steps.join(" and ")
        : "Reachable at original horizontal offset"
      : (probe.outcome ?? "Check reachability") + " at best sampled position";
  return (
    (name ?? "Control") +
    " · " +
    action +
    " · " +
    probe.visiblePercent +
    "% horizontally visible at maximum scroll"
  );
}

const failureTitles = {
  "error-shown": "Error shown",
  blank: "Page goes blank when a request keeps failing",
  "stuck-loading": "Page loads forever when a request keeps failing",
  silent: "No error message when a request keeps failing",
};
type Defect = {
  title: string;
  cause: string;
  fix: string;
  observations: number;
  confirmed: number;
  checks: string[];
  widths: number[];
  controls: string[];
  examples: string[];
  impact: string;
  priority: number;
  exampleWidth: number;
  exampleControl: string;
  // Where to find the example control in the page.
  selector?: string;
};
export function triage(rows: Row[], skipped = 0) {
  const grouped = new Map<string, Defect>();
  const counts = { pass: 0, review: 0, confirmed: 0, incomplete: 0 };
  const network: string[] = [];
  const suppressed: Record<string, number> = {};
  const variations: string[] = [];
  let scrollExample = "",
    mostRequired = 0,
    intermittent = 0;
  for (const row of rows) {
    counts[row.status]++;
    // Responsive discovery appends layout checks after the dedicated network probes.
    if (row.name === "slow" || /^(retry|fails)-/.test(row.name)) {
      network.push(
        [
          row.name,
          row.status,
          row.recovery ??
            (row.failure?.defect ? failureTitles[row.failure.kind] : undefined),
          row.network &&
            row.network.retries +
              (row.network.retries === 1 ? " retry" : " retries"),
        ]
          .filter(Boolean)
          .join(" · "),
      );
    }
    if (row.failure?.defect) {
      const title = failureTitles[row.failure.kind];
      const repeated = row.status === "confirmed";
      const retries = row.network?.retries ?? 0;
      grouped.set(row.name, {
        title,
        cause: "Missing error state",
        fix: "When the request fails for good, show a message and a way to try again.",
        observations: repeated ? 2 : 1,
        confirmed: repeated ? 2 : 0,
        checks: [row.name],
        widths: [row.width],
        controls: [],
        examples: [row.name],
        impact:
          "failed for good after " +
          retries +
          (retries === 1 ? " retry" : " retries"),
        priority: 15,
        exampleWidth: row.width,
        exampleControl: "whole page",
      });
    }
    for (const [reason, n] of Object.entries(row.geometry?.suppressed ?? {}))
      suppressed[reason] = (suppressed[reason] ?? 0) + n;
    if (row.reproduction?.result === "intermittent") {
      intermittent++;
      const { differences, attempts, matches, controlMatches } =
        row.reproduction;
      variations.push(
        row.name +
          " · " +
          matches +
          "/" +
          attempts +
          " identical · changed " +
          differences?.join(", ") +
          (row.reproduction.explanation
            ? " · " + row.reproduction.explanation
            : (row.reproduction.layoutChanges?.length
                ? " · " + row.reproduction.layoutChanges.join(" · ")
                : "") +
              (controlMatches?.length &&
              controlMatches.every((n) => n === attempts)
                ? " · control findings retained"
                : "")),
      );
    }
    for (const check of row.geometry?.horizontalChecks ?? []) {
      const required =
        check.probe.containers?.filter((c) => c.required).length ?? 0;
      if (required > mostRequired) {
        mostRequired = required;
        scrollExample = row.width + "px · " + explainScroll(check);
      }
    }
    for (const [index, p] of (row.geometry?.problems ?? []).entries()) {
      const component = p.component ?? p.id;
      const list = component.split(" > row(*)")[0].split("@").at(-1);
      const peer = p.peer && p.receiverPath;
      const sidebar = p.sidebar;
      const scope = sidebar
        ? p.ancestor
        : peer
          ? [component.split("@").at(-1), p.receiverPath].sort()
          : component.includes(" > row(*)")
            ? list
            : (p.ancestor ?? component);
      const family = sidebar
        ? "sidebar"
        : peer
          ? "peer"
          : p.kind.includes("covered") || p.kind === "click-intercepted"
            ? "interception"
            : p.kind === "pointer-disabled"
              ? "disabled"
              : "visibility";
      const key = JSON.stringify([scope, family, p.cause]);
      const name = p.name.replace(/ · row \d+$| #\d+$/, "");
      const target = name.split(" (")[0];
      const blocker = p.receiver?.split(" (")[0];
      const title = sidebar
        ? "Sidebar constrains " + target
        : peer
          ? p.coversText
            ? blocker + " covers text of " + target
            : target + " overlaps " + blocker
          : family === "interception"
            ? target + " blocked by " + (blocker ?? "an overlay")
            : family === "disabled"
              ? target + " ignores pointer input"
              : target +
                (p.kind === "unreachable"
                  ? " is unreachable"
                  : " is partially visible");
      const group: Defect = grouped.get(key) ?? {
        title,
        cause: p.cause,
        fix: p.fix,
        observations: 0,
        confirmed: 0,
        checks: [],
        widths: [],
        controls: [],
        examples: [],
        impact: "",
        priority: 0,
        exampleWidth: row.width,
        exampleControl: p.name,
        selector: p.selector,
      };
      const repeat = row.reproduction;
      const confirmed =
        !!repeat &&
        repeat.attempts > 1 &&
        repeat.result !== "incomplete" &&
        repeat.controlMatches?.[index] === repeat.attempts &&
        p.confidence === "high";
      group.observations++;
      if (confirmed) group.confirmed++;
      if (!group.checks.includes(row.name)) group.checks.push(row.name);
      if (!group.widths.includes(row.width)) group.widths.push(row.width);
      if (!group.controls.includes(name)) group.controls.push(name);
      const ref = row.name + ":" + (index + 1);
      const priority =
        (confirmed ? 10 : 0) +
        (p.kind === "unreachable" || p.centerIntercepted
          ? 4
          : peer
            ? 3
            : p.confidence === "high"
              ? 2
              : 1);
      if (priority > group.priority) {
        group.priority = priority;
        group.exampleWidth = row.width;
        group.exampleControl = p.name;
        group.selector = p.selector;
        group.title = title;
        group.fix = p.fix;
        group.impact = sidebar
          ? Math.round(sidebar.width) +
            "px sidebar leaves " +
            Math.round(sidebar.remaining) +
            "px"
          : p.coversText
            ? "the button hides part of the text"
            : p.receiver
              ? Math.round(p.geometricCoverage) +
                "% overlap, " +
                p.sampledInterception +
                "% sampled interception"
              : p.visiblePercent + "% visible";
        group.examples.unshift(ref);
      } else if (group.examples.length < 3) group.examples.push(ref);
      group.examples.length = Math.min(group.examples.length, 3);
      grouped.set(key, group);
    }
  }
  const defects = [...grouped.values()].sort(
    (a, b) => b.priority - a.priority || b.observations - a.observations,
  );
  const repeatedTitles = new Set<string>();
  const seen = new Set<string>();
  for (const d of defects) {
    d.widths.sort((a, b) => a - b);
    if (seen.has(d.title)) repeatedTitles.add(d.title);
    seen.add(d.title);
  }
  const confirmed = defects.filter((d) => d.confirmed).length;
  // Prefer different causes within each evidence tier, then fill spare slots.
  const actions: Defect[] = [];
  const causes = new Set<string>();
  const titles = new Set<string>();
  for (const repeated of [true, false]) {
    const tier = defects.filter((d) => Boolean(d.confirmed) === repeated);
    for (const distinctCause of [true, false]) {
      for (const d of tier) {
        if (actions.length === 3) break;
        if (titles.has(d.title) || (distinctCause && causes.has(d.cause)))
          continue;
        causes.add(d.cause);
        titles.add(d.title);
        actions.push(d);
      }
    }
  }
  const coverage = coverageSummary(rows);
  const summary = {
    headline:
      rows.length +
      " checks · " +
      defects.length +
      (defects.length === 1 ? " candidate defect" : " candidate defects") +
      " · " +
      confirmed +
      " with repeated high-confidence evidence",
    counts,
    skipped,
    intermittent,
    variations,
    suppressed,
    network,
    coverage: coverage.lines,
    coverageOmitted: coverage.omitted,
    scrollExample,
    actions: actions.slice(0, 3).map((d) => ({
      title: d.title,
      cause: d.cause,
      width: d.exampleWidth,
      control: d.exampleControl,
      impact: d.impact,
      fix: d.fix,
      example: d.examples[0],
      selector: d.selector,
      confirmed: d.confirmed > 0,
    })),
    next:
      coverage.next ??
      (skipped || counts.incomplete
        ? "Resolve incomplete checks before accepting a fix."
        : defects.length
          ? "Start with " +
            defects[0].examples[0] +
            ". Verify the suspected cause and rerun the same plan."
          : counts.review || counts.confirmed
            ? "Inspect layout, assertion, runtime and network evidence."
            : coverage.lines.length
              ? "No layout issues observed. Review the listed requests and errors."
              : "No further issues observed in the sampled checks."),
  };
  for (const d of defects)
    if (repeatedTitles.has(d.title)) d.title += " · " + d.cause;
  return { summary, defects };
}
