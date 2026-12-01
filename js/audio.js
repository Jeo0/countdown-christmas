// Music while the picture is revealed, plus a sound when it gets covered again.
(function () {
  // Add or rename files freely; any number works
  const SONGS = [
    'audio/colorsofthewind.mp3',
    'audio/santatellme.mp3',
    'audio/itsyou.mp3',
    'audio/dinofrog.mp3',
    'audio/capturedsanta.mp3',
    'audio/faster.mp3',
    'audio/samenote.mp3',
    'audio/slippingthroughmyfingers.mp3',
  ];
  const COVER_SOUNDS = [
    'audio/sfx_badword.mp3',
    'audio/sfx_2fakyu.mp3',
    'audio/sfx_2fart.mp3',
  ];

  const MAX_VOLUME = 0.5;   // song volume when the picture is fully revealed
  const COVER_VOLUME = 0.3; // volume of the covering sound

  const load = (src) => {
    const a = new Audio(src);
    a.preload = 'auto';
    return a;
  };
  const songs = SONGS.map(load);
  const covers = COVER_SOUNDS.map(load);
  songs.forEach((s) => { s.loop = true; });

  // Random pick that avoids repeating the previous one
  function pick(list, previous) {
    if (list.length <= 1) return list[0] || null;
    let choice;
    do { choice = list[Math.floor(Math.random() * list.length)]; } while (choice === previous);
    return choice;
  }

  let song = null, lastSong = null;
  let fresh = true;     // song not heard yet: start it from the top when lifting begins
  let grabbing = false;
  let nextCover = null, lastCover = null, playingCover = null;
  const unlocked = new Set();

  // Pointer pressed. Browsers only allow sound that starts from a user action,
  // so the next sound is quietly started (or unlocked) right here.
  function grab(mode) {
    grabbing = true;

    if (mode === 'covered') {
      if (!song) {
        song = pick(songs, lastSong);
        fresh = true;
      }
      if (song && fresh && song.paused) {
        song.volume = 0;
        song.play().catch(() => {});
      }
    } else if (mode === 'hidden') {
      nextCover = pick(covers, lastCover);
      const c = nextCover;
      if (c && !unlocked.has(c)) {
        c.volume = 0;
        c.play()
          .then(() => {
            unlocked.add(c);
            if (c !== playingCover) { c.pause(); c.currentTime = 0; }
          })
          .catch(() => {});
      }
    }
  }

  function letGo() {
    grabbing = false;
  }

  // Called every frame with how much of the picture is showing (0..1)
  function setLevel(level) {
    if (!song) return;
    const audible = level > 0.001;

    if (audible && fresh) {
      song.currentTime = 0; // the lift just began: start from the beginning
      fresh = false;
    }
    song.volume = Math.min(1, MAX_VOLUME * level);

    if (audible && song.paused) song.play().catch(() => {});
    else if (!audible && !grabbing && !song.paused) song.pause(); // lift cancelled
  }

  // The sheet finished covering the picture again
  function covered() {
    if (song) {
      song.pause();
      song.currentTime = 0;
      lastSong = song;
      song = null;
    }

    const c = nextCover || pick(covers, lastCover);
    nextCover = null;
    if (!c) return;
    lastCover = c;
    playingCover = c;
    c.currentTime = 0;
    c.volume = COVER_VOLUME;
    c.play().catch(() => {});
    c.onended = () => { if (playingCover === c) playingCover = null; };
  }

  window.App = window.App || {};
  window.App.audio = { grab, letGo, setLevel, covered };
})();
