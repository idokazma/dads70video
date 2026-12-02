import { AbsoluteFill, Audio, Sequence, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { loadFont } from "@remotion/fonts";
import { config } from "./config";
import { STORY } from "./photos";
import { PhotoSlide } from "./PhotoSlide";
import { TitleCard } from "./TitleCard";

// Fonts are bundled in public/fonts so rendering works offline.
loadFont({ family: "Playfair Display", url: staticFile("fonts/PlayfairDisplay.woff2"), weight: "400 900" });
loadFont({ family: "Montserrat", url: staticFile("fonts/Montserrat-500.woff2"), weight: "500" });

const f = (s: number) => Math.round(s * config.fps);

// Per-photo durations in frames. With config.musicFit, photos before the align chapter share
// exactly the first song, and the rest share the remaining music (spread evenly, a frame at a time).
// Segment i starts at sum(frames before it) - i * overlap.
export const photoFrames = (): number[] => {
  const n = STORY.filter((s) => s.kind === "photo").length;
  const m = config.musicFit;
  if (!m) return Array(n).fill(f(config.secondsPerPhoto));
  const fade = f(config.transitionSeconds), intro = f(config.introSeconds), ch = f(config.chapterSeconds), outro = f(config.outroSeconds);
  const k = STORY.findIndex((s) => s.kind === "chapter" && s.title === m.alignChapter);
  if (k < 0) throw new Error(`musicFit.alignChapter "${m.alignChapter}" is not a chapter in story.json`);
  const before = STORY.slice(0, k), p1 = before.filter((s) => s.kind === "photo").length, c1 = before.length - p1;
  const p2 = n - p1, c2 = STORY.length - k - p2, segs = STORY.length + 2;
  // align card (segment index k+1) starts when the first song ends
  const sumA = f(m.firstSongSeconds) - intro - c1 * ch + (k + 1) * fade;
  // whole video ends with the music
  const sumB = f(m.totalSeconds) + (segs - 1) * fade - intro - outro - (c1 + c2) * ch - sumA;
  const spread = (total: number, count: number) => Array.from({ length: count }, (_, i) => Math.floor((total * (i + 1)) / count) - Math.floor((total * i) / count));
  const out = [...spread(sumA, p1), ...spread(sumB, p2)];
  if (out.some((x) => x < 2 * fade + 15)) throw new Error("musicFit: too many photos for the music, photos would flash by");
  return out;
};

// Every segment overlaps the next by transitionSeconds and crossfades.
// (Flat <Sequence>s rather than <TransitionSeries>, which nests per transition
// and overflows the stack with hundreds of photos.)
const segments = () => {
  const pf = photoFrames();
  let pi = 0;
  return [
    { key: "intro", frames: f(config.introSeconds), el: <TitleCard big="70" title={config.introTitle} subtitle={config.introSubtitle} /> },
    ...STORY.map((item, i) =>
      item.kind === "chapter"
        ? { key: `ch${i}`, frames: f(config.chapterSeconds), el: <TitleCard title={item.title} subtitle={item.sub} small /> }
        : { key: item.photo.src, frames: pf[pi++], el: <PhotoSlide photo={item.photo} index={i} /> },
    ),
    { key: "outro", frames: f(config.outroSeconds), el: <TitleCard title={config.outroTitle} subtitle={config.outroSubtitle} /> },
  ];
};

export const totalFrames = () => {
  const segs = segments();
  return segs.reduce((a, s) => a + s.frames, 0) - (segs.length - 1) * f(config.transitionSeconds);
};

const FadeIn: React.FC<{ frames: number; children: React.ReactNode }> = ({ frames, children }) => {
  const frame = useCurrentFrame();
  return <AbsoluteFill style={{ opacity: frames ? interpolate(frame, [0, frames], [0, 1], { extrapolateRight: "clamp" }) : 1 }}>{children}</AbsoluteFill>;
};

export const Birthday: React.FC = () => {
  const { durationInFrames } = useVideoConfig();
  const overlap = f(config.transitionSeconds);
  let from = 0;
  const seqs = segments().map((s, i) => {
    const start = from;
    from += s.frames - overlap;
    return (
      <Sequence key={s.key} from={start} durationInFrames={s.frames} premountFor={30}>
        <FadeIn frames={i === 0 ? 0 : overlap}>{s.el}</FadeIn>
      </Sequence>
    );
  });

  return (
    <AbsoluteFill style={{ backgroundColor: config.background }}>
      {seqs}
      {config.music && (
        <Audio
          src={staticFile(config.music)}
          volume={(fr) =>
            config.musicVolume *
            // short fade in; the last song ends on its own, so only a gentle 1.5 s fade at the very end
            interpolate(fr, [0, 9, durationInFrames - 45, durationInFrames], [0, 1, 1, 0], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            })
          }
        />
      )}
    </AbsoluteFill>
  );
};
