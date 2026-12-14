import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { profiles } from "./scenario-schema.mjs";

function run(tool, ...args) {
  return execFileSync(tool, args, {
    encoding: "utf8",
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 120000,
  });
}

/** @returns {object} */
export function preflight() {
  assert(/\blibx264\b/u.test(run("ffmpeg", "-encoders")), "libx264 required");
  return Object.fromEntries(["ffmpeg", "ffprobe"].map((t) => [t, run(t, "-version").split(/\s+/u)[2]]));
}

/** @returns {object} */
export function inspect(file, device, final) {
  const { streams, format } = JSON.parse(
    run("ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", file),
  );
  assert.equal(streams.length, 1);
  const { codec_type, codec_name, width, height, pix_fmt, avg_frame_rate } = streams[0];
  assert.equal(codec_type, "video");
  assert.deepEqual({ width, height }, profiles[device]);
  assert(format.format_name.split(",").includes(final ? "mp4" : "webm"));
  assert(
    Number.isFinite(Number(format.duration)) &&
      Number(format.duration) > 0 &&
      /^[1-9]\d*\/[1-9]\d*$/u.test(avg_frame_rate),
  );
  if (final) {
    assert.equal(codec_name, "h264");
    assert.equal(pix_fmt, "yuv420p");
    assert.equal(avg_frame_rate, "25/1");
    run("ffmpeg", "-v", "error", "-xerror", "-i", file, "-f", "null", "-");
  }
  return {
    width,
    height,
    codec: codec_name,
    pixelFormat: pix_fmt,
    fps: avg_frame_rate,
    duration: Number(format.duration),
  };
}

/** @returns {object} */
export function render(raw, output, device, trim, trace = {}) {
  trace.stage = "verification";
  const source = inspect(raw, device, false);
  trace.stage = "encoding";
  run(
    "ffmpeg",
    "-v",
    "error",
    "-xerror",
    "-i",
    raw,
    "-ss",
    String(trim),
    "-an",
    "-c:v",
    "libx264",
    "-crf",
    "17",
    "-pix_fmt",
    "yuv420p",
    "-vf",
    "fps=25",
    "-movflags",
    "+faststart",
    output,
  );
  trace.stage = "verification";
  const video = inspect(output, device, true);
  assert(Math.abs(source.duration - trim - video.duration) < 0.5);
  return { source, trim, video };
}
