#!/usr/bin/env bash
# Builds public/soundtrack.mp3 from the four songs in music/: trims the silence at each
# song's edges (measured with ffmpeg silencedetect) and joins them back to back.
# If you change a trim, update musicFit in src/config.ts (firstSongSeconds = song 1 length,
# totalSeconds = whole soundtrack) so the photo timing stays fitted to the music.
set -euo pipefail
cd "$(dirname "$0")/.."
ffmpeg -loglevel error -y \
  -i "music/Jim-Croce-Time-In-A-Bottle.m4a" \
  -i "music/Stevie-Wonder-Sir-Duke.m4a" \
  -i "music/Bon-Jovi-It-s-My-Life-Lyrics.m4a" \
  -i "music/Your-Song.m4a" \
  -filter_complex "\
[0:a]atrim=0:143.84,asetpts=PTS-STARTPTS,afade=t=out:st=143.44:d=0.4[a0];\
[1:a]atrim=3.75:235.86,asetpts=PTS-STARTPTS,afade=t=in:d=0.15,afade=t=out:st=231.71:d=0.4[a1];\
[2:a]atrim=0:223.39,asetpts=PTS-STARTPTS,afade=t=out:st=222.99:d=0.4[a2];\
[3:a]atrim=1.0:239.29,asetpts=PTS-STARTPTS,afade=t=in:d=0.15[a3];\
[a0][a1][a2][a3]concat=n=4:v=0:a=1,aresample=48000[out]" \
  -map "[out]" -c:a libmp3lame -b:a 192k public/soundtrack.mp3
ffprobe -v error -show_entries format=duration -of csv=p=0 public/soundtrack.mp3
