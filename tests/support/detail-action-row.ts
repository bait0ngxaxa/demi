/**
 * Markup helpers for directory rows laid out as a two-track grid: a `min-w-0` content block and a detail action
 * column that holds only the "ดูรายละเอียด" link (users directory and workforce roster). They read static markup from
 * `renderToStaticMarkup`, so tests assert row structure without a layout engine.
 */

export const DETAIL_ACTION_ROW_GRID =
  "grid gap-3 @2xl/workspace:grid-cols-[minmax(0,1fr)_auto] @2xl/workspace:items-start @2xl/workspace:gap-x-6";

const TAG = /<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/gu;

export type MarkupElement = { tag: string; className: string; markup: string };

/** The `<li>` rows of the list whose `<li>` carries `rowClassName`. */
export function listRows(html: string, rowClassName: string): string[] {
  const open = `<li class="${rowClassName}">`;
  const rows: string[] = [];
  let start = html.indexOf(open);
  while (start !== -1) {
    const end = html.indexOf("</li>", start);
    if (end === -1) break;
    rows.push(html.slice(start, end + "</li>".length));
    start = html.indexOf(open, end);
  }
  return rows;
}

/** The direct child elements of the first element in `markup` (static markup has no void elements here). */
export function directChildren(markup: string): MarkupElement[] {
  const children: MarkupElement[] = [];
  let depth = 0;
  let childStart = -1;
  let childTag = "";
  let childClass = "";
  for (const match of markup.matchAll(TAG)) {
    const [whole, closing, tag = "", attributes = ""] = match;
    const index = match.index;
    if (closing) {
      depth -= 1;
      if (depth === 1 && childStart !== -1) {
        children.push({ tag: childTag, className: childClass, markup: markup.slice(childStart, index + whole.length) });
        childStart = -1;
      }
      continue;
    }
    if (depth === 1) {
      childStart = index;
      childTag = tag;
      childClass = /\bclass="([^"]*)"/u.exec(attributes)?.[1] ?? "";
    }
    depth += 1;
  }
  return children;
}

/**
 * The row skeleton: tag names and class attributes only, with text, badge spans and the optional `text-xs` lines
 * removed, so rows with different badge counts and optional lines can be compared.
 */
export function rowSkeleton(row: string): string {
  return row
    .replace(/<span\b[^>]*>[^<]*<\/span>/gu, "")
    .replace(/<p class="mt-1[^"]*\btext-xs\b[^"]*">[\s\S]*?<\/p>/gu, "")
    .replace(TAG, (_whole, closing: string, tag: string, attributes: string) => {
      if (closing) return `</${tag}>`;
      const className = /\bclass="([^"]*)"/u.exec(attributes)?.[1];
      return className === undefined ? `<${tag}>` : `<${tag} class="${className}">`;
    })
    .replace(/>[^<]+</gu, "><");
}
