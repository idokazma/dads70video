// Applies the storyboard artifact's saved edits (db doc storyboard/edits, saved to a JSON file)
// to src/story.json: removals, reordering, and photos added from the unused pool.
//   node scripts/apply-artifact-edits.mjs edits.json
// The doc holds {removed:[paths], order:[keys]|null, moved:[keys], rot:{path:degrees}}; order keys are
// "intro", "outro", "ch:<chapter>" or a photo path.

import fs from "node:fs";
import path from "node:path";
import { rotatePhotos } from "./lib-rotate.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const STORY = path.join(ROOT, "src/story.json");
let doc = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
doc = doc.data ?? doc;
const story = JSON.parse(fs.readFileSync(STORY, "utf8"));
const known = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, "src/photos.json"), "utf8")).map((p) => p.original));

const subs = new Map(story.filter((s) => s.chapter).map((s) => [s.chapter, s.sub ?? ""]));
const isNew = new Set(story.filter((s) => s.new).map((s) => s.photo));
const current = story.map((s) => (s.chapter ? "ch:" + s.chapter : s.photo));
const inStory = new Set(story.filter((s) => s.photo).map((s) => s.photo));
const removed = new Set(doc.removed ?? []);

const keys = doc.order ? doc.order.filter((k) => k !== "intro" && k !== "outro") : current;
const missing = current.filter((k) => !keys.includes(k));
if (missing.length) throw new Error(`Saved order is missing ${missing.length} items (built from an older storyboard?): ${missing.slice(0, 5).join(", ")}`);
const unknown = keys.filter((k) => (k.startsWith("ch:") ? !subs.has(k.slice(3)) : !known.has(k)));
if (unknown.length) throw new Error(`Unknown items in saved order: ${unknown.join(", ")}`);

const out = [];
let added = 0;
for (const k of keys) {
  if (k.startsWith("ch:")) out.push({ chapter: k.slice(3), sub: subs.get(k.slice(3)) });
  else if (removed.has(k)) continue;
  else if (!inStory.has(k)) { out.push({ photo: k, new: true }); added++; }
  else out.push(isNew.has(k) ? { photo: k, new: true } : { photo: k });
}
fs.writeFileSync(STORY, JSON.stringify(out, null, 1) + "\n");
const kept = new Set(out.filter((x) => x.photo).map((x) => x.photo));
const turns = Object.fromEntries(Object.entries(doc.rot ?? {}).filter(([k]) => kept.has(k)));
const rotated = await rotatePhotos(turns);
const n = out.filter((s) => s.photo).length;
console.log(`Applied: ${removed.size} removed, ${added} added, ${rotated.length} rotated, order ${doc.order ? "updated" : "unchanged"}; now ${n} photos.`);
