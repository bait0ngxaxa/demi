import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { profiles } from "./scenario-schema.mjs";

function run(tool, args, cwd) {
  return execFileSync(tool, ["-v", "error", ...args], {
    cwd, encoding: "utf8", windowsHide: true, timeout: 1800000,
    stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024,
  });
}

/** @returns {object} */
export function probe(file, device, expectedChapters = []) {
  const { streams, chapters, format } = JSON.parse(run("ffprobe", [
    "-show_streams", "-show_chapters", "-show_format", "-show_data_hash", "sha256", "-of", "json", file,
  ]));
  assert(format.format_name.split(",").includes("mp4"));
  assert.equal(chapters.length, expectedChapters.length);
  assert(streams.length === 1 || (expectedChapters.length && streams.length === 2 &&
    streams[1].codec_type === "data" && streams[1].codec_name === "bin_data" &&
    streams[1].codec_tag_string === "text" && Number(streams[1].nb_frames) === chapters.length));
  const v = streams[0];
  const frames = Number(v.nb_frames);
  assert(Number.isSafeInteger(frames) && frames > 0);
  assert(v.codec_type === "video" && v.codec_name === "h264" && v.codec_tag_string === "avc1");
  assert.deepEqual({ width: v.width, height: v.height }, profiles[device]);
  assert(v.pix_fmt === "yuv420p" && v.sample_aspect_ratio === "1:1" && v.field_order === "progressive");
  assert(v.avg_frame_rate === "25/1" && v.r_frame_rate === "25/1" && v.time_base === "1/12800");
  assert(v.start_pts === 0 && v.duration_ts === frames * 512 && Number(format.duration) === frames / 25);
  assert(v.extradata_hash && !v.side_data_list && v.has_b_frames === 2);
  const profile = [v.profile, v.level, v.has_b_frames, v.extradata_hash, v.color_range, v.color_space, v.color_transfer, v.color_primaries];
  for (const [i, c] of chapters.entries()) {
    assert.equal(c.tags.title, expectedChapters[i].title);
    assert.equal(Number(c.start_time), expectedChapters[i].start / 1000);
    assert.equal(Number(c.end_time), expectedChapters[i].end / 1000);
    assert(Number(c.end_time) > Number(c.start_time));
    assert.equal(Number(c.start_time), i ? Number(chapters[i - 1].end_time) : 0);
  }
  if (chapters.length) {
    assert.equal(Number(chapters.at(-1).end_time), frames / 25);
    const bytes = readFileSync(file);
    assert(bytes.indexOf("moov") > 0 && bytes.indexOf("moov") < bytes.indexOf("mdat"));
  }
  return { frames, profile, chapters, size: statSync(file).size };
}

// Compare every compressed access unit, including reordered B-frame presentation times.
function packets(file, frames, starts) {
  const csv = run("ffprobe", ["-select_streams", "v", "-show_entries", "packet=pts,dts,duration,flags,data_hash",
    "-show_data_hash", "sha256", "-of", "csv=p=0", file]);
  const hashes = new Map();
  for (const [i, line] of csv.trim().split(/\r?\n/u).entries()) {
    const [pts, dts, duration, flags, hash] = line.split(",");
    const n = Number(pts) / 512;
    assert(Number.isInteger(n) && n >= 0 && n < frames && !hashes.has(n));
    assert.equal(Number(dts), (i - 2) * 512);
    assert(duration === "512" && /^SHA256:[a-f0-9]{64}$/u.test(hash));
    if (starts.has(n)) assert(flags.startsWith("K") && i === n);
    hashes.set(n, hash);
  }
  assert.equal(hashes.size, frames);
  return Array.from({ length: frames }, (_, i) => hashes.get(i));
}

/** @returns {void} */
export function decode(file, review, device, segments) {
  const filters = ["blackdetect=d=0.16:pix_th=0.03", "metadata=mode=print:file=-"];
  const args = ["-xerror", "-i", file];
  if (review) {
    const scale = device === "desktop" ? "scale=480:-2" : "scale=240:-2";
    const edges = segments.slice(1).map(s => "between(n," + (s.start / 40 - 3) + "," + (s.start / 40 + 2) + ")");
    const samples = segments.map(s => "eq(n," + (s.start / 40 + Math.floor(s.frames / 2)) + ")");
    const grid = device === "desktop" ? "4x4" : "6x2";
    args.push("-filter_complex", [
      "[0:v]" + filters.join(",") + ",split=3[a][b][c]",
      "[a]fps=1/5," + scale + ",tile=" + grid + "[sequence]",
      "[b]select='" + samples.join("+") + "'," + scale + ",tile=" + grid + "[overview]",
      "[c]select='" + edges.join("+") + "',scale=160:-2,tile=6x6[transitions]",
    ].join(";"));
    for (const name of ["sequence", "overview", "transitions"]) {
      args.push("-map", "[" + name + "]", "-vsync", "0", "-q:v", "2", join(review, name + "-%03d.jpg"));
    }
  } else args.push("-map", "0:v", "-vf", filters.join(","), "-f", "null", "-");
  const log = run("ffmpeg", args);
  assert(!log.includes("black_start"));
}

