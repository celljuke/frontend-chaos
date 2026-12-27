// Serialized into the browser, including standalone exports. Never persist page text.
export function measureControls(
  capture: boolean | void | { scope: string } = false,
) {
  const selector =
    'button,input,select,textarea,[role="button"],[role="checkbox"],[role="switch"],[role="radio"],[role="menuitem"],[role="tab"],[role="combobox"],[role="link"],[aria-haspopup]:not([aria-haspopup="false"]),[data-chaos-control],[data-radix-collection-item][tabindex],a[href],summary,[contenteditable="true"],[tabindex]:not([tabindex="-1"])';
  const counts: Record<string, number> = {},
    errors: string[] = [],
    suppressed: Record<string, number> = {},
    ids: string[] = [];
  function skip(reason: string) {
    suppressed[reason] = (suppressed[reason] ?? 0) + 1;
  }
  // Web components keep controls in open shadow trees. Follow the tree a person
  // sees, so a slotted element belongs to the component that shows it.
  const hostOf = (e: Element) => {
    const root = e.getRootNode();
    return root instanceof ShadowRoot ? root.host : null;
  };
  const above = (e: Element): Element | null =>
    e.assignedSlot ?? e.parentElement ?? hostOf(e);
  let layered = false;
  // A closed tree is only known when the page was watched from the start.
  const closed = (
    window as unknown as Record<
      symbol,
      WeakMap<Element, ShadowRoot> | undefined
    >
  )[Symbol.for("frontend-chaos.closed-roots")];
  const shadowOf = (e: Element | null) =>
    e && (e.shadowRoot ?? closed?.get(e) ?? null);
  function near(el: Element, wanted: string) {
    for (let e: Element | null = el; e; e = hostOf(e)) {
      const found = e.closest(wanted);
      if (found) return found;
    }
    return null;
  }
  function holds(outer: Node, inner: Element | null | undefined) {
    if (!inner || outer === document || outer.contains(inner)) return !!inner;
    for (let e = layered && above(inner); e; e = above(e))
      if (e === outer) return true;
    return false;
  }
  function topAt(x: number, y: number) {
    let found = document.elementFromPoint(x, y);
    for (let root = shadowOf(found); found && root; root = shadowOf(found)) {
      const inner = root.elementFromPoint(x, y);
      if (!inner || inner === found || !holds(found, inner)) break;
      found = inner;
    }
    return found;
  }
  const allAt = (el: Element, x: number, y: number) => {
    const root = el.getRootNode();
    return [
      ...document.elementsFromPoint(x, y),
      ...(root instanceof ShadowRoot ? root.elementsFromPoint(x, y) : []),
    ];
  };
  function collect(root: Document | ShadowRoot): Element[] {
    const found = [...root.querySelectorAll(selector)];
    for (const e of root.querySelectorAll("*")) {
      const inner = shadowOf(e);
      // Development toolbars are not part of the app.
      if (inner && !/^(nextjs-portal|astro-dev-toolbar)$/.test(e.localName)) {
        layered = true;
        found.push(...collect(inner));
      }
    }
    return found;
  }
  // React's development build knows which component rendered an element. The
  // names come from source code, never from page content.
  const generic =
    /^(?:_?[a-z]|.{1,2}$|(?:Primitive|Slot|Styled|Motion|Memo|ForwardRef|Radix|Popper|Portal|Presence|Provider|Context|Fragment|Suspense|Link|Button|Icon|IconButton|Badge|Input|Box|Flex|Stack|Div|Comp|Component|Trigger|Root|Item|Content|Wrapper|Container|Layout|Page|App|Anonymous|Unknown)(?:$|[A-Z.]))|(?:Trigger|Slot|SlotClone|Provider|Context|Boundary|Router|Primitive|Impl|Root|Item|Anchor|Handler|Layout|Page)$/;
  const library =
    /^(?:Tooltip|Popover|Dropdown|Dialog|Sheet|Select|Command|Tabs|Toggle|Collapsible|Accordion|ScrollArea|Table|DataTable|Form|Label|Card|Menu|Sidebar|Header|Footer|Nav|Toolbar|Checkbox|Switch)(?:Trigger|Content|Item|Button|Group|Menu|Header|Footer|Label|Root|List|Provider|Inset|Rail|Area|Row|Cell|Body|Head)*$/;
  // Whether something in front hides text or an image that a person sees in el.
  function covers(front: DOMRect, el: Element) {
    const walker = document.createTreeWalker(
      el,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    );
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node instanceof Element ? node : node.parentElement!;
      let boxes: DOMRect[];
      if (node instanceof Element) {
        if (!node.matches("img,svg,video,canvas,input,progress,meter"))
          continue;
        boxes = [node.getBoundingClientRect()];
      } else {
        if (!node.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        boxes = [...range.getClientRects()];
      }
      if (
        !parent.checkVisibility({
          checkOpacity: true,
          checkVisibilityCSS: true,
        })
      )
        continue;
      for (const b of boxes) {
        let { left, top, right, bottom } = b;
        // Text that is cut off with an ellipsis ends where its box ends.
        for (let e: Element | null = parent; e; e = e.parentElement) {
          if (getComputedStyle(e).overflow !== "visible") {
            const c = e.getBoundingClientRect();
            left = Math.max(left, c.left);
            top = Math.max(top, c.top);
            right = Math.min(right, c.right);
            bottom = Math.min(bottom, c.bottom);
          }
          if (e === el) break;
        }
        if (
          Math.min(right, front.right) - Math.max(left, front.left) > 1 &&
          Math.min(bottom, front.bottom) - Math.max(top, front.top) > 1
        )
          return true;
      }
    }
    return false;
  }
  function component(el: Element) {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    type Fiber = { _debugOwner?: Fiber; type?: unknown; name?: unknown };
    let fiber = key
      ? (el as unknown as Record<string, Fiber>)[key]._debugOwner
      : undefined;
    for (let i = 0; fiber && i < 8; i++, fiber = fiber._debugOwner) {
      const type = fiber.type as
        { displayName?: unknown; name?: unknown } | undefined;
      const name = type?.displayName ?? type?.name ?? fiber.name;
      if (
        typeof name === "string" &&
        /^[A-Z][A-Za-z]{2,39}$/.test(name) &&
        !generic.test(name) &&
        !library.test(name)
      )
        return name;
    }
  }
  // Turn a name written by a developer into words. Skip anything that could be
  // generated or belong to a record, such as ids with digits.
  function developerName(el: Element) {
    const words = (value: string) =>
      value
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/[-_.\s]+/g, " ")
        .trim()
        .toLowerCase();
    if (!near(el, rowSelector)) {
      const id = el.getAttribute("data-testid") ?? el.getAttribute("name");
      if (
        id &&
        /^[a-zA-Z]+(?:[-_.][a-zA-Z]+)*$/.test(id) &&
        id.length <= 40 &&
        /filter|button|btn|toggle|trigger|select|menu|picker|search|tab|link|action|dropdown|input|field|view|column|sort|page|nav/i.test(
          id,
        )
      )
        return words(id);
    }
    // The first part of a route is a page name.
    const route =
      !near(el, rowSelector) &&
      near(el, "nav,aside,header,[role=navigation]") &&
      el.getAttribute("href")?.match(/^\/([a-z]+(?:-[a-z]+)*)(?:[/?#]|$)/)?.[1];
    if (route) return "link to /" + route;
    // Say where it comes from, because it can differ from the visible text.
    const name = component(el);
    return name && words(name) + " component";
  }
  // Text as the app wrote it, without what a stress check added.
  const originals = (
    window as unknown as Record<
      symbol,
      WeakMap<Node, { before: string; after: string }> | undefined
    >
  )[Symbol.for("frontend-chaos.original-text")];
  function textOf(el: Element | null | undefined) {
    if (!el || !originals) return el?.textContent;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let text = "";
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const known = originals.get(node);
      text += known && known.after === node.data ? known.before : node.data;
    }
    return text;
  }
  // Common words in app controls. Words that are also first names are left out.
  const uiWords = new Set(
    "a about accept access account accounts action actions active activities activity add admin advanced again agent agents alert alerts all analysis analytics and any api app application applications apply approve approved archive archived area arrange article articles as asc ascending asset assets assign assigned assignee assignees at attachments audit author automation automations away back backlog bar basic batch before between billing board boards bookmarks browse bulk by calendar campaign campaigns cancel cart case cases catalog categories category change changes channel channels chart charts chat check checkout choose clear click close closed code collapse collections color column columns comment comments companies company compare complete completed condition config configuration configure confirm connect connections connector connectors contact contacts content copy cost count country counts create created creator critical current custom customer customers customize daily dark dashboard dashboards data database date dates day days default delete deleted delivery deny department desc descending description design detail details detection detections device devices disable disabled discard display docs document documentation documents done down download draft drafts due duplicate duration edit email emails empty enable enabled end endpoint endpoints entities entity entries entry environment environments error errors escalate escalated event events evidence exclude exit expand explore export failed false faq favorites feature features feed feedback fields file files filter filtered filters find finish first folder folders for forward from full general go graph grid group grouped groups guide guides health help hide high history home hour hours id import in inactive inbox incident incidents include incoming info information insights install integration integrations inventory invite invoice invoices ioc iocs ip issue issues item items job jobs keys kind knowledge label labels language languages last latest layout learn less level library light like link links list lists live load location locations log login logout logs low mail main manage management manager map maximum media medium member members menu merge message messages metrics minimum minutes missing mode model models monitor monitoring month monthly more move ms my name names navigation network never new newest news next no none not note notes notifications number of off offline oldest on online only open options or order orders organization organizations other outgoing overview owner owners page pages paid panel parent password paste path pause paused payment payments pending people per percent performance period permissions personal phone pin pinned pipeline pipelines plan plans platform play playbook playbooks policies policy popular position posts preferences preview previous print priority private process product products profile progress project projects properties property public publish published quantity queries query queue quick range rate rating read recent records redo refresh region registry reject rejected related release releases remove rename reopen reorder replace reply report reports request requests reset resolution resolve resolved resource resources response restart restore results resume retry return review reviews risk role roles rule rules run running runs sales save saved schedule scheduled schema score search section security see select selected send sent server servers service services session sessions set settings setup severity share shared shipping show sidebar sign size skip sla slas snooze snoozed sort source sources space spam start started state statistics stats status step steps stop storage store subject submit subscribe subscription subscriptions suggestions summary support switch sync system systems tab table tables tabs tag tags target task tasks team teams template templates tenant terminal test tests text theme threat threats ticket tickets time timeline timezone title to today toggle tools top total trash triage trigger triggers true turn type types unassigned undo unread up update updated updates upgrade upload url urls usage use user username users value values vendor verify version versions view viewed views visibility visible warning warnings watch watchlist web webhook webhooks week weekly welcome widget widgets window with workflow workflows workspace workspaces year yes yesterday you your zone zoom".split(
      " ",
    ),
  );
  // Accessible or visible text is used only when every word is a common one.
  function plainText(value: string) {
    const found = value
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .replace(/[\d.,:…()+*/&|_-]+/g, " ")
      .trim()
      .split(/\s+/);
    if (found.length <= 5 && found.every((word) => uiWords.has(word)))
      return found
        .map((word) =>
          word.replace(/^(api|faq|id|ioc|ip|sla|url)(?=s?$)/, (short) =>
            short.toUpperCase(),
          ),
        )
        .join(" ");
  }
  function label(el: Element) {
    const kind = el.matches("button,input,textarea,select,a,summary")
      ? el.localName
      : "control";
    const referenced = el
      .getAttribute("aria-labelledby")
      ?.split(/\s+/)
      .map((id) =>
        textOf((el.getRootNode() as Document | ShadowRoot).getElementById(id)),
      )
      .join(" ")
      .trim();
    // Only emit a fixed vocabulary. Try other hints when the accessible
    // label is dynamic or contains account-specific information.
    const names =
      "change status|change assignee|assign to|more options|actions|open actions|create task|toggle sidebar|user menu|set status|status|assignee|delete|submit|email|password|remember me|search|help|save|close|open menu|menu|more actions|cancel|next|previous|sign in|retry|edit|apply|filters|saved filters|send|new|assign|sort|refresh|skip to main content|select row|select all|settings|expand|collapse|remove|add|details|filter|clear|download|upload|notifications|profile|more filters|view details|reset|back|continue|confirm|copy|archive|select|toggle menu|row actions|open|resolve|resolved|in progress|closed|pending|active|inactive|open filters|toggle filters|add filter|clear filters|sort by|more|toggle navigation|open navigation|open sidebar|close sidebar|select language|language|change language|select item|select all rows|show password|hide password|open settings|toggle theme|jql|theme|select theme|switch theme|search filters|create your first filter|create filter|create case|create alert|language selector|more options menu".split(
        "|",
      );
    const circularTrigger =
      el.matches('[aria-haspopup="dialog"]') &&
      el.querySelector("span.rounded-full.overflow-hidden");
    if (
      el.matches("a[href]") &&
      el.querySelector(selector) &&
      near(el, rowSelector)
    )
      return "Row link (a)";
    const icon = el.querySelector("svg");
    const candidates = [
      referenced,
      el.getAttribute("aria-label"),
      el.getAttribute("data-chaos-control"),
      el.getAttribute("title"),
      icon?.getAttribute("aria-label"),
      textOf(icon?.querySelector("title")),
      el.querySelector("img[alt]")?.getAttribute("alt"),
      textOf(el.querySelector(".sr-only,[data-visually-hidden]")),
      el.getAttribute("data-tooltip"),
      circularTrigger
        ? undefined
        : el.matches('[id*="-status-" i]')
          ? "Status"
          : undefined,
      el instanceof HTMLInputElement ||
      el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement
        ? textOf(el.labels?.[0])
        : circularTrigger
          ? undefined
          : textOf(el),
      el.getAttribute("placeholder"),
    ];
    for (const value of candidates) {
      if (!value || value.length > 100) continue;
      const text = value
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ")
        .replace(/[.…:]+$/, "");
      const matched = names.find(
        (n) =>
          text === n ||
          (text.startsWith(n + " ") && n.startsWith(text.slice(n.length + 1))),
      );
      if (matched)
        return (
          matched.charAt(0).toUpperCase() + matched.slice(1) + " (" + kind + ")"
        );
    }
    // Text inside data rows can be a record, so it needs an exact match above.
    if (
      !near(el, rowSelector) ||
      (near(el, "nav,header,aside,[role=navigation],[role=toolbar]") &&
        !near(el, "[data-index],[aria-rowindex],[data-chaos-row],tr"))
    )
      for (const value of candidates) {
        const text = value && value.length <= 60 && plainText(value);
        if (text)
          return (
            text.charAt(0).toUpperCase() + text.slice(1) + " (" + kind + ")"
          );
      }
    const hint = [
      el.getAttribute("data-testid"),
      el.getAttribute("name"),
      el.id,
      el.getAttribute("class"),
      icon?.getAttribute("class"),
      icon?.getAttribute("data-icon"),
      icon?.getAttribute("data-lucide"),
      el.getAttribute("data-icon"),
      el.getAttribute("data-slot"),
      icon?.querySelector("use")?.getAttribute("href")?.split("#")[1],
    ]
      .join(" ")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z]+/);
    const has = (...words: string[]) => words.some((w) => hint.includes(w));
    const role = el.getAttribute("role") ?? "";
    function infer() {
      if (
        el.matches('[role="checkbox"],input[type=checkbox]') &&
        near(el, rowSelector)
      )
        return "Select row";
      if (
        role === "combobox" &&
        near(el, 'header,nav,[role="banner"]') &&
        el.querySelector("svg,img") &&
        /^[a-z]{2}(?:\s+[a-z]{1,2})?$/i.test(textOf(el)?.trim() ?? "")
      )
        return "Language";
      if (el.matches("a[href]") && near(el, "nav,header,[role=navigation]"))
        return "Navigation link";
      if (el.matches("a[href]") && near(el, rowSelector)) return "Row link";
      if (has("theme", "moon", "sun")) return "Theme";
      if (
        has("jql") ||
        (role === "combobox" &&
          el.parentElement?.querySelector(
            '[data-mode="jql"],[data-slot="jql"]',
          ))
      )
        return "JQL";
      if (
        has("flag") ||
        el.querySelector(
          '[data-country],[class*="flag-icon"],[class*="lucide-globe"]',
        )
      )
        return "Language";
      if (has("languages", "language", "locale", "globe")) return "Language";
      if (has("sidebar") || (has("panel") && has("left", "right")))
        return "Toggle sidebar";
      if (has("trash", "delete")) return "Delete";
      if (has("pencil", "edit")) return "Edit";
      if (has("bell", "notifications")) return "Notifications";
      if (has("refresh", "reload")) return "Refresh";
      if (has("settings", "cog", "gear")) return "Settings";
      if (has("funnel", "sliders")) return "Filters";
      if (has("dots", "more", "ellipsis")) return "Menu";
      if (has("sort") || (has("arrow", "arrows") && has("up") && has("down")))
        return "Sort";
      if (has("plus")) return "Add";
      if (has("copy", "clipboard")) return "Copy";
      if (has("maximize")) return "Expand";
      if (has("minimize")) return "Collapse";
      if (has("download")) return "Download";
      if (has("upload")) return "Upload";
      if (el.matches("a[href]")) return "Link";
      if (has("assignee", "assign")) return "Assignee";
      if (has("status")) return "Status";
      if (
        has("ellipsis", "kebab", "menu") ||
        el.matches('[aria-haspopup="menu"]')
      )
        return "Menu";
      if (has("search") || el.matches("input[type=search]")) return "Search";
      if (has("filter", "filters")) return "Filters";
      if (
        circularTrigger ||
        has("avatar") ||
        el.querySelector('[data-slot="avatar"],[class*="avatar" i]')
      )
        return "Avatar";
      if (has("sort")) return "Sort";
      if (el.matches("input[type=checkbox]")) return "Checkbox";
      if (el.matches("input[type=password]")) return "Password";
      if (el.matches("input[type=email]")) return "Email";
      if (el.matches("button[type=submit],input[type=submit]")) return "Submit";
      if (
        /^(switch|checkbox|tab|radio|menuitem|combobox|slider|textbox|link)$/.test(
          role,
        )
      )
        return role;
      if (
        near(el, '[role="search"]') ||
        el.parentElement?.querySelector(
          ':scope > input[type="search"],:scope > input[role="searchbox"],:scope > input[placeholder*="search" i]',
        )
      )
        return "Search field action";
      if (el.matches("[aria-haspopup]")) {
        if (near(el, 'aside,[role="complementary"]')) return "Sidebar popup";
        if (near(el, 'header,[role="banner"]')) return "Header popup";
        if (near(el, rowSelector)) return "Row popup";
        return "Popup";
      }
      return el.matches("input,textarea") ? "Field" : "Action";
    }
    const inferred = infer();
    // These say what the control is, not which one it is.
    if (
      /^(Action|Field|Link|Navigation link|Popup|Sidebar popup|Header popup|Row popup|Search field action|Menu|Filters|switch|checkbox|tab|radio|menuitem|combobox|slider|textbox|link)$/.test(
        inferred,
      )
    ) {
      const known = developerName(el);
      if (known)
        return (
          known.charAt(0).toUpperCase() + known.slice(1) + " (" + kind + ")"
        );
    }
    return inferred + " (" + kind + ")";
  }
  function path(el: Element) {
    const parts: string[] = [];
    for (let p: Element | null = el; p && p !== document.body;) {
      let index = 1;
      for (let s = p.previousElementSibling; s; s = s.previousElementSibling)
        index++;
      const host: Element | null = p.parentElement ? null : hostOf(p);
      parts.unshift((host ? ">> " : "> ") + ":nth-child(" + index + ")");
      p = p.parentElement ?? host;
    }
    return ["body", ...parts].join(" ");
  }
  const box = (r: DOMRect) => ({
    x: r.left,
    y: r.top,
    w: r.width,
    h: r.height,
  });
  type Box = ReturnType<typeof box>;
  type Horizontal = {
    before: Box;
    maximum: Box;
    visiblePercent: number;
    centerHit: boolean;
    offsets: number[];
    containers: {
      name: string;
      selector: string;
      start: number;
      maximum: number;
      used: number;
      required: boolean;
    }[];
    outcome: string;
  };
  type Problem = {
    component: string;
    rowIndex?: number;
    windowIndex?: number;
    measured: Box;
    horizontal?: Horizontal;
    sidebar?: { width: number; remaining: number; share: number };
    advisory?: string;
    peer?: boolean;
    // A button in front of a link hides text or an image of the link.
    coversText?: boolean;
    receiverPath?: string;
    measuredBlocker?: Box;
    measuredIntersection?: Box;
    id: string;
    name: string;
    selector: string;
    kind: string;
    receiver?: string;
    rect?: Box;
    blocker?: Box;
    intersection?: Box;
    geometricCoverage: number;
    sampledInterception: number;
    centerIntercepted: boolean;
    samples: number;
    visiblePercent: number;
    confidence: string;
    cause: string;
    fix: string;
    ancestor: string;
    scrolled: boolean;
    constraint?: Box;
    stack?: string[];
  };
  const problems: Problem[] = [];
  const targets: Element[] = [];
  const horizontalChecks: { id: string; name: string; probe: Horizontal }[] =
    [];
  const rowSelector =
    '[data-index],[aria-rowindex],[data-chaos-row],[role="row"],tr,li,[role="listitem"]';
  const rowOf = (el: Element) =>
    near(el, "[data-index],[aria-rowindex],[data-chaos-row]") ??
    near(el, rowSelector);
  const componentPath = (el: Element) => {
    const row = rowOf(el);
    if (!row) return path(el);
    return (
      path(row.parentElement ?? row) +
      " > row(*)" +
      path(el).slice(path(row).length)
    );
  };
  function indexOfRow(row: Element | null) {
    const value =
      row?.getAttribute("data-index") ??
      row?.getAttribute("aria-rowindex") ??
      row?.getAttribute("data-chaos-row");
    return value && /^\d{1,8}$/.test(value) ? Number(value) : undefined;
  }
  const elements = collect(document);
  const visible = (e: Element) =>
    e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    !near(e, '[aria-hidden="true"],[inert]');
  const peers = elements.filter(visible);
  const bounds = new Map(peers.map((e) => [e, e.getBoundingClientRect()]));
  const observations: {
    id: string;
    name: string;
    rowIndex?: number;
    original: Box;
    measured: Box;
    visiblePercent: number;
    scrolled: boolean;
    centerIntercepted: boolean;
    sampledInterception: number;
    samples: number;
  }[] = [];
  const positions: Record<string, Box> = {};
  function nameOf(el: Element) {
    const row = rowOf(el),
      rowIndex = indexOfRow(row);
    return (
      label(el) +
      (rowIndex !== undefined
        ? " · row " + rowIndex
        : row
          ? " · list"
          : near(el, "nav")
            ? " · navigation"
            : near(el, "header")
              ? " · header"
              : near(el, "form")
                ? " · form"
                : "")
    );
  }
  // The keyboard check uses the same names, also for rows rendered later.
  (window as unknown as Record<symbol, typeof nameOf>)[
    Symbol.for("frontend-chaos.control-name")
  ] = nameOf;
  let scrollable = 0,
    evaluated = 0;
  const root =
    typeof capture === "object"
      ? document.querySelector(capture.scope)
      : document;
  if (!root) throw Error("Control scope not found");
  for (const el of elements) {
    if (!holds(root, el)) continue;
    const original = bounds.get(el);
    if (!original || !original.width || !original.height) {
      skip("hidden or inactive");
      continue;
    }
    if (el.matches(':disabled,[aria-disabled="true"]')) {
      skip("disabled");
      continue;
    }
    // The box around a line in a diagram is mostly empty, and buttons are placed
    // on the line on purpose. What covers the box says nothing about the line.
    if (el instanceof SVGGraphicsElement && !(el instanceof SVGSVGElement)) {
      const shapes = [
        ...(el instanceof SVGGeometryElement ? [el] : []),
        ...el.querySelectorAll<SVGElement>(
          "path,line,polyline,polygon,rect,circle,ellipse,text,image,use,foreignObject",
        ),
      ].filter((s) => !s.closest("defs,marker"));
      if (
        shapes.length &&
        shapes.every((s) => {
          const { fill, fillOpacity } = getComputedStyle(s);
          return (
            s.localName === "line" ||
            (/^(?:path|polyline)$/.test(s.localName) &&
              (fill === "none" ||
                fillOpacity === "0" ||
                fill === "rgba(0, 0, 0, 0)"))
          );
        })
      ) {
        skip("line in a diagram");
        continue;
      }
    }
    // Skip navigation links may have full-size boxes inside a visually hidden wrapper.
    // A normal clipped container or an unrelated actionable child is still measured.
    if (el.matches('a[href^="#"]') && el.getAttribute("href")!.length > 1) {
      let hiddenWrapper = false;
      for (let p = above(el); p && p !== document.body; p = above(p)) {
        if (!(p instanceof HTMLElement)) continue;
        const s = getComputedStyle(p);
        if (
          p.offsetWidth <= 1 &&
          p.offsetHeight <= 1 &&
          (s.clip !== "auto" || s.clipPath !== "none") &&
          (s.position === "absolute" || s.position === "fixed")
        ) {
          hiddenWrapper = true;
          break;
        }
      }
      if (hiddenWrapper) {
        skip("focus-only candidate");
        continue;
      }
    }
    const css = getComputedStyle(el);
    if (
      (original.width <= 1 &&
        original.height <= 1 &&
        (css.clip !== "auto" || css.clipPath !== "none")) ||
      (el.matches('a[href^="#"]') &&
        original.bottom <= 0 &&
        css.position === "absolute")
    ) {
      skip("focus-only candidate");
      continue;
    }
    const kind = el.matches("button,input,select,textarea,a")
      ? el.localName
      : "control";
    counts[kind] = (counts[kind] ?? 0) + 1;
    const row = rowOf(el),
      rowIndex = indexOfRow(row);
    const locator = path(el),
      role = el.getAttribute("role") ?? "",
      semantic =
        /^(button|checkbox|switch|radio|menuitem|tab|combobox|link|textbox|searchbox|option|slider)$/.test(
          role,
        )
          ? role
          : el instanceof HTMLInputElement
            ? el.type
            : kind,
      component = kind + "@" + semantic + "@" + componentPath(el),
      id =
        rowIndex === undefined
          ? kind + "@" + semantic + "@" + locator
          : component + "@row" + rowIndex,
      name = nameOf(el);
    ids.push(id);
    if (
      original.right > 0 &&
      original.bottom > 0 &&
      original.top < innerHeight &&
      original.left < innerWidth
    )
      positions[id] = box(original);
    const parents: Element[] = [];
    for (let p = above(el); p; p = above(p)) parents.push(p);
    const scrollers = parents
      .filter(
        (p) =>
          p === document.scrollingElement ||
          p.scrollWidth > p.clientWidth ||
          p.scrollHeight > p.clientHeight,
      )
      .map((p) => ({ p, x: p.scrollLeft, y: p.scrollTop }));
    function clip() {
      let l = 0,
        t = 0,
        r = innerWidth,
        b = innerHeight;
      for (const p of parents) {
        const style = getComputedStyle(p),
          a = p.getBoundingClientRect();
        if (
          !p.clientWidth ||
          !p.clientHeight ||
          p === document.scrollingElement ||
          (css.position === "fixed" && style.transform === "none")
        )
          continue;
        if (style.overflowX !== "visible") {
          l = Math.max(l, a.left + p.clientLeft);
          r = Math.min(r, a.left + p.clientLeft + p.clientWidth);
        }
        if (style.overflowY !== "visible") {
          t = Math.max(t, a.top + p.clientTop);
          b = Math.min(b, a.top + p.clientTop + p.clientHeight);
        }
      }
      return { l, t, r, b };
    }
    let view = clip();
    const inside = (a: DOMRect) =>
      a.left >= view.l - 1 &&
      a.top >= view.t - 1 &&
      a.right <= view.r + 1 &&
      a.bottom <= view.b + 1;
    const outside = !inside(original);
    try {
      if (outside) {
        el.scrollIntoView({
          behavior: "instant",
          block: "center",
          inline: "nearest",
        });
        // Programmatic scrolling can move overflow:hidden containers that users cannot scroll.
        for (const { p, x, y } of scrollers) {
          const s = getComputedStyle(p);
          if (
            /hidden|clip/.test(s.overflowX) ||
            (p === document.scrollingElement &&
              /hidden|clip/.test(getComputedStyle(document.body).overflowX))
          )
            p.scrollTo({ left: x, behavior: "instant" });
          if (
            /hidden|clip/.test(s.overflowY) ||
            (p === document.scrollingElement &&
              /hidden|clip/.test(getComputedStyle(document.body).overflowY))
          )
            p.scrollTo({ top: y, behavior: "instant" });
        }
        view = clip();
      }
      // Probe the actual horizontal limits without changing hidden overflow.
      // Return to the best user-reachable position before pointer sampling.
      let horizontal: Horizontal | undefined;
      if (
        original.left < 0 ||
        original.right > innerWidth ||
        original.left < view.l ||
        original.right > view.r
      ) {
        const movable = scrollers.filter(
          ({ p }) =>
            p.scrollWidth > p.clientWidth &&
            (/auto|scroll/.test(getComputedStyle(p).overflowX) ||
              (p === document.scrollingElement &&
                !/hidden|clip/.test(getComputedStyle(p).overflowX) &&
                !/hidden|clip/.test(
                  getComputedStyle(document.body).overflowX,
                ))),
        );
        const saved = movable.map(({ p }) => p.scrollLeft);
        const fraction = () => {
          const r = el.getBoundingClientRect(),
            v = clip();
          return (
            Math.max(0, Math.min(r.right, v.r) - Math.max(r.left, v.l)) /
            Math.max(r.width, 1)
          );
        };
        const centerHits = () => {
          const b = el.getBoundingClientRect();
          return holds(el, topAt(b.x + b.width / 2, b.y + b.height / 2));
        };
        const nearest = fraction(),
          nearHit = centerHits();
        for (const { p } of movable)
          p.scrollTo({
            left:
              getComputedStyle(p).direction === "rtl"
                ? -p.scrollWidth
                : p.scrollWidth,
            behavior: "instant",
          });
        const end = el.getBoundingClientRect(),
          x = end.x + end.width / 2,
          y = end.y + end.height / 2;
        const hit = topAt(x, y);
        const ratio = fraction();
        const offsets = movable.map(({ p }) => p.scrollLeft);
        const centerHit = !!hit && holds(el, hit);
        if (nearest > ratio || (nearest === ratio && (nearHit || !centerHit)))
          movable.forEach(({ p }, i) =>
            p.scrollTo({ left: saved[i], behavior: "instant" }),
          );
        const usable = fraction() >= 0.999 && centerHits();
        const containers = movable.map(({ p, x }, i) => {
          const used = p.scrollLeft;
          let required = false;
          if (usable && used !== x) {
            // Revert one ancestor at a time, holding the other offsets fixed.
            p.scrollTo({ left: x, behavior: "instant" });
            required = fraction() < 0.999 || !centerHits();
            p.scrollTo({ left: used, behavior: "instant" });
          }
          const documentScroll = p === document.scrollingElement;
          const name = documentScroll
            ? "page"
            : p.matches("main")
              ? "main"
              : p.matches("aside,nav")
                ? "sidebar"
                : p.querySelector(
                      "[data-index],[aria-rowindex],[data-chaos-row]",
                    )
                  ? "list"
                  : p.closest('[role="toolbar"]') ||
                      p.querySelector('[role="toolbar"]')
                    ? "toolbar"
                    : p.querySelector(
                          'input[type="search"],[role="searchbox"],[role="search"],input[placeholder*="search" i]',
                        )
                      ? "search toolbar"
                      : p.closest("header")
                        ? "header"
                        : p.closest("aside")
                          ? "sidebar"
                          : p.querySelectorAll("button,[aria-haspopup]")
                                .length >= 2 &&
                              p.querySelector("input,[role=combobox]")
                            ? "filter toolbar"
                            : p.matches("section")
                              ? "section"
                              : "inner container";
          return {
            name,
            selector: documentScroll ? "html" : path(p),
            start: x,
            maximum: offsets[i],
            used,
            required,
          };
        });
        horizontal = {
          before: box(original),
          maximum: box(end),
          visiblePercent: Math.round(ratio * 1000) / 10,
          centerHit,
          offsets,
          containers,
          outcome: usable
            ? "reachable"
            : fraction() < 0.999
              ? "clipped"
              : "center blocked",
        };
        horizontalChecks.push({ id, name, probe: horizontal });
        view = clip();
      }
      let rect = el.getBoundingClientRect(),
        scrolled = scrollers.some(
          ({ p, x, y }) => p.scrollLeft !== x || p.scrollTop !== y,
        );
      if (!el.isConnected || !rect.width || !rect.height) {
        skip("detached during scroll");
        continue;
      }
      evaluated++;
      const area = rect.width * rect.height;
      const visibleArea =
        Math.max(
          0,
          Math.min(rect.right, view.r) - Math.max(rect.left, view.l),
        ) *
        Math.max(0, Math.min(rect.bottom, view.b) - Math.max(rect.top, view.t));
      const blocked = new Map<Element, number>();
      let samples = 0,
        miss = 0;
      function hit(x: number, y: number, grid: boolean) {
        if (x < view.l || x >= view.r || y < view.t || y >= view.b)
          return false;
        const target = topAt(x, y);
        // Samples outside rounded corners cannot be pointer targets.
        if (
          target &&
          !holds(el, target) &&
          css.pointerEvents !== "none" &&
          !allAt(el, x, y).includes(el) &&
          !el.matches("input,select") &&
          ![...allAt(el, x, y)].some((v) => holds(el, v)) &&
          !/^(0px|0)$/.test(css.borderTopLeftRadius)
        ) {
          const radius = Math.min(
            rect.width / 2,
            rect.height / 2,
            css.borderTopLeftRadius.includes("%")
              ? (Math.min(rect.width, rect.height) *
                  parseFloat(css.borderTopLeftRadius)) /
                  100
              : parseFloat(css.borderTopLeftRadius),
          );
          const dx = Math.max(0, radius - Math.min(x - rect.x, rect.right - x)),
            dy = Math.max(0, radius - Math.min(y - rect.y, rect.bottom - y));
          if (dx * dx + dy * dy > radius * radius) return false;
        }
        if (grid) samples++;
        if (
          target &&
          (holds(el, target) ||
            (near(target, "label") as HTMLLabelElement | null)?.control ===
              el ||
            near(target, "label")?.contains(el))
        )
          return false;
        // Allow decorative descendants and matching labels; nested action peers are assessed separately.
        if (target && holds(target, el) && css.pointerEvents !== "none")
          return false;
        if (grid) miss++;
        if (target) {
          // A link wrapping the entire row is not the size of its child avatar.
          const action = near(target, selector);
          const inner = near(
            target,
            'button,[role="button"],[aria-haspopup],[data-chaos-control],[tabindex],[aria-label],[data-radix-collection-item]',
          );
          const receiver =
            action && !holds(action, el)
              ? action
              : inner && !holds(inner, el)
                ? inner
                : (near(target, "svg") ?? target);
          blocked.set(receiver, (blocked.get(receiver) ?? 0) + 1);
        }
        return true;
      }
      let center = false;
      const localPeers = !row
        ? []
        : layered
          ? peers.filter((p) => holds(row, p))
          : [...row.querySelectorAll(selector)].filter((p) => bounds.has(p));
      function overlap(a: DOMRect) {
        const x = Math.max(rect.x, a.x),
          y = Math.max(rect.y, a.y);
        return {
          x,
          y,
          w: Math.max(0, Math.min(a.right, rect.right) - x),
          h: Math.max(0, Math.min(a.bottom, rect.bottom) - y),
        };
      }
      function sample() {
        blocked.clear();
        samples = miss = 0;
        center = false;
        for (let i = 0; i < 7; i++)
          for (let j = 0; j < 7; j++) {
            const intercepted = hit(
              rect.x + (rect.width * (i + 0.5)) / 7,
              rect.y + (rect.height * (j + 0.5)) / 7,
              true,
            );
            if (i === 3 && j === 3) center = intercepted;
          }
        if (visibleArea)
          for (const peer of peers.length <= 600 ? peers : localPeers) {
            if (holds(el, peer) || holds(peer, el)) continue;
            const part = overlap(
              scrolled ? peer.getBoundingClientRect() : bounds.get(peer)!,
            );
            if (part.w > 1 && part.h > 1)
              hit(part.x + part.w / 2, part.y + part.h / 2, false);
          }
      }
      sample();
      // Sticky chrome can intercept a fully visible control at a window edge.
      // Center vertically through user-scrollable ancestors only. Preserve the
      // horizontal probe and never manufacture access through hidden overflow.
      if (
        (blocked.size || miss) &&
        inside(rect) &&
        css.pointerEvents !== "none"
      ) {
        const before = rect;
        const initialBlockers = new Set(blocked.keys());
        const initialScroll = scrolled;
        const initialCenter = center;
        const offsets = scrollers.map(({ p }) => p.scrollTop);
        for (const { p } of scrollers) {
          const root = p === document.scrollingElement;
          const overflow = getComputedStyle(p).overflowY;
          if (
            p.scrollHeight <= p.clientHeight ||
            (root
              ? /hidden|clip/.test(overflow) ||
                /hidden|clip/.test(getComputedStyle(document.body).overflowY)
              : !/auto|scroll/.test(overflow))
          )
            continue;
          const r = el.getBoundingClientRect();
          const top = root ? 0 : p.getBoundingClientRect().top + p.clientTop;
          p.scrollTo({
            top: p.scrollTop + r.top + r.height / 2 - top - p.clientHeight / 2,
            behavior: "instant",
          });
        }
        const after = el.getBoundingClientRect();
        view = clip();
        if (
          el.isConnected &&
          inside(after) &&
          Math.abs(after.y - before.y) > 0.5 &&
          after.width === before.width &&
          after.height === before.height &&
          Math.abs(after.x - before.x) < 0.5
        ) {
          rect = after;
          scrolled = true;
          sample();
          if (!blocked.size && !miss)
            skip("interception cleared after centering");
          else if (
            !initialScroll &&
            center === initialCenter &&
            blocked.size > 0 &&
            [...blocked.keys()].every((b) => initialBlockers.has(b))
          ) {
            // A persistent collision belongs on the original screenshot.
            // Restore and resample so overlays never use centered coordinates.
            scrollers.forEach(({ p }, i) =>
              p.scrollTo({ top: offsets[i], behavior: "instant" }),
            );
            rect = el.getBoundingClientRect();
            view = clip();
            scrolled = rect.x !== original.x || rect.y !== original.y;
            sample();
          }
        } else {
          scrollers.forEach(({ p }, i) =>
            p.scrollTo({ top: offsets[i], behavior: "instant" }),
          );
          view = clip();
        }
      }
      const sibling = (e: Element) =>
        !holds(e, el) &&
        !holds(el, e) &&
        (row
          ? row === near(e, rowSelector)
          : !!near(el, 'a[href],[role="link"]')?.contains(e)) &&
        e.matches(selector + ", [tabindex], [data-radix-collection-item]");
      const receiver = [...blocked].sort(
        (a, b) => Number(sibling(b[0])) - Number(sibling(a[0])) || b[1] - a[1],
      )[0]?.[0];
      const peer = !!receiver && sibling(receiver);
      const obstruction = receiver?.getBoundingClientRect(),
        inter = obstruction && overlap(obstruction);
      const pct = (a: number) => Math.round(1000 * a) / 10;
      if (capture)
        observations.push({
          id,
          name,
          rowIndex,
          original: box(original),
          measured: box(rect),
          scrolled,
          visiblePercent: pct(visibleArea / area),
          centerIntercepted: center,
          samples,
          sampledInterception: samples ? pct(miss / samples) : 0,
        });
      const bad = !inside(rect);
      if (!bad && !receiver && !miss && css.pointerEvents !== "none") {
        if (outside) scrollable++;
        continue;
      }
      const issue = bad
        ? visibleArea
          ? "partially-visible"
          : "unreachable"
        : css.pointerEvents === "none"
          ? "pointer-disabled"
          : center
            ? "click-intercepted"
            : "partially-covered";
      let ancestor = parents[0],
        cause = bad
          ? "Clipped by viewport or ancestor"
          : "Overlapping hit targets",
        fix = bad
          ? "Inspect container dimensions and wrapping."
          : "Reserve space for both actions and check stacking order.";
      for (const p of parents) {
        const s = getComputedStyle(p);
        if (p.scrollWidth > p.clientWidth + 1 && p.clientWidth) {
          ancestor = p;
          if (s.display.includes("flex") && s.flexWrap === "nowrap") {
            cause = "Non-wrapping flex container";
            fix = "Allow wrapping and set min-width:0 on flexible children.";
          } else if (s.display.includes("grid")) {
            cause = "Grid minimum track sizing";
            fix = "Check minmax(0,1fr) and child minimum widths.";
          } else if (s.whiteSpace === "nowrap") {
            cause = "Unbreakable content";
            fix = "Check white-space and overflow-wrap.";
          } else if (/hidden|clip/.test(s.overflowX)) {
            cause = "Ancestor clips horizontal overflow";
            fix = "Check fixed widths, padding and available space.";
          } else continue;
          break;
        }
        if (
          p.scrollHeight > p.clientHeight + 1 &&
          /hidden|clip/.test(s.overflowY)
        ) {
          ancestor = p;
          cause = "Fixed height clips content";
          fix = "Allow vertical scrolling or use a minimum height.";
          break;
        }
      }
      if (
        receiver &&
        /absolute|fixed|sticky/.test(getComputedStyle(receiver).position)
      ) {
        cause = "Positioned element intercepts input";
        fix =
          "Reserve space for the overlay or adjust sticky offsets and stacking.";
      }
      if (css.pointerEvents === "none") {
        cause = "Pointer events disabled";
        fix = "Verify disabled semantics or a visible proxy.";
      }
      let sidebar: Problem["sidebar"];
      if (bad && (rect.left < view.l || rect.right > view.r)) {
        for (const parent of parents) {
          const host = parent.parentElement;
          if (!host || parent.clientWidth < 1) continue;
          const content = parent.getBoundingClientRect();
          const side = [...host.children].find((s) => {
            if (
              s === parent ||
              !visible(s) ||
              !(
                getComputedStyle(host).display.includes("grid") ||
                getComputedStyle(s).flexShrink === "0" ||
                s.matches(
                  'aside,nav,[role="complementary"],[data-sidebar],[data-chaos-sidebar],[class*="sidebar" i],[class*="shrink-0"],[class*="flex-none"],[class*="drawer" i]',
                )
              )
            )
              return false;
            const b = s.getBoundingClientRect();
            return (
              b.width >= innerWidth * 0.25 &&
              b.height >= Math.min(120, innerHeight / 3) &&
              (b.right <= content.left + 1 || content.right <= b.left + 1) &&
              Math.min(b.bottom, content.bottom) >
                Math.max(b.top, content.top) &&
              content.width < innerWidth * 0.65
            );
          });
          if (!side) continue;
          const w = side.getBoundingClientRect().width;
          sidebar = {
            width: w,
            remaining: content.width,
            share: pct(w / innerWidth),
          };
          ancestor = parent;
          cause = "Sidebar constrains content";
          fix =
            "Check the available content width and collapse the sidebar into a drawer.";
          break;
        }
      }
      if (peer && !bad) {
        cause = "Overlapping row controls";
        fix =
          "Reserve separate space for each action and allow the content column to shrink.";
      }
      const coversText =
        (peer &&
          !bad &&
          el.matches('a[href],[role="link"]') &&
          covers(obstruction!, el)) ||
        undefined;
      if (coversText)
        fix =
          "Leave room for the button next to the text, for example with padding at the end of the link.";
      // A small decorative icon at the edge of a field is advisory. Never
      // discount another actionable control or an intercepted center.
      const decorative =
        el.matches("input") &&
        !bad &&
        !center &&
        receiver &&
        blocked.size === 1 &&
        css.pointerEvents !== "none" &&
        getComputedStyle(receiver).cursor !== "pointer" &&
        !receiver.querySelector(
          "[onclick],[tabindex],a,button,[role=button]",
        ) &&
        !near(receiver, selector) &&
        !near(
          receiver,
          '[onclick],[role="link"],[tabindex],[contenteditable=true]',
        ) &&
        (receiver.matches('svg,svg *,[aria-hidden="true"]') ||
          (receiver.parentElement === el.parentElement &&
            !receiver.textContent?.trim() &&
            !receiver.querySelector(selector) &&
            !!receiver.querySelector(
              'svg[aria-hidden=true],svg[class*="search" i]',
            ))) &&
        inter &&
        inter.w * inter.h <= area * 0.1 &&
        miss <= samples * 0.15;
      if (decorative) {
        skip("decorative input edge candidate");
        continue;
      }
      // A link can fill a whole row, with a small button on top of its empty
      // part. Both work, as long as the button hides none of the link's content.
      const onTop =
        el.matches('a[href],[role="link"]') &&
        !bad &&
        !center &&
        css.pointerEvents !== "none" &&
        blocked.size > 0 &&
        [...blocked.keys()].every((e) => {
          if (
            !e.matches(selector) ||
            /fixed|sticky/.test(getComputedStyle(e).position)
          )
            return false;
          const r = e.getBoundingClientRect();
          const middle = topAt(r.x + r.width / 2, r.y + r.height / 2);
          return (
            !!middle &&
            holds(e, middle) &&
            r.left >= rect.left - 1 &&
            r.right <= rect.right + 1 &&
            r.top >= rect.top - 1 &&
            r.bottom <= rect.bottom + 1 &&
            r.width * r.height <= area * 0.15 &&
            !covers(r, el)
          );
        });
      if (onTop) {
        skip("button on an empty part of a row link");
        continue;
      }
      // A wide row wrapper can extend a few pixels beyond its clip.
      // Its nested buttons still receive their own independent probes.
      const minorEdge =
        issue === "partially-visible" &&
        row &&
        el.matches('a[href],[role="link"]') &&
        !sidebar &&
        !receiver &&
        !center &&
        !miss &&
        samples >= 40 &&
        css.pointerEvents !== "none" &&
        visibleArea / area >= 0.98 &&
        rect.width -
          (Math.min(rect.right, view.r) - Math.max(rect.left, view.l)) <=
          12 &&
        rect.height -
          (Math.min(rect.bottom, view.b) - Math.max(rect.top, view.t)) <=
          2;
      const confidence =
        !minorEdge && (bad || center || peer) ? "high" : "medium";
      const problem: Problem = {
        advisory: minorEdge
          ? "Minor row edge clipping with clear hit samples"
          : undefined,
        component,
        rowIndex,
        peer,
        coversText,
        sidebar,
        horizontal,
        measured: box(rect),
        receiverPath: receiver && componentPath(receiver),
        measuredBlocker: obstruction && box(obstruction),
        measuredIntersection: inter,
        id,
        name,
        selector: locator,
        kind: issue,
        receiver: receiver && label(receiver),
        rect: scrolled ? undefined : box(rect),
        blocker: !scrolled && obstruction ? box(obstruction) : undefined,
        intersection: scrolled ? undefined : inter,
        geometricCoverage: inter ? pct((inter.w * inter.h) / area) : 0,
        sampledInterception: samples ? pct(miss / samples) : 0,
        centerIntercepted: center,
        samples,
        visiblePercent: pct(visibleArea / area),
        confidence,
        cause,
        fix,
        ancestor: path(ancestor ?? el),
        constraint:
          ancestor && !scrolled
            ? box(ancestor.getBoundingClientRect())
            : undefined,
        stack: center
          ? allAt(el, rect.x + rect.width / 2, rect.y + rect.height / 2)
              .slice(0, 5)
              .map(label)
          : undefined,
        scrolled,
      };
      problems.push(problem);
      targets.push(el);
      errors.push(
        name +
          (bad ? " outside reachable bounds" : " covered") +
          " (" +
          issue +
          ")" +
          (receiver ? " by " + label(receiver) : ""),
      );
    } finally {
      for (const { p, x, y } of scrollers)
        if (p.scrollLeft !== x || p.scrollTop !== y)
          p.scrollTo({ left: x, top: y, behavior: "instant" });
    }
  }
  // A wrapper and the only control inside it are one thing to a person.
  for (let i = problems.length - 1; i >= 0; i--) {
    const outer = targets[i];
    if (outer.matches("a[href]") && near(outer, rowSelector)) continue;
    const inner = layered
      ? peers.filter((p) => p !== outer && holds(outer, p))
      : [...outer.querySelectorAll(selector)].filter(visible);
    if (inner.length !== 1) continue;
    const j = targets.indexOf(inner[0]);
    if (j < 0) continue;
    const size = (e: Element) => {
      const b = e.getBoundingClientRect();
      return b.width * b.height;
    };
    const text = (e: Element) => e.textContent?.replace(/\s+/g, " ").trim();
    if (
      size(inner[0]) < size(outer) * 0.5 &&
      (!text(outer) || text(outer) !== text(inner[0]))
    )
      continue;
    // Report the inner control, unless only the wrapper has strong evidence.
    const weight = (p: Problem) =>
      (p.confidence === "high" ? 2 : 0) +
      (/visible|unreachable/.test(p.kind) ? 1 : 0);
    const [keep, drop] =
      weight(problems[i]) > weight(problems[j]) ? [i, j] : [j, i];
    // Either of the two may have the better name.
    const vague =
      /^(Action|Popup|Menu|Field|Search field action|.* component) \(/;
    const better = problems[drop].name;
    if (vague.test(problems[keep].name) && !vague.test(better)) {
      errors[keep] = errors[keep].replace(problems[keep].name, () => better);
      problems[keep].name = better;
    }
    for (const found of [problems, errors, targets]) found.splice(drop, 1);
    if (drop < i) i--;
    skip("wrapper of a reported control");
  }
  return {
    counts,
    errors,
    ids,
    problems,
    scrollable,
    suppressed,
    evaluated,
    observations,
    positions,
    horizontalChecks,
  };
}
