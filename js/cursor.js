// Arrow cursor: the tip sits on the mouse and does the moving,
// the tail is dragged behind it like a rod on a string.
(function () {
  const el = document.getElementById('cursor');
  const LENGTH = 22; // tip-to-tail length, matches the SVG arrow

  let tailX = 0, tailY = 0, started = false;

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') {
      el.style.visibility = 'hidden';
      return;
    }

    const tipX = e.clientX, tipY = e.clientY;

    if (!started) {
      // First appearance: point straight up
      tailX = tipX;
      tailY = tipY + LENGTH;
      started = true;
    }

    // Pull the tail toward the tip, keeping a fixed length
    const dx = tipX - tailX, dy = tipY - tailY;
    const dist = Math.hypot(dx, dy) || 1;
    tailX = tipX - (dx / dist) * LENGTH;
    tailY = tipY - (dy / dist) * LENGTH;

    const angle = Math.atan2(tipY - tailY, tipX - tailX);
    el.style.transform = `translate(${tipX}px, ${tipY}px) rotate(${angle}rad)`;
    el.style.visibility = 'visible';
  });

  document.documentElement.addEventListener('mouseleave', () => {
    el.style.visibility = 'hidden';
  });
})();