/** @returns {Promise<void>} */
export async function card(page, item, file) {
  await page.setContent(`<html lang="th"><style>
    body{margin:0;background:#062a40;color:white;display:grid;place-items:center;font:32px/1.55 sans-serif}
    main{width:78%;border-top:5px solid #14b8a6;padding-top:1em}
    b{color:#65ead7}h1{font-size:2.1em;line-height:1.45;margin:.4em 0;text-wrap:balance}
    @media(max-width:600px){body{font-size:18px}main{width:84%}h1{font-size:1.8em}}
  </style><main><b></b><h1></h1><div></div></main></html>`);
  assert(await page.evaluate(({ label, title, note }) => {
    document.querySelector("b").textContent = "DEMI   /   " + label;
    document.querySelector("h1").textContent = title;
    document.querySelector("div").textContent = note ?? "";
    const main = document.querySelector("main");
    return main.scrollWidth <= main.clientWidth && main.offsetHeight < innerHeight * 0.9;
  }, item));
  await page.screenshot({ path: file + ".png" });
  run("ffmpeg", ["-xerror", "-loop", "1", "-framerate", "25", "-i", file + ".png",
    "-frames:v", String(item.frames), "-vf", "setsar=1", "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p", file]);
}

/** @returns {Promise<object>} */
export async function assemble(page, dir, output, time, clips) {
  const files = [], hashes = [];
  const { device, segments } = time;
  const starts = new Set(segments.map(s => s.start / 40));
  let n = 0;
  for (const [i, item] of segments.entries()) {
    assert.equal(item.start, hashes.length * 40);
    if (item.scenario) assert.equal(item.scenario, clips[n]?.scenario);
    const file = item.scenario ? clips[n++].path : join(dir, i + ".mp4");
    if (!item.scenario) await card(page, item, file);
    const media = probe(file, device);
    assert.deepEqual(media.profile, clips[0].profile);
    assert.equal(media.frames, item.frames);
    hashes.push(...packets(file, item.frames, new Set([0])));
    files.push("file '" + file.replaceAll("\\", "/").replaceAll("'", "'\\''") + "'");
  }
  assert.equal(n, clips.length);
  assert.equal(starts.size, segments.length);
  const chapters = [{ title: "บทนำ", start: 0, end: time.chapters[0].start }, ...time.chapters];
  writeFileSync(join(dir, "chapters.txt"), ";FFMETADATA1\n" + chapters.map(c =>
    "[CHAPTER]\nTIMEBASE=1/1000\nSTART=" + c.start + "\nEND=" + c.end + "\ntitle=" + c.title + "\n").join(""));
  writeFileSync(join(dir, "files.txt"), files.join("\n") + "\n");
  run("ffmpeg", ["-xerror", "-f", "concat", "-safe", "0", "-auto_convert", "0", "-i", "files.txt",
    "-i", "chapters.txt", "-map", "0:v", "-map_chapters", "1", "-c:v", "copy", "-movflags", "+faststart", output], dir);
  const final = probe(output, device, chapters);
  assert.deepEqual(final.profile, clips[0].profile);
  assert.equal(final.frames * 40, time.duration);
  assert.deepEqual(packets(output, final.frames, starts), hashes);
  for (const chapter of chapters) {
    const index = segments.findIndex(s => s.start === chapter.start);
    const firstFrame = (file, ms) => run("ffmpeg", ["-xerror", "-ss", String(ms / 1000), "-i", file,
      "-map", "0:v", "-frames:v", "1", "-f", "md5", "-"]);
    const expected = firstFrame(join(dir, index + ".mp4"), 0);
    assert(expected && expected === firstFrame(output, chapter.start));
  }
  decode(output, dir, device, segments);
  return { ...final, durationMs: time.duration, decoded: true, packetsMatched: true, seekPoints: starts.size };
}
