// Content GitHub does not show to the approver but a worker would read.
export const HIDDEN_CHARACTERS = {
  invisible_chars: /[\u200B-\u200F\u2060-\u2064\uFEFF]/gu,
  bidi_chars: /[\u202A-\u202E\u2066-\u2069]/gu,
  tag_chars: /[\u{E0000}-\u{E007F}]/gu,
};
const HIDDEN_MARKUP = {
  html_comments: /<!--[\s\S]*?(?:-->|$)/g,
  html_tags: /<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<![A-Za-z][^>]*>|<\/?[A-Za-z][^>]*>/g,
};

const JIRA_MARKUP = [
  [/\[([^\]|\r\n]+)\|[^\]\r\n]+\]/g, "$1"],
  [/![^!\r\n]*!/g, ""],
  [/\{\{([^}]*)\}\}/g, "$1"],
  [/\{(?:noformat|code|panel|expand|html|quote|color|anchor|div|span)(?::[^}\r\n]*)?\}/gi, ""],
  [/^h[1-6]\.\s*/gim, ""],
];
const TIDYING = [
  // Whatever still looks like markup was pieced together by the removals
  // above, or never closed. The space makes it render as visible text.
  [/<(?=[A-Za-z/!?])/g, "< "],
  [/\r\n?/g, "\n"],
  [/[ \t]+\n/g, "\n"],
  [/\n{3,}/g, "\n\n"],
];

function replaceAll(text, replacements) {
  return replacements.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
}

function remove(text, patterns) {
  return replaceAll(text, Object.values(patterns).map((pattern) => [pattern, ""]));
}

function count(text, patterns) {
  return Object.fromEntries(Object.entries(patterns).map(([name, pattern]) => [name, text.match(pattern)?.length ?? 0]));
}

function sanitize(input) {
  // Characters first: removing or normalizing them can reveal new markup.
  const visible = remove(input, HIDDEN_CHARACTERS).normalize("NFKC");
  const withoutComments = visible.replace(HIDDEN_MARKUP.html_comments, "");
  return {
    text: replaceAll(remove(visible, HIDDEN_MARKUP), [...JIRA_MARKUP, ...TIDYING]).trim(),
    report: {
      html_comments: count(visible, HIDDEN_MARKUP).html_comments,
      html_tags: count(withoutComments, HIDDEN_MARKUP).html_tags,
      ...count(input, HIDDEN_CHARACTERS),
    },
  };
}

export function sanitizeText(input) {
  return sanitize(input).text;
}

export function sanitizeCandidate(candidate) {
  const title = sanitize(candidate.title);
  const body = sanitize(candidate.body);
  const total = ([name, removed]) => [name, removed + body.report[name]];
  return {
    ...candidate,
    title: title.text,
    body: body.text,
    sanitize_report: Object.fromEntries(Object.entries(title.report).map(total)),
  };
}
