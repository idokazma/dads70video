// Builds the storyboard: an in-browser preview of the video's flow (player + editable,
// numbered storyboard) from src/story.json and src/config.ts.
//   npm run storyboard              -> out/storyboard.html (one self-contained file)
//   npm run storyboard -- --artifact -> out/artifact/ (index.html + img/ + segs.json) for claude.ai
// Edits (remove / reorder) are saved in the artifact's db (doc storyboard/edits) when
// published as an artifact, so Claude can read them; otherwise in the browser.

import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const ARTIFACT = process.argv.includes("--artifact");
const NOPOOL = process.argv.includes("--no-pool"); // leave out the unused-photos section
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "out", ARTIFACT ? "artifact" : "");
const photos = JSON.parse(await fs.readFile(path.join(ROOT, "src/photos.json"), "utf8"));
const story = JSON.parse(await fs.readFile(path.join(ROOT, "src/story.json"), "utf8"));
const cfgSrc = await fs.readFile(path.join(ROOT, "src/config.ts"), "utf8");
const cfg = (k) => {
  const m = cfgSrc.match(new RegExp(`\\b${k}:\\s*("([^"]*)"|[\\d.]+)`));
  return m ? (m[2] ?? Number(m[1])) : undefined;
};
const C = {
  introTitle: cfg("introTitle"), introSubtitle: cfg("introSubtitle"),
  outroTitle: cfg("outroTitle"), outroSubtitle: cfg("outroSubtitle"),
  intro: cfg("introSeconds"), outro: cfg("outroSeconds"), chapter: cfg("chapterSeconds"),
  photo: cfg("secondsPerPhoto"), fade: cfg("transitionSeconds"),
};

if (ARTIFACT) {
  await fs.rm(path.join(OUT, "img"), { recursive: true, force: true });
  await fs.mkdir(path.join(OUT, "img"), { recursive: true });
}
const byOriginal = new Map(photos.map((p) => [p.original, p]));
const segs = [{ kind: "title", big: "70", title: C.introTitle, sub: C.introSubtitle, dur: C.intro, key: "intro" }];
let n = 0;
for (const s of story) {
  if (s.chapter) {
    segs.push({ kind: "chapter", title: s.chapter, sub: s.sub ?? "", dur: C.chapter, key: "ch:" + s.chapter });
    continue;
  }
  const p = byOriginal.get(s.photo);
  if (!p) continue;
  const img = sharp(path.join(ROOT, "public", p.src)).resize({ width: 640, height: 640, fit: "inside" }).jpeg({ quality: 64, mozjpeg: true });
  let src;
  if (ARTIFACT) {
    const name = "img/" + p.original.replace(/^.*\//, "").replace(/\.[^.]+$/, "") + ".jpg";
    await img.toFile(path.join(OUT, name));
    src = name;
  } else src = `data:image/jpeg;base64,${(await img.toBuffer()).toString("base64")}`;
  segs.push({
    kind: "photo", n: ++n, dur: C.photo, w: p.width, h: p.height,
    caption: [p.year, p.caption].filter(Boolean).join(" · "),
    file: p.original.split("/").pop(), orig: p.original, key: p.original, isNew: !!s.new, img: src,
    sk: p.date ? p.date.slice(0, 19) : null,
  });
}
segs.push({ kind: "title", title: C.outroTitle, sub: C.outroSubtitle, dur: C.outro, key: "outro" });
// Match the video's music-fitted pacing (same rule as photoFrames() in src/Birthday.tsx).
{
  const mf = cfgSrc.match(/musicFit:\s*\{([^}]*)\}/);
  const num = (k) => mf && +(mf[1].match(new RegExp(k + ":\\s*([\\d.]+)")) || [])[1];
  const al = mf && (mf[1].match(/alignChapter:\s*"([^"]*)"/) || [])[1];
  if (mf && al && num("totalSeconds") && num("firstSongSeconds")) {
    const fps = 30, fr = (x) => Math.round(x * fps), fade = fr(C.fade);
    const body = segs.slice(1, -1), k = body.findIndex((x) => x.kind === "chapter" && x.title === al);
    if (k >= 0) {
      const p1 = body.slice(0, k).filter((x) => x.kind === "photo").length, c1 = k - p1;
      const n = body.filter((x) => x.kind === "photo").length, p2 = n - p1, c2 = body.length - k - p2;
      const sumA = fr(num("firstSongSeconds")) - fr(C.intro) - c1 * fr(C.chapter) + (k + 1) * fade;
      const sumB = fr(num("totalSeconds")) + (segs.length - 1) * fade - fr(C.intro) - fr(C.outro) - (c1 + c2) * fr(C.chapter) - sumA;
      const spread = (t, c) => Array.from({ length: c }, (_, i) => Math.floor((t * (i + 1)) / c) - Math.floor((t * i) / c));
      const pf = [...spread(sumA, p1), ...spread(sumB, p2)];
      let i = 0;
      for (const x of body) if (x.kind === "photo") x.dur = pf[i++] / fps;
    }
  }
}

