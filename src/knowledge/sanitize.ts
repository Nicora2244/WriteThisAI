// The manual items arrive as HTML inside the imported file. It is the user's own file, but
// it is still untrusted input: only a small set of text-formatting tags and attributes survives.

const ALLOWED_TAGS = new Set([
  'p', 'ul', 'ol', 'li', 'b', 'i', 'strong', 'em', 'u', 'br', 'span', 'div', 'code', 'mark', 'small',
  'h3', 'h4', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
]);
const ALLOWED_CLASSES = new Set(['en', 'es', 'blank', 'note', 'stop', 'warn', 'say', 'star', 'examq', 'pair', 'tag', 'scroll', 'tbl']);

/** Returns a DocumentFragment with the allowed parts of `html`. Scripts, handlers, links and images are dropped. */
export function sanitizeHtml(html: string, parser: DOMParser = new DOMParser()): DocumentFragment {
  const doc = parser.parseFromString(`<body>${html}</body>`, 'text/html');
  const out = document.createDocumentFragment();
  const walk = (from: Node, into: Node) => {
    from.childNodes.forEach((n) => {
      if (n.nodeType === 3) {
        into.appendChild(document.createTextNode(n.textContent ?? ''));
      } else if (n.nodeType === 1) {
        const el = n as Element;
        const tag = el.tagName.toLowerCase();
        if (!ALLOWED_TAGS.has(tag)) {
          // Unknown or dangerous element: keep its text only for harmless wrappers, drop the rest.
          if (!['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'input', 'button', 'link', 'meta'].includes(tag)) walk(el, into);
          return;
        }
        const copy = document.createElement(tag);
        const cls = (el.getAttribute('class') ?? '').split(/\s+/).filter((c) => ALLOWED_CLASSES.has(c));
        if (cls.length) copy.className = cls.join(' ');
        walk(el, copy);
        into.appendChild(copy);
      }
    });
  };
  walk(doc.body, out);
  return out;
}

/** Plain text of an HTML string, for searching. */
export function htmlToText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}
