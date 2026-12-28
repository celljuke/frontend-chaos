// What a visible line of text says after a request failed.
export type Notice = {
  // Weak text, such as "Try again", needs a second look next to an empty state.
  error?: "strong" | "weak";
  empty: boolean;
};
const problem =
  "(?:errors?|fail(?:ed|ing|ures?)|problems?|wrong|unavailable|offline|unable)";
// Words between "no" and the problem. Punctuation, and words that start a new
// statement, end the match: "No data, the request failed" is a real error.
const between =
  "(?:(?!(?:because|due|since|as|after|when|while|but|the|an?|to|what|that|which|idea|longer|load|fetch|get|retrieve|reach|connect)\\b)[\\p{L}\\d'’-]+\\s+){0,3}";
// "No failed logins", "0 errors", "none of the jobs failed", "nothing failed".
const nothingFailed = new RegExp(
  "(?<![\\p{L}\\d.,:])(?:no|zero|0|nothing|none(?:\\s+of\\s+(?:the|your))?)\\s+" +
    between +
    problem +
    "\\b",
  "giu",
);
// "You don't have any failed logins".
const notAny = new RegExp(
  "\\b(?:do|does|did|have|has|are|were|is)(?:\\s+not|n['’]t)\\s+" +
    between +
    "any\\s+" +
    between +
    problem +
    "\\b",
  "giu",
);
// "Failed logins: 0" is a count, but "Network error: 0" can be a status.
const zeroCount = new RegExp(
  "\\b" + problem + "(?:\\s+\\p{L}+){0,2}\\s*[:(–-]?\\s*0\\)?$",
  "iu",
);
// Searches that ran and found nothing are often worded as a failure.
const notFound =
  /\b(?:(?:could|can|did)(?:\s+not|n['’]t)|cannot|unable\s+to)\s+(?:find|match)\b/i;
const strong =
  /\b(errors?|failed|failure|unable|wrong|problem|unavailable|offline)\b|\b(could|can|did|was)( not|n['’]t)\b|\bcannot\b|\bno\b.*\bcould be (?!found|matched)|\bno ((internet|network) )?connection\b|\bno (internet|network) access\b|^no internet\W*$/i;
const weak = /\b(try again|retry|reload|oops|sorry)\b/i;
const emptyState =
  /^(no|none|nothing|empty)\b|\b(no|nothing|not|empty)\b.*\b(found|yet|available|results?|data|items?|match\w*)\b|^all (clear|caught up)\b/i;
// "There is no observable to display" or "There are no comments". One missing
// thing, as in "There is no answer from the server", can be a failure.
const thereIsNone =
  /^there(?:['’]s| (?:is|are|was|were))(?: currently)? (?:no|nothing)\b.*\bto (?:display|show|see|list|view|review)\b|^there (?:are|were)(?: currently)? no (?!.*\b(?:servers?|connections?|networks?|internet|responses?|answers?|access|permissions?|rights|longer)\b)/i;

export function readNotice(line: string): Notice {
  const rest = line.replace(nothingFailed, " ").replace(notAny, " ");
  const negated = rest !== line;
  const searched = notFound.test(rest);
  const claim = searched ? rest.replace(notFound, " ") : rest;
  const count = zeroCount.test(claim);
  const empty =
    negated ||
    searched ||
    count ||
    emptyState.test(line) ||
    thereIsNone.test(line);
  if (count) return { error: "weak", empty };
  if (strong.test(claim)) return { error: "strong", empty };
  if (searched || weak.test(claim)) return { error: "weak", empty };
  return { empty };
}
export const isEmptyState = (line: string) => {
  const { error, empty } = readNotice(line);
  return empty && !error;
};
// An empty state can hide a failure, so it is never an error message itself.
// Next to one, weak text such as a "Try again" button does not settle it.
export function errorLines(fresh: string[], page: string[]) {
  const read = fresh.map((line) => ({ line, ...readNotice(line) }));
  const found = read.filter((n) => n.error === "strong");
  if (found.length) return found.map((n) => n.line);
  if (page.some((line) => readNotice(line).empty)) return [];
  return read.filter((n) => n.error).map((n) => n.line);
}
