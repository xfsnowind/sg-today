/** Strip all HTML tags and collapse whitespace */
export function stripHtmlTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The named entities seen in event texts. Letters with an accent are in `ACCENTS`. */
const NAMED_ENTITIES = new Map(
  Object.entries({
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    ensp: " ",
    emsp: " ",
    thinsp: " ",
    zwj: "\u200d",
    lsquo: "‘",
    rsquo: "’",
    ldquo: "“",
    rdquo: "”",
    ndash: "–",
    mdash: "—",
    hellip: "…",
    bull: "•",
    middot: "·",
    trade: "™",
    reg: "®",
    copy: "©",
    deg: "°",
    times: "×",
  }),
);

/** The combining accent that `&eacute;` and its like name after the letter. */
const ACCENTS = new Map(
  Object.entries({
    grave: "\u0300",
    acute: "\u0301",
    circ: "\u0302",
    tilde: "\u0303",
    uml: "\u0308",
    ring: "\u030a",
    cedil: "\u0327",
    caron: "\u030c",
  }),
);

function namedCharacter(name: string): string | undefined {
  const accent = ACCENTS.get(name.slice(1));
  return accent ? (name[0] + accent).normalize("NFC") : NAMED_ENTITIES.get(name);
}

/** The character of a code point, or none for a control character or half a surrogate pair. */
function numberedCharacter(code: number): string | undefined {
  if (code === 0xa0) return " ";
  const isControl = code < 0x20 || (code >= 0x7f && code < 0xa0);
  const isSurrogate = code >= 0xd800 && code < 0xe000;
  return isControl || isSurrogate || code > 0x10ffff ? undefined : String.fromCodePoint(code);
}

/**
 * Decode the HTML entities of a text, each once: `&amp;lt;` is the text `&lt;`, not a
 * `<`. A no-break space becomes a plain one. An entity we do not know stays as it is,
 * and so does one without a semicolon, which in a url is a parameter (`&copy=2`).
 */
export function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi,
    (entity, decimal?: string, hex?: string, name?: string) =>
      (name
        ? namedCharacter(name)
        : numberedCharacter(decimal ? Number(decimal) : Number(`0x${hex}`))) ?? entity,
  );
}

/** The text of a piece of HTML: no tags, entities decoded, whitespace collapsed. */
export function htmlToText(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/** Resolve a relative URL against a base URL */
export function resolveUrl(href: string, baseUrl: string): string {
  if (!href) return "";
  return href.startsWith("http") ? href : `${baseUrl}${href.startsWith("/") ? "" : "/"}${href}`;
}

/** Generate a URL slug from a URL path, falling back to title-based slug */
export function slugFromUrl(url: string | null, fallbackTitle: string, maxLen = 120): string {
  if (url) {
    try {
      const fullUrl = url.startsWith("http") ? url : `https://example.com${url}`;
      const slug = new URL(fullUrl).pathname.split("/").filter(Boolean).pop();
      if (slug) return slug.slice(0, maxLen);
    } catch {
      /* fallback */
    }
  }
  return fallbackTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLen);
}
