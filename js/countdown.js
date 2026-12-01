// Counts down to midnight (local time) on December 25, 2026.
(function () {
  const el = document.getElementById('countdown');
  const target = new Date(2026, 11, 25, 0, 0, 0); // month is 0-based: 11 = December
  const pad = (n) => String(n).padStart(2, '0');

  function tick() {
    const ms = target - Date.now();

    if (ms <= 0) {
      el.textContent = 'countdown till christmas🎄🔔🎁☃️!!! 0d 00h 00m 00s';
      return;
    }

    const total = Math.ceil(ms / 1000);
    const d = Math.floor(total / 86400);
    const h = Math.floor((total % 86400) / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;

    el.textContent = `${d}d ${pad(h)}h ${pad(m)}m ${pad(s)}s`;

    // Re-align to the next full second so it never drifts
    setTimeout(tick, 1000 - (Date.now() % 1000));
  }

  tick();
})();
