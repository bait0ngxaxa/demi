// Shared by geometry tests and the isolated page world.
/** @returns {{left:number,top:number}|null} */
export function place(rect, width, height, w, h) {
  const gap = 16;
  if (w > width - 2 * gap || h > height - 2 * gap) return null;
  const mobile = width < 600;
  const left = Math.max(gap, Math.min(width - w - gap, (rect.left + rect.right - w) / 2));
  if (rect.top >= h + 2 * gap) return { left, top: mobile ? gap : rect.top - h - gap };
  if (height - rect.bottom >= h + 2 * gap) return { left, top: mobile ? height - h - gap : rect.bottom + gap };
  const top = (height - h) / 2;
  if (rect.right + w + 2 * gap <= width) return { left: rect.right + gap, top };
  if (rect.left >= w + 2 * gap) return { left: rect.left - w - gap, top };
  return null;
}

/** @returns {Promise<void>} */
export async function present(target, data) {
  await target.evaluate((el, d) => {
    window.tutorial?.dispose();
    const host = document.createElement("div");
    host.ariaHidden = "true";
    host.inert = true;
    host.popover = "manual";
    host.style.cssText =
      "all:initial;position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:2147483647";
    const root = host.attachShadow({ mode: "closed" });
    document.body.append(host);
    host.showPopover();
    const make = (css, text = "", parent = root) => {
      const node = document.createElement("div");
      node.style.cssText = css;
      node.textContent = text;
      parent.append(node);
      return node;
    };
    const ring = make("position:absolute;border-radius:10px;box-shadow:0 0 0 3px #14b8a6,0 0 0 9999px #062a4059");
    ring.hidden = !d.spotlight;
    const card = make(
      "position:absolute;box-sizing:border-box;width:min(420px,100% - 32px);padding:16px 20px;background:white;color:#15374a;border-radius:16px;box-shadow:0 6px 24px #03233638;overflow-wrap:anywhere;font:18px/1.55 sans-serif",
    );
    card.style.fontFamily = getComputedStyle(document.body).fontFamily;
    if (d.mobile) card.style.fontSize = "16px";
    make("color:#006f64;font-size:.85em;font-weight:600", "DEMI  ·  " + d.index + " / " + d.total, card);
    make("font-size:1.24em;font-weight:bold;margin:3px 0", d.heading, card);
    make("", d.description, card);
    const pointer = make("position:absolute;filter:drop-shadow(1px 2px 2px #0006)");
    make(
      d.mobile
        ? "margin:-13px;width:24px;height:24px;background:#0f766ebb;border:2px solid white;border-radius:50%"
        : "width:25px;height:32px;background:#08344a;clip-path:polygon(0 0,100% 64%,60% 65%,80% 94%,60% 100%,40% 70%,8% 96%)",
      "",
      pointer,
    );
    pointer.hidden = d.mobile || !d.cursor;
    let status = "presented";
    let frame, removal;
    const cleanup = () => {
      cancelAnimationFrame(frame);
      clearTimeout(removal);
      window.removeEventListener("pointerdown", press, true);
      for (const animation of host.getAnimations({ subtree: true })) animation.cancel();
      host.remove();
    };
    const stop = (reason) => {
      status = reason;
      cleanup();
      return reason;
    };
    const visible = (node) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const check = () => {
      if (status !== "active" && status !== "presented") return status;
      if (!el.isConnected) return stop("disconnected");
      if (!host.isConnected || !host.matches(":popover-open") || !visible(card)) return stop("removed");
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2,
        y = r.top + r.height / 2;
      if (
        !visible(el) ||
        !r.width ||
        !r.height ||
        r.top < -1 ||
        r.bottom > innerHeight + 1 ||
        r.left < -1 ||
        r.right > innerWidth + 1 ||
        !el.contains(document.elementFromPoint(x, y))
      )
        return stop("hidden");
      const p = window.tutorialPlace(r, innerWidth, innerHeight, card.offsetWidth, card.offsetHeight);
      if (!p || document.documentElement.scrollWidth > innerWidth) return stop("placement");
      for (const [node, left, top] of [
        [card, p.left, p.top],
        [ring, r.left - 3, r.top - 3],
        [pointer, x, y],
      ]) {
        node.style.left = left + "px";
        node.style.top = top + "px";
      }
      ring.style.width = r.width + 6 + "px";
      ring.style.height = r.height + 6 + "px";
      const b = card.getBoundingClientRect();
      if (
        !b.width ||
        !b.height ||
        b.left < 0 ||
        b.top < 0 ||
        b.right > innerWidth ||
        b.bottom > innerHeight ||
        (b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top)
      )
        return stop("placement");
      return "active";
    };
    const tick = () => {
      try {
        if (check() === "active") {
          status = "active";
          frame = requestAnimationFrame(tick);
        }
      } catch {
        stop("placement");
      }
    };
    function press(event) {
      if (!event.isTrusted || !event.composedPath().includes(el) || check() !== "active") return;
      status = "dismissed";
      cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", press, true);
      card.hidden = ring.hidden = true;
      const { clientX: x, clientY: y } = event;
      pointer.hidden = !d.cursor;
      pointer.style.left = x + "px";
      pointer.style.top = y + "px";
      window.tutorialPoint = [x, y];
      make(
        "position:absolute;top:-18px;left:-18px;width:30px;height:30px;border:3px solid #008578;border-radius:50%",
        "",
        pointer,
      ).animate([{ transform: "scale(.3)" }, { transform: "scale(1.7)", opacity: 0 }], {
        duration: 380,
        fill: "forwards",
      });
      const route = location.href;
      const clearOnRouteChange = () => {
        if (route !== location.href) cleanup();
        else frame = requestAnimationFrame(clearOnRouteChange);
      };
      frame = requestAnimationFrame(clearOnRouteChange);
      removal = setTimeout(cleanup, 400);
      void window.tutorialPressed(d.index);
    }
    window.tutorial = {
      check,
      dismiss: () => (check() === "active" ? stop("dismissed") : status),
      dispose() {
        stop("disposed");
        delete window.tutorial;
      },
      arm() {
        if (check() === "active") window.addEventListener("pointerdown", press, true);
      },
    };
    tick();
    if (!d.mobile && d.cursor) {
      const from = window.tutorialPoint ?? [innerWidth / 2, innerHeight / 2];
      pointer.animate([{ left: from[0] + "px", top: from[1] + "px" }, {}], {
        duration: 600,
        easing: "ease-in-out",
      });
    }
  }, data);
}

/** @returns {Promise<void>} */
export async function validateOverlay(page, trace, dismiss = false) {
  const state = await page.evaluate(
    (end) => (end ? window.tutorial?.dismiss() : window.tutorial?.check()),
    dismiss,
  );
  if (state !== (dismiss ? "dismissed" : "active")) {
    trace.issue = state;
    throw Error("Instruction interrupted");
  }
}
