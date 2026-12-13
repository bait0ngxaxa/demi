// Focused Person-Name check (README.md): real Tailwind CSS from app/globals.css, the Noto Sans Thai faces of a local
// `next build`, and the HomeHero markup in before.html / after.html. Writes <variant>-page.html and PNGs into <out>.
// Usage: node check.mjs <repo> <out> <playwright index.mjs>; DEMI_CHROMIUM_EXECUTABLE optionally names a local Chrome.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const [repo, out, pwModule] = process.argv.slice(2);
const req = createRequire(`${repo}/package.json`);
const postcss = req("postcss");
const tailwind = req("@tailwindcss/postcss");
const source = readFileSync(`${repo}/app/globals.css`, "utf8") + `\n@source "${out.replaceAll("\\", "/")}";\n`;
const css = (await postcss([tailwind({ base: repo })]).process(source, { from: `${repo}/app/globals.css` })).css;
const fontCss = readdirSync(`${repo}/.next/static/chunks`).filter((file) => file.endsWith(".css"))
  .map((file) => readFileSync(`${repo}/.next/static/chunks/${file}`, "utf8")).find((text) => text.includes("Noto Sans Thai"));
if (!fontCss) throw new Error("Run next build first: no built CSS declares Noto Sans Thai");
const fonts = (fontCss.match(/@font-face\{[^}]*Noto Sans Thai[^}]*\}/gu) ?? [])
  .map((rule) => rule.replace(/url\(\.\.\/media\//gu, `url(${pathToFileURL(`${repo}/.next/static/media/`).href}`)).join("\n");
const { chromium } = await import(pathToFileURL(pwModule).href);
const browser = await chromium.launch(process.env.DEMI_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEMI_CHROMIUM_EXECUTABLE } : {});
const results = [];
for (const variant of ["before", "after"]) {
  const hero = readFileSync(`${out}/${variant}.html`, "utf8").replaceAll('src="/assets/', `src="${pathToFileURL(`${repo}/public/assets/`).href}`);
  const html = `<!doctype html><html lang="th" style="--font-noto-sans-thai:'Noto Sans Thai'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${fonts}\n${css}</style></head>
<body class="bg-canvas font-sans text-text antialiased"><main class="min-w-0 w-full px-4 py-8"><div class="min-w-0 max-w-5xl">${hero}</div></main></body></html>`;
  writeFileSync(`${out}/${variant}-page.html`, html);
  for (const scale of [1, 1.15]) for (const width of [320, 360, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 800 }, deviceScaleFactor: 2 });
    await page.goto(pathToFileURL(`${out}/${variant}-page.html`).href);
    await page.addStyleTag({ content: `html{font-size:${16 * scale}px}` });
    await page.evaluate(() => document.fonts.ready);
    const m = await page.evaluate(() => {
      const h1 = document.querySelector("h1");
      const lines = (node) => { const r = document.createRange(); r.selectNodeContents(node); return [...r.getClientRects()]; };
      // Text of each rendered line of the heading, rebuilt from per-character rects.
      const text = h1.textContent; const walker = document.createTreeWalker(h1, NodeFilter.SHOW_TEXT); const rows = new Map();
      for (let n = walker.nextNode(); n; n = walker.nextNode()) for (let i = 0; i < n.length; i++) {
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const rect = r.getClientRects()[0]; if (!rect) continue;
        const top = Math.round(rect.top / 4); rows.set(top, (rows.get(top) ?? "") + n.data[i]);
      }
      const font = getComputedStyle(h1).fontFamily;
      const loaded = document.fonts.check("700 24px 'Noto Sans Thai'", "สวัสดี");
      const parts = [...h1.querySelectorAll("[data-person-name-part]")].map((p) => ({ text: p.textContent, lines: new Set(lines(p).map((r) => Math.round(r.top))).size }));
      return { text, lines: [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, t]) => t.trim()), parts, font, loaded, h1Width: Math.round(h1.getBoundingClientRect().width) };
    });
    await page.locator("section").screenshot({ path: `${out}/${variant}-${width}${scale === 1 ? "" : "-text115"}.png` });
    results.push({ variant, width, scale, ...m });
    await page.close();
  }
}
await browser.close();
for (const r of results) console.log(r.variant.padEnd(6), `x${r.scale}`.padEnd(5), r.width, r.lines.join(" / "), JSON.stringify(r.parts));
for (const r of results.filter((r) => r.variant === "after")) {
  if (r.parts.length !== 2 || r.parts.some((p) => p.lines !== 1)) throw new Error(`after ${r.width}: a name part breaks inside the word`);
  if (!r.lines.every((l) => /^(สวัสดี,?|สวัสดี, สุรชัย|สุรชัย|ทองอยู่|สุรชัย ทองอยู่|สวัสดี, สุรชัย ทองอยู่)$/u.test(l))) throw new Error(`after ${r.width}: unexpected lines ${r.lines}`);
}
console.log("PASS: every name part of the h1 is one line at 320, 360 and 390 px, text 100% and 115%");
