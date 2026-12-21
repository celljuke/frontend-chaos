// Hints only. Never treat a pattern match as a confirmed defect.
const patterns: Array<[RegExp, string[]]> = [
  [/debounce|search|autocomplete|useQuery\(/i, ["race", "empty", "cancel"]],
  [
    /useMutation|optimistic|onMutate|onSubmit|checkout/i,
    ["duplicate-write", "rollback", "http-500"],
  ],
  [/infinite|cursor|pagination/i, ["duplicate-page", "empty", "offline"]],
  [/websocket|onmessage/i, ["socket-disconnect", "duplicate-event"]],
  [
    /ReadableStream|getReader\(|useChat\(/i,
    ["interrupted-stream", "malformed-chunk"],
  ],
  [/type=["']file|FormData|upload/i, ["oversized-upload", "retry"]],
  [/dialog|modal|aria-modal/i, ["escape-key", "focus", "mobile-layout"]],
  [/fetch\(|axios|Suspense/i, ["pending", "timeout", "offline"]],
  [/table|grid|flex|ellipsis/i, ["long-names", "rtl", "zoom"]],
];
export function suggest(source: string) {
  return [
    ...new Set(
      patterns.flatMap(([re, names]) => (re.test(source) ? names : [])),
    ),
  ];
}
