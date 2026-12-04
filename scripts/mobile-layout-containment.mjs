/** Runs in the page. Check positioning even when all the scroller's content fits. */
export function measureContainment(scopeSelector) {
  const describe = (element) => ({
    tag: element.localName,
    classPrefix: (element.getAttribute("class") ?? "").slice(0, 60) || null,
  });
  const escapes = [];
  const scope = scopeSelector ? document.querySelector(scopeSelector) : document;
  for (const scroller of scope?.querySelectorAll("*") ?? []) {
    const { overflowX } = getComputedStyle(scroller);
    if (overflowX !== "auto" && overflowX !== "scroll") continue;

    for (const child of scroller.querySelectorAll("*")) {
      if (getComputedStyle(child).position !== "absolute" || !child.getClientRects().length) continue;
      if (scroller.contains(child.offsetParent ?? null)) continue;

      escapes.push({
        ...describe(child),
        id: child.id || null,
        text: (child.textContent ?? "").replace(/\s+/gu, " ").trim().slice(0, 40) || null,
        scroller: describe(scroller),
      });
    }
  }
  return escapes;
}
