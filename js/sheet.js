// Interaction with the cloth:
//   covered → distance from the click point sets how visible the folds are →
//   LIFT_UP above the click point starts lifting → lift far enough and it slides away.
//   Moving back toward the click point calms everything down.
//   hidden  → drag down to pull it back (no folds).
(function () {
  const cloth = window.App.cloth;
  const view = window.App.clothView;
  const audio = window.App.audio;

  // Thresholds (distance of the cursor from the click point)
  const CREASE_START = 20;  // → faint folds
  const CREASE_MORE = 180;  // → stronger folds
  const LIFT_UP = 450;      // px above the click point → full folds + lifting begins
  const revealDistance = () => window.innerHeight * 0.40; // lift/pull needed to complete

  const STAGE_AMOUNT = [0, 0.35, 0.65, 1];
  const hiddenOffset = () => -(cloth.bottom() + 80); // cloth and its shadow fully off-screen

  let mode = 'covered'; // 'covered' | 'hidden' | 'animating'
  let offset = 0;       // vertical position of the whole cloth in px
  let drag = null;
  let tween = null;
  let amount = 0, targetAmount = 0;

  window.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || mode === 'animating') return;
    try { e.target.setPointerCapture(e.pointerId); } catch (_) {}

    drag = { startX: e.clientX, startY: e.clientY };

    if (mode === 'covered') {
      // Room above the click: lifting starts within the top half of it, finishing uses the rest
      drag.liftUp = Math.min(LIFT_UP, e.clientY * 0.5);
      drag.reveal = Math.max(40, Math.min(revealDistance(), e.clientY - drag.liftUp - 10));
      cloth.start(e.clientX, e.clientY);
    } else {
      // Room below the click for pulling the sheet back down
      drag.reveal = Math.max(40, Math.min(revealDistance(), window.innerHeight - e.clientY - 10));
    }

    audio.grab(mode);
  });

  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (mode === 'covered') dragCovered(e.clientX, e.clientY);
    else if (mode === 'hidden') dragHidden(e.clientY);
  });

  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);

  function dragCovered(x, y) {
    const dx = x - drag.startX, dy = y - drag.startY;
    const dist = Math.hypot(dx, dy);
    const up = drag.startY - y;

    let stage = dist >= CREASE_MORE ? 2 : dist >= CREASE_START ? 1 : 0;
    if (up >= drag.liftUp) stage = 3;
    targetAmount = STAGE_AMOUNT[stage];

    // Above the lift line the cloth follows the cursor; below it, it rests in place
    offset = Math.min(0, y - (drag.startY - drag.liftUp));
    if (-offset >= drag.reveal) {
      animateTo(hiddenOffset(), 'hidden');
      return;
    }

    // Pull the pinched spot (in the cloth's own coordinates)
    cloth.pull(dx, y - offset - drag.startY);
  }

  function dragHidden(y) {
    const pulled = Math.max(0, y - drag.startY);
    offset = pulled > 0 ? Math.min(0, -cloth.bottom() + pulled) : hiddenOffset();
    if (pulled >= drag.reveal) animateTo(0, 'covered');
  }

  function release() {
    if (!drag) return;
    drag = null;
    targetAmount = 0;
    cloth.release();
    audio.letGo();

    // Not far enough: snap back to where it was
    if (mode === 'covered' && offset !== 0) animateTo(0, 'covered');
    else if (mode === 'hidden' && offset !== hiddenOffset()) animateTo(hiddenOffset(), 'hidden');
  }

  function animateTo(target, endMode) {
    drag = null;
    targetAmount = 0;
    cloth.release();
    audio.letGo();
    tween = { from: offset, to: target, start: performance.now(), dur: 550, endMode, fromMode: mode };
    mode = 'animating';
  }

  function frame(now) {
    if (tween) {
      const t = Math.min(1, (now - tween.start) / tween.dur);
      const ease = 1 - Math.pow(1 - t, 3);
      offset = tween.from + (tween.to - tween.from) * ease;
      if (t === 1) {
        const finished = tween;
        mode = finished.endMode;
        tween = null;
        if (mode === 'hidden') cloth.reset(); // lies flat again, ready to be pulled back
        if (finished.endMode === 'covered' && finished.fromMode === 'hidden') audio.covered();
      }
    }

    // Fold visibility eases between stages, both up and back down
    amount += (targetAmount - amount) * 0.18;
    if (Math.abs(targetAmount - amount) < 0.001) amount = targetAmount;

    cloth.step();
    view.draw(offset, amount);

    // How much of the picture is showing drives the music volume
    audio.setLevel(Math.min(1, Math.max(0, -offset / window.innerHeight)));

    requestAnimationFrame(frame);
  }

  window.addEventListener('resize', () => {
    if (mode === 'hidden') offset = hiddenOffset();
  });

  requestAnimationFrame(frame);
})();