// ---- unused-photo pool: every processed photo not in the story, minus blank print backs ----
// Thumbnails are packed into sprite sheets (100 per sheet) so the page stays a handful of files.
const CELL = ARTIFACT ? 200 : 140, COLS = 10, PER = COLS * COLS;
const used = new Set(story.filter((s) => s.photo).map((s) => s.photo));
const tsOf = (o) => (o.match(/(\d{4})-(\d\d)-(\d\d)-(\d\d)-(\d\d)-(\d\d)/) || []).slice(1);
const groupOf = (p) => {
  if (!p.date) return "Undated scans & shared photos";
  if (p.date >= "2026-11-26T15" && p.date < "2026-11-27T00") return "Old album prints (photographed Nov 2026)";
  return p.date.slice(0, 4);
};
const groupRank = (g) => (g.startsWith("Old album") ? "0" : g.startsWith("Undated") ? "1" : "2" + g);
const poolSrc = [];
for (const p of NOPOOL ? [] : photos) {
  if (used.has(p.original)) continue;
  const st = await sharp(path.join(ROOT, "public", p.src)).resize(64, 64, { fit: "inside" }).stats();
  const mean = st.channels.slice(0, 3).reduce((a, c) => a + c.mean, 0) / 3;
  const sd = st.channels.slice(0, 3).reduce((a, c) => a + c.stdev, 0) / 3;
  if (sd < 30 && mean > 150) continue; // blank back of a print
  const [Y, M, D, h, m, s2] = tsOf(p.original);
  poolSrc.push({ p, g: groupOf(p), sk: p.date ? p.date.slice(0, 19) : `${Y}-${M}-${D}T${h}:${m}:${s2}` });
}
poolSrc.sort((a, b) => groupRank(a.g).localeCompare(groupRank(b.g)) || a.sk.localeCompare(b.sk));
const sheets = [];
for (let i = 0; i < poolSrc.length; i += PER) {
  const chunk = poolSrc.slice(i, i + PER);
  const comps = await Promise.all(chunk.map(async (x, k) => ({
    input: await sharp(path.join(ROOT, "public", x.p.src)).resize(CELL, CELL, { fit: "contain", background: "#0b0907" }).toBuffer(),
    left: (k % COLS) * CELL, top: Math.floor(k / COLS) * CELL,
  })));
  const buf = await sharp({ create: { width: COLS * CELL, height: COLS * CELL, channels: 3, background: "#0b0907" } })
    .composite(comps).jpeg({ quality: 60, mozjpeg: true }).toBuffer();
  if (ARTIFACT) {
    const name = `img/pool-${String(sheets.length).padStart(2, "0")}.jpg`;
    await fs.writeFile(path.join(OUT, name), buf);
    sheets.push(name);
  } else sheets.push(`data:image/jpeg;base64,${buf.toString("base64")}`);
}
const pool = poolSrc.map((x, i) => ({
  key: x.p.original, file: x.p.original.split("/").pop(), w: x.p.width, h: x.p.height, g: x.g, sk: x.sk,
  dated: !!x.p.date, sh: Math.floor(i / PER), c: i % COLS, r: Math.floor((i % PER) / COLS),
}));
let t0 = 0;
for (const s of segs) t0 += s.dur - C.fade;
const total = t0 + C.fade;
const nChapters = segs.filter((s) => s.kind === "chapter").length;

