import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const [beforePath, afterPath] = process.argv.slice(2);
assert(beforePath && afterPath, "Usage: node scripts/compare-home-visual-audits.mjs <before summary.json> <after summary.json>");

const readAudit = async (path) => {
  const rows = JSON.parse(await readFile(path, "utf8"));
  assert(Array.isArray(rows) && rows.length > 0, `Empty Home audit at ${path}`);
  return rows.map(({ role, viewport, route, status, homeLinks }) => {
    assert.equal(status, "ok", `${path}: ${role} ${viewport} ${route}`);
    assert(Array.isArray(homeLinks), `Missing Home links for ${role} ${viewport} ${route}`);
    return { role, viewport, route, homeLinks };
  });
};

const before = await readAudit(beforePath);
const after = await readAudit(afterPath);
const contract = (rows) => rows.map(({ homeLinks, ...row }) => ({
  ...row, links: homeLinks.map(({ href, text, group }) => ({ href, text, group })),
}));
assert.deepEqual(contract(after), contract(before), "Home routes, destinations, labels, descriptions or grouping differ");
assert(before.every(({ homeLinks }) => homeLinks.every(({ artwork }) => !artwork)), "Expected the original Home presentation");
for (const [index, { role, route, viewport, homeLinks }] of after.entries()) {
  for (const [linkIndex, { artwork, touchHeight, touchWidth, href }] of homeLinks.entries()) {
    assert(touchHeight >= 44 && touchWidth >= 44, `Small touch target: ${role} ${viewport} ${href}`);
    assert(touchHeight >= before[index].homeLinks[linkIndex].touchHeight, `Shorter touch target: ${role} ${viewport} ${href}`);
    const usesArtwork = href !== "/app/more" && !(route === "/app" && ["ADMIN", "PATIENT_ADMIN"].includes(role));
    assert.equal(Boolean(artwork), usesArtwork, `Unexpected artwork state: ${role} ${viewport} ${href}`);
  }
}
const total = (rows, select) => rows.reduce((count, { homeLinks }) => count + homeLinks.filter(select).length, 0);
console.log(JSON.stringify({
  views: after.length,
  links: total(after, () => true),
  illustratedLinks: total(after, ({ artwork }) => Boolean(artwork)),
  contractSha256: createHash("sha256").update(JSON.stringify(contract(after))).digest("hex"),
}, null, 2));
