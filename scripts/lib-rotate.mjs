// Shared helper: turn processed photos by a number of degrees clockwise, update their
// size in src/photos.json, and record the total turn in src/rotations.json (which
// prepare-photos applies if a photo is ever re-encoded from the original).
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

/** @param {Record<string, number>} turns  original path -> degrees clockwise (90/180/270) */
export async function rotatePhotos(turns) {
  const entries = Object.entries(turns).filter(([, d]) => ((d % 360) + 360) % 360);
  if (!entries.length) return [];
  const photosFile = path.join(ROOT, "src/photos.json");
  const rotFile = path.join(ROOT, "src/rotations.json");
  const photos = JSON.parse(fs.readFileSync(photosFile, "utf8"));
  const rot = fs.existsSync(rotFile) ? JSON.parse(fs.readFileSync(rotFile, "utf8")) : {};
  const by = new Map(photos.map((p) => [p.original, p]));
  const done = [];
  for (const [orig, deg0] of entries) {
    const deg = ((deg0 % 360) + 360) % 360;
    if (![90, 180, 270].includes(deg)) throw new Error(`Rotation for ${orig} must be 90, 180 or 270, got ${deg0}`);
    const p = by.get(orig);
    if (!p) throw new Error(`Unknown photo ${orig}`);
    const file = path.join(ROOT, "public", p.src);
    const buf = await sharp(file).rotate(deg).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
    fs.writeFileSync(file, buf);
    const m = await sharp(buf).metadata();
    p.width = m.width;
    p.height = m.height;
    rot[orig] = ((rot[orig] || 0) + deg) % 360;
    if (!rot[orig]) delete rot[orig];
    done.push(`${orig} +${deg}°`);
  }
  fs.writeFileSync(photosFile, JSON.stringify(photos, null, 2) + "\n");
  fs.writeFileSync(rotFile, JSON.stringify(rot, null, 1) + "\n");
  return done;
}
