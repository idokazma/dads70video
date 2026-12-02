// Applies the text from the storyboard's "Copy changes" button to src/story.json.
//   npm run apply -- changes.txt      (or pipe the text on stdin)
// Numbers refer to the current story.json order (as numbered in the storyboard built from it).

import fs from "node:fs";
import path from "node:path";
import { rotatePhotos } from "./lib-rotate.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const STORY = path.join(ROOT, "src/story.json");
const text = fs.readFileSync(process.argv[2] ?? 0, "utf8");
const story = JSON.parse(fs.readFileSync(STORY, "utf8"));

const byNum = new Map(); // n -> photo path
const isNew = new Set(); // keep the storyboard NEW marker
const subs = new Map(); // chapter -> sub
const chapterOrder = [];
let n = 0;
for (const s of story) {
  if (s.chapter) { subs.set(s.chapter, s.sub ?? ""); chapterOrder.push(s.chapter); }
  else { byNum.set(++n, s.photo); if (s.new) isNew.add(s.photo); }
}

// "Rotate these N photos (degrees clockwise):" lines: "#12 album/x.jpg 90" or "+album/x.jpg 90" (added photo)
const turns = {};
for (const m of text.matchAll(/^(?:#(\d+)\s+(\S+)|\+(\S+))\s+(90|180|270)\s*$/gm)) {
  if (m[1] && byNum.get(+m[1]) !== m[2]) throw new Error(`#${m[1]} is ${byNum.get(+m[1])}, but the rotate list says ${m[2]}`);
  turns[m[2] || m[3]] = +m[4];
}
const removed = new Set();
for (const m of text.matchAll(/^#(\d+)\s+(\S+)\s*$/gm)) {
  const k = +m[1];
  if (byNum.get(k) !== m[2]) throw new Error(`#${k} is ${byNum.get(k)}, but the list says ${m[2]}. Was the storyboard built from an older story.json?`);
  removed.add(k);
}

let order = null;
const orderBlock = text.split(/New order[^\n]*\n/)[1];
if (orderBlock) {
  order = [];
  for (const line of orderBlock.split("\n")) {
    const m = line.match(/^([^:]+):\s*(.*)$/); // "Chapter: 1, 2, +album/x.jpg"
    if (!m) continue;
    const title = m[1].trim();
    if (!subs.has(title)) throw new Error(`Unknown chapter "${title}"`);
    // "+album/x.jpg" = a photo added from the unused pool; plain numbers = existing photos
    order.push({ title, ids: m[2].split(",").map((x) => x.trim()).filter(Boolean).map((x) => (x.startsWith("+") ? x.slice(1) : Number(x))) });
  }
} else {
  // removals only: keep current structure
  order = [];
  let cur = null, k = 0;
  for (const s of story) {
    if (s.chapter) order.push((cur = { title: s.chapter, ids: [] }));
    else cur.ids.push(++k);
  }
  for (const c of order) c.ids = c.ids.filter((i) => !removed.has(i));
}

const known = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, "src/photos.json"), "utf8")).map((p) => p.original));
const inStory = new Set(byNum.values());
const addedPaths = order.flatMap((c) => c.ids).filter((x) => typeof x === "string");
const badAdd = addedPaths.filter((x) => !known.has(x) || inStory.has(x));
if (badAdd.length) throw new Error(`Added photos not found, or already in the video: ${badAdd.join(", ")}`);
const placed = order.flatMap((c) => c.ids).filter((x) => typeof x === "number");
const dup = placed.filter((x, i) => placed.indexOf(x) !== i);
if (dup.length) throw new Error(`Placed twice: ${dup.join(", ")}`);
const bad = placed.filter((i) => !byNum.has(i) || removed.has(i));
if (bad.length) throw new Error(`Unknown or removed numbers in order: ${bad.join(", ")}`);
const missing = [...byNum.keys()].filter((i) => !removed.has(i) && !placed.includes(i));
if (missing.length) throw new Error(`Not placed and not removed: ${missing.join(", ")}`);

const out = order.flatMap((c) => [{ chapter: c.title, sub: subs.get(c.title) }, ...c.ids.map((i) => (typeof i === "string" ? { photo: i, new: true } : isNew.has(byNum.get(i)) ? { photo: byNum.get(i), new: true } : { photo: byNum.get(i) }))]);
fs.writeFileSync(STORY, JSON.stringify(out, null, 1) + "\n");
const kept = new Set(out.filter((x) => x.photo).map((x) => x.photo));
for (const k of Object.keys(turns)) if (!kept.has(k)) delete turns[k]; // rotating a photo that was removed: nothing to do
const rotated = await rotatePhotos(turns);
if (rotated.length) console.log(`Rotated ${rotated.length}: ${rotated.join(", ")}`);
console.log(`Removed ${removed.size}, added ${addedPaths.length}; now ${placed.length + addedPaths.length} photos in ${order.length} chapters:`);
for (const c of order) console.log(`  ${c.title}: ${c.ids.length}`);
