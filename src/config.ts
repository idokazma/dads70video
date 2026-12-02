// Edit these to personalise the video.
export const config = {
  fps: 30,
  width: 1920,
  height: 1080,

  introTitle: "Happy 70th Birthday",
  introSubtitle: "Dad",
  outroTitle: "70 years. We love you.",
  outroSubtitle: "Happy birthday, Dad",

  introSeconds: 5,
  outroSeconds: 6,
  chapterSeconds: 3,
  secondsPerPhoto: 3.5,
  transitionSeconds: 0.8,

  // Soundtrack: the four songs trimmed and joined (built from music/*.m4a; see README).
  music: "soundtrack.mp3" as string | null,
  musicVolume: 0.9,
  // When set, photo timing is fitted to the music instead of using secondsPerPhoto:
  // everything before `alignChapter` fills the first song exactly (so the second song
  // starts as that chapter card appears), and the rest fills the remaining songs, ending
  // with the music. Recomputed automatically from the photo list.
  musicFit: {
    totalSeconds: 837.6, // whole soundtrack
    firstSongSeconds: 143.84, // Time in a Bottle (trimmed)
    alignChapter: "Starting a family", // Sir Duke starts here
  } as { totalSeconds: number; firstSongSeconds: number; alignChapter: string } | null,

  accent: "#f2c46d", // warm gold
  background: "#14110d",
};