function fmt(s) {
  s = Math.floor(s);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const head = `<title>Dad's 70 Storyboard</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,700;1,400&family=Montserrat:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
/* Single dark look on purpose: it mirrors the video's own palette (warm black, gold, cream). */
:root{color-scheme:dark;
 --bg:#14110d;--panel:#1e1913;--panel-2:#0b0907;--line:#3a2f22;--line-strong:#5a4526;
 --text:#f3ece2;--muted:#a89a87;--gold:#f2c46d;--on-gold:#1b1408;--new:#3fa66b;--danger:#c0392b;--shade:rgba(0,0,0,.75);
 --card:radial-gradient(circle at 50% 40%,#3a2c18 0%,#14110d 75%);
 --display:"Playfair Display",Georgia,"Times New Roman",serif;--body:Montserrat,system-ui,-apple-system,"Segoe UI",sans-serif}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--text);font-family:var(--body)}
.wrap{max-width:1200px;margin:0 auto;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
header.wrap{padding-block:36px 8px}
h1{font-family:var(--display);font-weight:400;font-size:clamp(28px,5vw,44px);margin:0 0 6px;text-wrap:balance}
h1 b{color:var(--gold);font-weight:700}
.stats{color:var(--muted);font-size:14px;display:flex;gap:6px 18px;flex-wrap:wrap;align-items:center}
.sync{font-size:12px;padding:3px 10px;border-radius:999px;border:1px solid var(--line);color:var(--muted)}
.sync.ok{border-color:var(--new);color:var(--text)}
main.wrap{padding-block:16px}
.player{position:relative;aspect-ratio:16/9;max-width:100%;background:#000;border-radius:10px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.5);container-type:inline-size}
.layer{position:absolute;inset:0;opacity:0}
.bgblur{position:absolute;inset:-40px;background-size:cover;background-position:center;filter:blur(30px) brightness(.45) saturate(1.2)}
.kb{position:absolute;inset:0;background-repeat:no-repeat;background-position:center}
.vig{position:absolute;inset:0;background:radial-gradient(ellipse at center,transparent 55%,rgba(0,0,0,.45) 100%)}
.tcard{position:absolute;inset:0;background:var(--card);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:4%}
.tcard .big{font-family:var(--display);font-weight:700;color:var(--gold);font-size:min(19cqw,180px);line-height:1;text-shadow:0 6px 40px rgba(242,196,109,.35)}
.tcard .t{font-family:var(--display);font-size:min(5.2cqw,52px)}
.tcard.ch .t{font-style:italic;font-size:min(6cqw,60px)}
.tcard .s{font-weight:500;letter-spacing:.25em;text-transform:uppercase;color:var(--gold);font-size:min(2.4cqw,24px);margin-top:2.5%}
.cap{position:absolute;left:4%;bottom:6%;font-family:var(--display);font-size:min(3cqw,30px);text-shadow:0 2px 12px #000}
.controls{display:flex;align-items:center;gap:10px;margin-top:12px;flex-wrap:wrap}
button{background:var(--gold);color:var(--on-gold);border:0;border-radius:999px;padding:9px 18px;font:600 14px var(--body);cursor:pointer}
button.ghost{background:transparent;color:var(--text);border:1px solid var(--line)}
button.warn{background:var(--danger);color:#fff}
button:disabled{opacity:.45;cursor:not-allowed}
button:focus-visible,.seg:focus-visible{outline:2px solid var(--gold);outline-offset:2px}
input[type=range]{flex:1 1 160px;accent-color:var(--gold);min-width:0}
.time{font-variant-numeric:tabular-nums;color:var(--muted);font-size:13px;white-space:nowrap}
.now{color:var(--muted);font-size:13px;margin-top:6px;min-height:1.2em;overflow-wrap:anywhere}
h2{font-family:var(--display);font-weight:400;font-size:24px;margin:40px 0 4px}
.legend{color:var(--muted);font-size:13px;margin-bottom:16px;max-width:75ch;line-height:1.5}
.legend b{color:var(--text);font-weight:600}
.board{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
@media (max-width:480px){.board{grid-template-columns:repeat(2,minmax(0,1fr))}}
.seg{background:var(--panel);border:1px solid var(--line);border-radius:8px;overflow:hidden;cursor:pointer;transition:border-color .15s;min-width:0}
.seg:hover{border-color:var(--gold)}
.seg:not(.fixed){cursor:grab}
.ghost-drop{opacity:.3;outline:2px dashed var(--gold)}
.chosen{box-shadow:0 10px 30px rgba(0,0,0,.6)}
.seg.active{border-color:var(--gold);box-shadow:0 0 0 2px var(--gold)}
.thumb{aspect-ratio:16/9;max-width:100%;background:#000;position:relative;overflow:hidden}
.thumb.contain{background-color:var(--panel-2)}
/* the picture itself sits on an inner layer so it can be turned for the rotate preview */
.rimg{position:absolute;inset:0;background-position:center;background-repeat:no-repeat;background-size:cover}
.thumb.contain .rimg{background-size:contain}
.rimg.r90{inset:auto;left:50%;top:50%;width:56.25%;height:177.78%}
.rot{position:absolute;top:6px;right:42px;width:30px;height:30px;border-radius:50%;border:0;padding:0;background:var(--shade);color:#fff;font-size:17px;line-height:30px;cursor:pointer}
.rot:hover{background:#3b82c4}
.seg.rotated .rot{background:#3b82c4}
.seg.removed .rot{display:none}
.num{position:absolute;top:6px;left:6px;background:var(--shade);color:var(--gold);font-weight:600;font-size:12px;padding:2px 7px;border-radius:4px;font-variant-numeric:tabular-nums}
.seg.moved .num{background:var(--gold);color:var(--on-gold)}
.newb{position:absolute;bottom:6px;left:6px;background:var(--new);color:#fff;font-weight:700;font-size:10px;letter-spacing:.08em;padding:2px 6px;border-radius:4px}
.meta{padding:6px 8px;font-size:11.5px;color:var(--muted);display:flex;justify-content:space-between;gap:6px;font-variant-numeric:tabular-nums}
.meta span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.seg.card{grid-column:1/-1;background:var(--card);border-color:var(--line-strong);display:flex;align-items:center;gap:16px;padding:18px 20px}
.seg.card .ct{font-family:var(--display);font-size:26px}
.seg.card.ch .ct{font-style:italic}
.seg.card .cs{color:var(--gold);letter-spacing:.2em;text-transform:uppercase;font-size:13px}
.seg.card .cbig{font-family:var(--display);font-weight:700;color:var(--gold);font-size:44px;line-height:1}
.seg.card .ctime{margin-left:auto;color:var(--muted);font-size:13px;white-space:nowrap;font-variant-numeric:tabular-nums}
.x{position:absolute;top:6px;right:6px;width:30px;height:30px;border-radius:50%;border:0;padding:0;background:var(--shade);color:#fff;font-size:15px;line-height:30px;cursor:pointer}
.x:hover{background:var(--danger)}
.seg.removed{opacity:.4;border-style:dashed}
.seg.removed .thumb{filter:grayscale(1)}
.seg.removed .x{background:var(--gold);color:var(--on-gold);width:auto;padding:0 10px;border-radius:999px;font:600 12px/30px var(--body)}
.seg.removed .meta span:first-child{text-decoration:line-through}
.dock{position:sticky;bottom:0;z-index:50;background:rgba(20,17,13,.95);backdrop-filter:blur(8px);border-top:1px solid var(--line);padding-bottom:env(safe-area-inset-bottom,0px)}
.dock:not(:has(> :not([hidden]))){display:none}
.bar{padding-block:12px}
.bar + .bar{border-top:1px solid var(--line)}
.bar .in{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.bar .msg{flex:1 1 200px;font-size:14px;min-width:0}
.bar .msg b{color:var(--gold)}
.selbar{background:rgba(63,166,107,.12)}
select{background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:999px;padding:8px 12px;font:500 14px var(--body);max-width:100%}
/* sprite cells (added photos and the unused-photo pool) */
.sqi{position:absolute;top:0;bottom:0;left:50%;aspect-ratio:1;transform:translateX(-50%);background-repeat:no-repeat}
.addb{position:absolute;bottom:6px;left:6px;background:#3b82c4;color:#fff;font-weight:700;font-size:10px;letter-spacing:.08em;padding:2px 6px;border-radius:4px}
.pool-intro{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap}
.chips{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 18px}
.chip{background:transparent;color:var(--muted);border:1px solid var(--line);padding:5px 11px;font-size:12px;font-weight:500}
.chip[aria-pressed="true"]{background:var(--gold);color:var(--on-gold);border-color:var(--gold)}
.pgroup{content-visibility:auto;contain-intrinsic-size:auto 600px;margin-bottom:22px}
.pgroup h3{font-family:var(--display);font-weight:400;font-size:19px;margin:0 0 8px;display:flex;gap:10px;align-items:baseline}
.pgroup h3 small{font-family:var(--body);font-size:12px;color:var(--muted)}
.pgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:6px}
.ptile{position:relative;aspect-ratio:1;border-radius:6px;overflow:hidden;border:2px solid transparent;background:var(--panel-2) no-repeat;cursor:pointer;padding:0}
.ptile:hover{border-color:var(--line-strong)}
.ptile[aria-pressed="true"]{border-color:var(--new)}
.ptile[aria-pressed="true"]::after{content:"✓";position:absolute;top:5px;right:5px;width:22px;height:22px;border-radius:50%;background:var(--new);color:#fff;font:700 13px/22px var(--body);text-align:center}
.ptile.used{display:none}
.empty{color:var(--muted);font-size:14px}
.toast{position:fixed;left:50%;top:calc(16px + env(safe-area-inset-top,0px));transform:translateX(-50%);background:var(--gold);color:var(--on-gold);padding:8px 16px;border-radius:999px;font-weight:600;font-size:13px;opacity:0;transition:opacity .2s;pointer-events:none;z-index:60}
.toast.on{opacity:1}
footer{color:var(--muted);font-size:12px;text-align:center;padding-block:40px}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
</style>`;

const bodyHtml = `<header class="wrap">
<h1>Dad's <b>70</b>: the video, scene by scene</h1>
<div class="stats"><span id="stLen">${fmt(total)} long</span><span id="stN">${n} photos</span><span>${nChapters} chapters</span><span>${C.photo}s per photo · ${C.fade}s crossfades</span><span class="sync" id="sync">Loading edits…</span></div>
</header>
<main class="wrap">
<div class="player" id="player" aria-label="Video preview"></div>
<div class="controls">
<button id="play">▶ Play</button><button class="ghost" id="prev" aria-label="Previous scene">‹</button><button class="ghost" id="next" aria-label="Next scene">›</button>
<input type="range" id="seek" min="0" max="${total}" step="0.1" value="0" aria-label="Position"><span class="time" id="time"></span>
</div>
<div class="now" id="now"></div>
<h2>Storyboard</h2>
<p class="legend"><b>Drag</b> photos or chapter cards to reorder. <b>✕</b> takes a photo out (Restore puts it back). <b>↻</b> turns a photo 90° clockwise (click again to keep turning). <b>Click</b> a tile to preview it. Photos keep their number; moved ones turn gold, and <span style="color:var(--new);font-weight:700">NEW</span> marks photos added from the latest album download.</p>
<div class="board" id="board"></div>
<section aria-labelledby="poolh" id="poolSection">
<div class="pool-intro"><h2 id="poolh">Unused photos</h2><span class="legend" id="poolCount" style="margin:0"></span></div>
<p class="legend">Everything in the album that isn't in the video yet (blank backs of prints left out). <b>Tap</b> photos to select them, choose a chapter, and <b>Add</b>. Each lands in date order within that chapter, or at its end if undated; drag it anywhere afterwards. Added photos show an <span style="color:#5aa3e0;font-weight:700">ADDED</span> badge, and ✕ sends one back here.</p>
<div class="chips" id="chips" role="group" aria-label="Show group"></div>
<div id="pool"></div>
</section>
</main>
<div class="dock">
<div class="bar selbar" id="selbar" hidden><div class="wrap in"><div class="msg" id="smsg"></div>
<label for="chap" class="legend" style="margin:0">Add to</label><select id="chap"></select>
<button class="ghost" id="sclear">Clear</button><button id="sadd">Add</button></div></div>
<div class="bar edits" id="edits" hidden><div class="wrap in"><div class="msg" id="emsg"></div>
<button class="ghost" id="reset">Undo all edits</button><button id="copy">Copy changes</button></div></div>
</div>
<div class="toast" id="toast" role="status"></div>
<footer class="wrap">A preview of the flow. The rendered video is the final word on timing and motion.</footer>`;

// Page logic. Plain string (no template interpolation inside); data arrives via DATA.
const appJs = String.raw`
const FADE=DATA.fade;let SEGS=DATA.segs;const ORIG=SEGS.slice();
const fmt=s=>{s=Math.max(0,Math.floor(s));return Math.floor(s/60)+":"+String(s%60).padStart(2,"0")};
const esc=v=>String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const MOVES=[[1,-1,0,1.12,1,-1],[1.12,1,1,1,-1,0],[1.02,0,1,1.14,0,-1],[1.14,-1,-1,1.02,1,1]];
const $=id=>document.getElementById(id);
const player=$("player"),board=$("board");
let removed=new Set(),moved=new Set(),rot={},LIVE=[],TOTAL=0,t=0,playing=false,last=0,active=-1;

// ---- unused-photo pool (sprite-sheet thumbnails) ----
const POOL=DATA.pool||[],SHEETS=DATA.sheets||[],COLS=10;
const poolBy=new Map(POOL.map(p=>[p.key,p]));
const sprite=p=>"background-image:url('"+SHEETS[p.sh]+"');background-size:"+(COLS*100)+"% "+(COLS*100)+"%;background-position:"+(p.c/(COLS-1)*100)+"% "+(p.r/(COLS-1)*100)+"%";
const poolSeg=p=>({kind:"photo",pool:true,key:p.key,orig:p.key,file:p.file,w:p.w,h:p.h,dur:DATA.photo,sk:p.dated?p.sk:null,n:null,caption:""});

// ---- build player layers and tiles ----
const byKey=new Map();
function makeSeg(s){const L=document.createElement("div");L.className="layer";
 const fill=s.kind==="photo"&&!s.pool&&s.w/s.h>16/9*0.85,u="url('"+s.img+"')",sp=s.pool?sprite(poolBy.get(s.key)):"";
 if(s.pool)L.innerHTML='<div class="bgblur" style="'+sp+'"></div><div class="kb"><div class="sqi" style="'+sp+'"></div></div><div class="vig"></div>';
 else if(s.kind==="photo"){s.fill=fill;L.innerHTML='<div class="bgblur" style="background-image:'+u+'"></div><div class="kb"><div class="rimg" style="background-image:'+u+';background-size:'+(fill?"cover":"contain")+'"></div></div><div class="vig"></div>'+(s.caption?'<div class="cap">'+esc(s.caption)+'</div>':"");}
 else L.innerHTML='<div class="tcard '+(s.kind==="chapter"?"ch":"")+'">'+(s.big?'<div class="big">'+esc(s.big)+'</div>':"")+'<div class="t">'+esc(s.title)+'</div><div class="s">'+esc(s.sub)+'</div></div>';
 s.el=L;player.appendChild(L);
 const B=document.createElement("div");B.tabIndex=0;
 if(s.pool){B.className="seg";
  B.innerHTML='<div class="thumb contain"><div class="sqi" style="'+sp+'"></div><span class="num">+</span><span class="addb">ADDED</span><button class="rot" aria-label="Rotate clockwise" title="Rotate 90° clockwise">↻</button><button class="x" aria-label="Send back to unused photos">✕</button></div><div class="meta"><span class="st"></span><span>'+esc(s.file)+'</span></div>';
  B.querySelector(".x").onclick=e=>{e.stopPropagation();unadd(s)};B.querySelector(".rot").onclick=e=>{e.stopPropagation();turn(s)};}
 else if(s.kind==="photo"){B.className="seg";
  B.innerHTML='<div class="thumb '+(fill?"":"contain")+'"><div class="rimg" style="background-image:'+u+'"></div><span class="num">#'+s.n+'</span>'+(s.isNew?'<span class="newb">NEW</span>':'')+'<button class="rot" aria-label="Rotate photo '+s.n+' clockwise" title="Rotate 90° clockwise">↻</button><button class="x" aria-label="Remove photo '+s.n+'">✕</button></div><div class="meta"><span class="st"></span><span>'+esc(s.caption||(s.w>s.h?"landscape":"portrait"))+'</span></div>';
  B.querySelector(".x").onclick=e=>{e.stopPropagation();toggleRemove(s)};B.querySelector(".rot").onclick=e=>{e.stopPropagation();turn(s)};}
 else{B.className="seg card "+(s.kind==="chapter"?"ch":"fixed");B.innerHTML=(s.big?'<div class="cbig">'+esc(s.big)+'</div>':"")+'<div><div class="ct">'+esc(s.title)+'</div><div class="cs">'+esc(s.sub)+'</div></div><div class="ctime"><span class="st"></span> · '+s.dur+'s</div>';}
 B.onclick=()=>{if(s.removed)return;show(s);player.scrollIntoView({behavior:"smooth",block:"center"})};
 B.onkeydown=e=>{if(e.key==="Enter"&&e.target===B)B.click()};
 B.dataset.key=s.key;s.tile=B;board.appendChild(B);byKey.set(s.key,s);if(s.kind==="photo")applyRot(s);return s;}
// ---- rotate preview: turns the picture layer in the tile and the player; Claude applies it to the real photo ----
function applyRot(s){const d=rot[s.key]||0;
 [s.el,s.tile].forEach(root=>root.querySelectorAll(".rimg,.sqi").forEach(e=>{
  if(s.pool){e.style.transform="translateX(-50%) rotate("+d+"deg)";return}
  e.classList.toggle("r90",d%180!==0);e.style.transform=d?(d%180?"translate(-50%,-50%) ":"")+"rotate("+d+"deg)":"";
  if(e.closest(".kb"))e.style.backgroundSize=d?"contain":(s.fill?"cover":"contain");}));
 const bb=s.el.querySelector(".bgblur");if(bb){bb.style.display=!s.pool&&s.fill&&!d?"none":"";bb.style.transform=d?"rotate("+d+"deg) scale(1.9)":""}
 s.tile.classList.toggle("rotated",!!d);const r=s.tile.querySelector(".rot");if(r)r.title=d?"Rotated "+d+"° · click to turn again":"Rotate 90° clockwise";}
function turn(s){const d=((rot[s.key]||0)+90)%360;if(d)rot[s.key]=d;else delete rot[s.key];applyRot(s);layout();persist();
 toast(d?"Rotated "+d+"° clockwise":"Back to original")}
function dropSeg(s){s.tile.remove();s.el.remove();byKey.delete(s.key)}
SEGS.forEach(makeSeg);
const orderChanged=()=>SEGS.length!==ORIG.length||SEGS.some((s,i)=>s!==ORIG[i]);

// ---- edit state: {removed:[paths], order:[keys]|null, moved:[keys]}; order may include pool photos ----
const LS="dad70-edits-v2";
const snapshot=()=>({removed:[...removed].sort(),order:orderChanged()?SEGS.map(s=>s.key):null,moved:[...moved].sort(),rot:Object.fromEntries(Object.keys(rot).sort().map(k=>[k,rot[k]]))});
function applyState(st){st=st||{};
 removed=new Set((st.removed||[]).filter(k=>byKey.has(k)&&!byKey.get(k).pool));
 // Tolerant merge: a saved order made against an older storyboard keeps every edit it still can.
 // Unknown keys (e.g. a chapter card that no longer exists) are dropped; items it lacks are
 // slotted back in after their original neighbour, so added photos are never thrown away.
 let keys=null;
 if(Array.isArray(st.order)){keys=st.order.filter((k,i,a)=>(byKey.has(k)||poolBy.has(k))&&a.indexOf(k)===i);
  const have=new Set(keys);
  ORIG.forEach((s,i)=>{if(have.has(s.key))return;const at=i?keys.indexOf(ORIG[i-1].key)+1:0;keys.splice(at,0,s.key);have.add(s.key)});
  keys=["intro"].concat(keys.filter(k=>k!=="intro"&&k!=="outro"),["outro"]);}
 SEGS=keys?keys.map(k=>byKey.get(k)||makeSeg(poolSeg(poolBy.get(k)))):ORIG.slice();
 const keep=new Set(SEGS);[...byKey.values()].forEach(s=>{if(s.pool&&!keep.has(s))dropSeg(s)});
 moved=new Set((st.moved||[]).filter(k=>byKey.has(k)));
 rot={};Object.entries(st.rot||{}).forEach(([k,d])=>{if(byKey.has(k)&&[90,180,270].includes(d))rot[k]=d});
 [...byKey.values()].forEach(s=>{if(s.kind==="photo")applyRot(s)});
 SEGS.forEach(s=>board.appendChild(s.tile));syncPool();layout();active=-1;render();}

// ---- pool UI: groups, filter chips, selection, add ----
const poolEl=$("pool"),chipsEl=$("chips"),sel=new Set(),ptiles=new Map();let filt="All";
const groups=[];POOL.forEach(p=>{let g=groups[groups.length-1];if(!g||g.name!==p.g){g={name:p.g,items:[]};groups.push(g)}g.items.push(p)});
groups.forEach(g=>{const sec=document.createElement("div");sec.className="pgroup";sec.dataset.g=g.name;
 sec.innerHTML='<h3>'+esc(g.name)+' <small></small></h3><div class="pgrid"></div>';const grid=sec.querySelector(".pgrid");
 g.items.forEach(p=>{const b=document.createElement("button");b.className="ptile";b.type="button";b.setAttribute("aria-pressed","false");
  b.setAttribute("aria-label","Select "+p.file);b.title=p.file;b.style.cssText=sprite(p);
  b.onclick=()=>{sel.has(p.key)?sel.delete(p.key):sel.add(p.key);b.setAttribute("aria-pressed",sel.has(p.key));updateSel()};
  ptiles.set(p.key,b);grid.appendChild(b)});
 g.sec=sec;poolEl.appendChild(sec)});
if(DATA.noPool)$("poolSection").hidden=true;
else if(!POOL.length)poolEl.innerHTML='<p class="empty">Every photo in the album is already in the video.</p>';
["All"].concat(groups.map(g=>g.name)).forEach(name=>{const c=document.createElement("button");c.className="chip";c.type="button";
 c.textContent=name;c.setAttribute("aria-pressed",name===filt);c.onclick=()=>{filt=name;
  [...chipsEl.children].forEach(x=>x.setAttribute("aria-pressed",x===c));groups.forEach(g=>g.sec.hidden=!(filt==="All"||filt===g.name))};
 chipsEl.appendChild(c)});
function syncPool(){let left=0;groups.forEach(g=>{let k=0;g.items.forEach(p=>{const u=byKey.has(p.key);ptiles.get(p.key).classList.toggle("used",u);if(u)sel.delete(p.key);else k++});
  g.sec.querySelector("small").textContent=k+" photos";g.sec.hidden=g.sec.hidden||false;left+=k});
 $("poolCount").textContent=left+" not in the video";updateSel()}
function suggest(p){if(p.g.indexOf("Old album")===0)return "ch:Starting a family";if(!p.dated)return null;
 return p.sk<"2017"?"ch:Family":p.sk<"2025"?"ch:Saba":"ch:Seventy"}
// Preselect a chapter only when every selected photo points to the same one; otherwise the
// viewer must choose (undated photos used to inherit the last chapter silently).
let picked="";
function updateSel(){const n=sel.size;$("selbar").hidden=!n;if(!n){picked="";return}
 $("smsg").innerHTML="<b>"+n+"</b> photo"+(n>1?"s":"")+" selected";
 const chs=SEGS.filter(s=>s.kind==="chapter");
 const sug=[...new Set([...sel].map(k=>suggest(poolBy.get(k))))];
 const want=picked||(sug.length===1&&sug[0]?sug[0]:"");
 $("chap").innerHTML='<option value="">Choose a chapter…</option>'+chs.map(s=>'<option value="'+esc(s.key)+'">'+esc(s.title)+'</option>').join("");
 $("chap").value=chs.some(s=>s.key===want)?want:"";$("sadd").disabled=!$("chap").value;}
$("chap").onchange=()=>{picked=$("chap").value;$("sadd").disabled=!picked};
$("sclear").onclick=()=>{sel.forEach(k=>ptiles.get(k).setAttribute("aria-pressed","false"));sel.clear();updateSel()};
$("sadd").onclick=()=>{const ch=$("chap").value;if(!ch)return;picked="";const items=[...sel].map(k=>poolBy.get(k)).sort((a,b)=>a.sk.localeCompare(b.sk));
 items.forEach(p=>{if(byKey.has(p.key))return;const s=makeSeg(poolSeg(p));
  const ci=SEGS.findIndex(x=>x.key===ch);let end=ci+1;while(end<SEGS.length&&SEGS[end].kind==="photo")end++;
  let pos=end;if(s.sk)for(let i=ci+1;i<end;i++){if(SEGS[i].sk&&SEGS[i].sk>s.sk){pos=i;break}}
  SEGS.splice(pos,0,s)});
 items.forEach(p=>ptiles.get(p.key).setAttribute("aria-pressed","false"));sel.clear();
 SEGS.forEach(s=>board.appendChild(s.tile));syncPool();layout();active=-1;render();persist();
 toast("Added "+items.length+" photo"+(items.length>1?"s":"")+" to "+byKey.get(ch).title)};
function unadd(s){SEGS=SEGS.filter(x=>x!==s);moved.delete(s.key);delete rot[s.key];dropSeg(s);syncPool();layout();active=-1;render();persist();toast("Sent back to unused photos")}
try{applyState(JSON.parse(localStorage.getItem(LS)))}catch(e){}
let dbDoc=null,writing=false,again=false,timer=0;
function setSync(kind){const el=$("sync");
 el.textContent=kind==="ok"?"✓ Edits saved · Claude can see them":kind==="local"?"Edits saved in this browser":kind==="error"?"Couldn't save to the shared store · saved in this browser":"Loading edits…";
 el.classList.toggle("ok",kind==="ok");}
async function flush(){try{localStorage.setItem(LS,JSON.stringify(snapshot()))}catch(e){}
 if(!dbDoc)return;if(writing){again=true;return}writing=true;
 try{await dbDoc.set(Object.assign(snapshot(),{updatedAt:new Date().toISOString()}));setSync("ok")}catch(e){setSync("error")}
 writing=false;if(again){again=false;flush()}}
function persist(){clearTimeout(timer);timer=setTimeout(flush,500)}
// save right away if the page is closed or reloaded within the half-second debounce
addEventListener("pagehide",()=>{if(timer){clearTimeout(timer);timer=0;flush()}});
(async()=>{const db=window.claude&&window.claude.use?await window.claude.use("db").catch(()=>null):null;
 if(!db){setSync("local");return}
 let doc;try{doc=db.doc("storyboard/edits")}catch(e){setSync("local");return}
 const slow=setTimeout(()=>setSync("error"),10000);
 doc.onSnapshot(snap=>{if(snap.metadata.hasPendingWrites)return;
  if(!snap.metadata.fromCache)clearTimeout(slow);
  dbDoc=doc;
  if(snap.exists){const d=snap.data(),mine=snapshot();
   if(JSON.stringify({removed:d.removed||[],order:d.order||null,moved:d.moved||[],rot:d.rot||{}})!==JSON.stringify(mine))applyState(d);
   setSync("ok");}
  else if(!snap.metadata.fromCache){const mine=snapshot();if(mine.removed.length||mine.order||Object.keys(mine.rot).length)flush();else setSync("ok")}
 },()=>{clearTimeout(slow);dbDoc=null;setSync("error")});})();

// ---- drag to reorder ----
if(window.Sortable)new Sortable(board,{animation:150,filter:".fixed,.x",preventOnFilter:false,draggable:".seg:not(.fixed)",
 ghostClass:"ghost-drop",chosenClass:"chosen",delay:150,delayOnTouchOnly:true,scroll:true,bubbleScroll:true,
 onMove:e=>!(e.related.dataset.key==="intro"&&!e.willInsertAfter)&&!(e.related.dataset.key==="outro"&&e.willInsertAfter),
 onEnd:e=>{if(e.oldIndex===e.newIndex)return;moved.add(e.item.dataset.key);
  SEGS=[...board.children].map(el=>byKey.get(el.dataset.key));layout();active=-1;render();persist();}});

function layout(){let acc=0;LIVE=[];
 SEGS.forEach(s=>{s.removed=s.kind==="photo"&&removed.has(s.key);s.tile.classList.toggle("removed",s.removed);
  s.tile.classList.toggle("moved",moved.has(s.key));
  const x=s.tile.querySelector(".x");if(x&&!s.pool){x.textContent=s.removed?"Restore":"✕";x.setAttribute("aria-label",(s.removed?"Restore photo ":"Remove photo ")+s.n)}
  if(s.removed){s.el.style.opacity=0;s.tile.querySelector(".st").textContent="removed";return}
  s.start=acc;acc+=s.dur-FADE;LIVE.push(s);s.tile.querySelector(".st").textContent=fmt(s.start);});
 TOTAL=acc+FADE;$("seek").max=TOTAL;if(t>TOTAL)t=TOTAL;
 const n=LIVE.filter(s=>s.kind==="photo").length;$("stN").textContent=n+" photos";$("stLen").textContent=fmt(TOTAL)+" long";
 const r=SEGS.filter(s=>s.removed).length,a=SEGS.filter(s=>s.pool).length,oc=orderChanged(),rt=Object.keys(rot).length;$("edits").hidden=!(r||oc||rt);
 $("emsg").innerHTML=(rt?"<b>"+rt+"</b> rotated · ":"")+(a?"<b>"+a+"</b> added · ":"")+(r?"<b>"+r+"</b> removed · ":"")+(oc&&!a?"<b>order changed</b> · ":"")+"now <b>"+n+"</b> photos, <b>"+fmt(TOTAL)+"</b>";}
function toggleRemove(s){removed.has(s.key)?removed.delete(s.key):removed.add(s.key);layout();active=-1;render();persist();}

// ---- player ----
function render(){LIVE.forEach((s,i)=>{const lt=t-s.start;
  if(lt<0||lt>=s.dur){s.el.style.opacity=0;return}
  s.el.style.opacity=i===0?1:Math.min(1,lt/FADE);s.el.style.zIndex=i;
  if(s.kind==="photo"){const m=MOVES[i%4],p=lt/s.dur,e=p<.5?2*p*p:1-Math.pow(-2*p+2,2)/2;
   const sc=m[0]+(m[3]-m[0])*e,x=(m[1]+(m[4]-m[1])*e)*1.5,y=(m[2]+(m[5]-m[2])*e)*1.5;
   s.el.querySelector(".kb").style.transform="scale("+sc+") translate("+x+"%,"+y+"%)";}
  else s.el.querySelector(".tcard").style.opacity=Math.min(1,(s.dur-lt)/0.66);});
 const cur=curIdx();
 if(cur!==active&&LIVE[cur]){SEGS.forEach(s=>s.tile.classList.remove("active"));active=cur;const s=LIVE[cur];s.tile.classList.add("active");
  $("now").textContent=s.pool?"Added photo · "+s.file+" (preview quality)":s.kind==="photo"?"Photo #"+s.n+" · "+s.file:(s.kind==="chapter"?"Chapter: ":"")+s.title;}
 $("seek").value=t;$("time").textContent=fmt(t)+" / "+fmt(TOTAL);}
function curIdx(){let c=0;LIVE.forEach((s,i)=>{if(t>=s.start)c=i});return c}
function loop(ts){if(!playing)return;t+=(ts-last)/1000;last=ts;if(t>=TOTAL){t=TOTAL;toggle(false)}render();requestAnimationFrame(loop)}
function toggle(on){playing=on??!playing;$("play").textContent=playing?"❚❚ Pause":"▶ Play";if(playing){if(t>=TOTAL)t=0;last=performance.now();requestAnimationFrame(loop)}}
function seek(v){t=Math.max(0,Math.min(TOTAL,v));render()}
// land just after the crossfade so the chosen scene is fully visible, not the one fading out
function show(s){const i=LIVE.indexOf(s);seek(i<=0?0:s.start+FADE+0.05)}
function toast(m){const e=$("toast");e.textContent=m;e.classList.add("on");setTimeout(()=>e.classList.remove("on"),2000)}
$("play").onclick=()=>toggle();
$("seek").oninput=e=>seek(+e.target.value);
$("prev").onclick=()=>show(LIVE[Math.max(0,curIdx()-1)]);
$("next").onclick=()=>show(LIVE[Math.min(LIVE.length-1,curIdx()+1)]);
let armed=0;
$("reset").onclick=()=>{const b=$("reset");
 if(!armed){b.textContent="Tap again to undo all";b.classList.add("warn");armed=setTimeout(()=>{armed=0;b.textContent="Undo all edits";b.classList.remove("warn")},3000);return}
 clearTimeout(armed);armed=0;b.textContent="Undo all edits";b.classList.remove("warn");
 removed.clear();moved.clear();rot={};applyState(null);persist();toast("All edits undone");};
function listText(){const r=SEGS.filter(s=>s.removed),L=[];
 const rs=SEGS.filter(s=>rot[s.key]&&!s.removed);
 if(rs.length)L.push("Rotate these "+rs.length+" photos (degrees clockwise):\n"+rs.map(s=>(s.pool?"+"+s.key:"#"+s.n+" "+s.orig)+" "+rot[s.key]).join("\n"));
 if(r.length)L.push("Remove these "+r.length+" photos:\n"+r.map(s=>"#"+s.n+" "+s.orig).join("\n"));
 if(orderChanged()){const lines=[];let cur=null;
  SEGS.forEach(s=>{if(s.kind==="chapter"){cur={t:s.title,n:[]};lines.push(cur)}else if(s.kind==="photo"&&!s.removed){if(!cur){cur={t:"(before first chapter)",n:[]};lines.push(cur)}cur.n.push(s.pool?"+"+s.key:s.n)}});
  L.push("New order (photo numbers per chapter; +path = photo added from unused):\n"+lines.map(c=>c.t+": "+c.n.join(", ")).join("\n"));}
 return L.join("\n\n")||"No changes";}
$("copy").onclick=()=>{const txt=listText();
 (navigator.clipboard?navigator.clipboard.writeText(txt):Promise.reject()).then(()=>toast("Copied. Paste it to Claude"),()=>{const ta=document.createElement("textarea");ta.value=txt;document.body.appendChild(ta);ta.select();try{document.execCommand("copy");toast("Copied. Paste it to Claude")}catch(e){toast("Select and copy the text")}ta.remove()});};
document.addEventListener("keydown",e=>{if(/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))return;if(e.code==="Space"&&e.target===document.body){e.preventDefault();toggle()}if(e.code==="ArrowRight")$("next").click();if(e.code==="ArrowLeft")$("prev").click()});
syncPool();layout();render();
`;

const data = { fade: C.fade, photo: C.photo, segs, pool, sheets, noPool: NOPOOL };
await fs.mkdir(OUT, { recursive: true });
if (ARTIFACT) {
  await fs.writeFile(path.join(OUT, "segs.json"), JSON.stringify(data));
  const page = `${head}
${bodyHtml}
<script src="https://cdnjs.cloudflare.com/ajax/libs/Sortable/1.15.2/Sortable.min.js"></script>
<script>
fetch("segs.json").then(r=>r.json()).then(DATA=>{${appJs}}).catch(()=>{document.getElementById("now").textContent="Couldn't load the storyboard data. Reload the page to try again."});
</script>`;
  await fs.writeFile(path.join(OUT, "index.html"), page);
  const imgs = (await fs.readdir(path.join(OUT, "img"))).length;
  console.log(`Wrote out/artifact/ (index.html, segs.json, ${imgs} images; ${n} photos, ${fmt(total)})`);
} else {
  const sortableJs = await fs.readFile(path.join(ROOT, "node_modules/sortablejs/Sortable.min.js"), "utf8");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
${head}</head><body>
${bodyHtml}
<script>${sortableJs}</script>
<script>const DATA=${JSON.stringify(data).replace(/</g, "\\u003c")};
${appJs}</script></body></html>`;
  await fs.writeFile(path.join(OUT, "storyboard.html"), html);
  console.log(`Wrote out/storyboard.html (${(html.length / 1e6).toFixed(1)} MB, ${n} photos, ${fmt(total)})`);
}
