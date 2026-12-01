// A small position-based cloth lying on a table.
// The pinch drags the cloth; the table's friction holds the rest in place,
// so squeezed cloth can only escape upward, which is what forms the folds.
(function () {
  const ITERATIONS = 6;
  const GRAVITY = 0.06;
  const TABLE_MOBILITY = 0.25;      // how easily a node lying on the table slides (1 = freely)
  const STICK = 0.6;                // static friction: smaller nudges (px) don't move flat cloth
  const SLIDE = 0.3;                // kinetic friction (px per step)
  const STIFFNESS = [1, 0.5, 0.35]; // stretch, shear, bend
  const MAX_PULL = 450;             // past this the cloth slips instead of stretching further
  const MAX_LIFT = 6;               // the pinch lifts the cloth slightly
  const DRAG_LAYER = 0.9;          // dragged cloth sits on top of cloth it slides over

  let S = 16, M = 16, cols = 0, rows = 0, n = 0;
  let rx, ry, rough, px, py, pz, ox, oy, oz, free;
  let pos, nrm, uv, crease, layer;
  let ca, cb, crest, ckind, ccount = 0;
  let box = null;
  let pins = []; // [node, weight, node, weight, ...]
  let pullX = 0, pullY = 0, lift = 0;
  let held = false, active = false;
  let dirtyFrom = -1, dirtyTo = -1;

  function build(width, height) {
    S = Math.max(16, Math.ceil(Math.sqrt((width * height) / 45000))); // grid spacing
    M = S; // the cloth extends past the screen so its edges never show
    cols = Math.ceil((width + 2 * M) / S) + 1;
    rows = Math.ceil((height + 2 * M) / S) + 1;
    n = cols * rows;

    rx = new Float32Array(n); ry = new Float32Array(n); rough = new Float32Array(n);
    px = new Float32Array(n); py = new Float32Array(n); pz = new Float32Array(n);
    ox = new Float32Array(n); oy = new Float32Array(n); oz = new Float32Array(n);
    free = new Uint8Array(n);
    pos = new Float32Array(n * 2); nrm = new Float32Array(n * 3); uv = new Float32Array(n * 2);
    crease = new Float32Array(n);
    layer = new Float32Array(n);
    ca = new Int32Array(n * 6); cb = new Int32Array(n * 6);
    crest = new Float32Array(n * 6); ckind = new Uint8Array(n * 6);

    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        rx[k] = -M + i * S;
        ry[k] = -M + j * S;
        rough[k] = Math.random() * 0.25; // the table's tiny unevenness lets cloth buckle
        uv[2 * k] = (rx[k] + M) / (width + 2 * M);
        uv[2 * k + 1] = (ry[k] + M) / (height + 2 * M);
      }
    }

    box = { i0: 0, i1: cols - 1, j0: 0, j1: rows - 1 };
    resetBox();
    box = null;
    pins = [];
    held = false;
    active = false;
  }

  function markDirty(j0, j1) {
    const a = j0 * cols, b = (j1 + 1) * cols;
    dirtyFrom = dirtyFrom < 0 ? a : Math.min(dirtyFrom, a);
    dirtyTo = Math.max(dirtyTo, b);
  }

  function resetBox() {
    const { i0, i1, j0, j1 } = box;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * cols + i;
        px[k] = ox[k] = rx[k];
        py[k] = oy[k] = ry[k];
        pz[k] = oz[k] = rough[k];
        pos[2 * k] = rx[k];
        pos[2 * k + 1] = ry[k];
        nrm[3 * k] = 0; nrm[3 * k + 1] = 0; nrm[3 * k + 2] = 1;
        crease[k] = 0;
        layer[k] = 0;
      }
    }
    markDirty(j0, j1);
  }

  function buildConstraints() {
    const { i0, i1, j0, j1 } = box;
    ccount = 0;
    const add = (a, b, kind) => {
      ca[ccount] = a;
      cb[ccount] = b;
      crest[ccount] = Math.hypot(rx[b] - rx[a], ry[b] - ry[a]);
      ckind[ccount] = kind;
      ccount++;
    };
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * cols + i;
        if (i + 1 <= i1) add(k, k + 1, 0);
        if (j + 1 <= j1) add(k, k + cols, 0);
        if (i + 1 <= i1 && j + 1 <= j1) {
          add(k, k + cols + 1, 1);
          add(k + 1, k + cols, 1);
        }
        if (i + 2 <= i1) add(k, k + 2, 2);
        if (j + 2 <= j1) add(k, k + 2 * cols, 2);
      }
    }
  }

  // Pinch the cloth at (x, y), in sheet coordinates
  function start(x, y) {
    const reach = Math.ceil((MAX_PULL + 200) / S); // pull distance + room for folds around it
    const ci = Math.round((x + M) / S), cj = Math.round((y + M) / S);
    let b = {
      i0: Math.max(0, ci - reach), i1: Math.min(cols - 1, ci + reach),
      j0: Math.max(0, cj - reach), j1: Math.min(rows - 1, cj + reach),
    };
    if (active && box) {
      // Still settling from the last drag: keep simulating that area too
      b = {
        i0: Math.min(b.i0, box.i0), i1: Math.max(b.i1, box.i1),
        j0: Math.min(b.j0, box.j0), j1: Math.max(b.j1, box.j1),
      };
    }
    box = b;

    free.fill(0);
    for (let j = b.j0 + 1; j < b.j1; j++) {
      for (let i = b.i0 + 1; i < b.i1; i++) free[j * cols + i] = 1;
    }

    pins = [];
    const R = 1.6 * S;
    for (let j = b.j0 + 1; j < b.j1; j++) {
      for (let i = b.i0 + 1; i < b.i1; i++) {
        const k = j * cols + i;
        const d = Math.hypot(rx[k] - x, ry[k] - y);
        if (d < R) {
          const t = 1 - d / R;
          pins.push(k, t * t * (3 - 2 * t));
          free[k] = 0;
        }
      }
    }

    buildConstraints();
    pullX = pullY = lift = 0;
    held = true;
    active = true;
  }

  // How far the pinch has been pulled from where it was grabbed
  function pull(dx, dy) {
    if (!held) return;
    const len = Math.hypot(dx, dy);
    const k = len > MAX_PULL ? MAX_PULL / len : 1;
    pullX = dx * k;
    pullY = dy * k;
    lift = Math.min(MAX_LIFT, len * 0.2);
  }

  function release() {
    if (!held) return;
    held = false;
    for (let p = 0; p < pins.length; p += 2) free[pins[p]] = 1;
    pins = [];
  }

  function reset() {
    if (box) resetBox();
    box = null;
    pins = [];
    held = false;
    active = false;
  }

  function step() {
    if (!active) return;
    const { i0, i1, j0, j1 } = box;

    // Near the click point, or once let go, the table pulls the cloth back flat
    let t = Math.min(1, Math.hypot(pullX, pullY) / 40);
    t = held ? t * t * (3 - 2 * t) : 0;
    const anchor = 0.08 - 0.075 * t;
    const stick = STICK * t, slide = SLIDE * t;

    // 1. Move (Verlet) with gravity, damping and the table's grip
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * cols + i;
        if (!free[k]) continue;
        const damp = pz[k] - rough[k] < 0.5 ? 0.6 : 0.95;
        const vx = (px[k] - ox[k]) * damp;
        const vy = (py[k] - oy[k]) * damp;
        const vz = (pz[k] - oz[k]) * 0.9 - GRAVITY;
        ox[k] = px[k]; oy[k] = py[k]; oz[k] = pz[k];
        px[k] += vx + (rx[k] - px[k]) * anchor;
        py[k] += vy + (ry[k] - py[k]) * anchor;
        pz[k] = Math.max(rough[k], pz[k] + vz);
      }
    }

    // 2. The pinched spot follows the pull
    for (let p = 0; p < pins.length; p += 2) {
      const k = pins[p], w = pins[p + 1];
      px[k] = ox[k] = rx[k] + pullX * w;
      py[k] = oy[k] = ry[k] + pullY * w;
      pz[k] = oz[k] = rough[k] + lift * w;
    }

    // 3. Keep the threads at their length. Cloth on the table resists sliding,
    //    so compression gets pushed upward into folds.
    for (let it = 0; it < ITERATIONS; it++) {
      for (let c = 0; c < ccount; c++) {
        const a = ca[c], b = cb[c];
        const fa = free[a], fb = free[b];
        if (!fa && !fb) continue;

        let dx = px[b] - px[a], dy = py[b] - py[a], dz = pz[b] - pz[a];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const kind = ckind[c];
        const C = d - crest[c];
        if (d < 1e-6 || (kind === 2 && C > 0)) continue; // bending only resists squeezing
        dx /= d; dy /= d; dz /= d;

        const wa = fa ? (pz[a] - rough[a] < 0.5 ? TABLE_MOBILITY : 1) : 0;
        const wb = fb ? (pz[b] - rough[b] < 0.5 ? TABLE_MOBILITY : 1) : 0;
        const den = (wa + wb) * (dx * dx + dy * dy) + (fa + fb) * dz * dz;
        if (den < 1e-9) continue;
        const l = (STIFFNESS[kind] * C) / den;

        if (fa) {
          px[a] += wa * dx * l;
          py[a] += wa * dy * l;
          pz[a] = Math.max(rough[a], pz[a] + dz * l);
        }
        if (fb) {
          px[b] -= wb * dx * l;
          py[b] -= wb * dy * l;
          pz[b] = Math.max(rough[b], pz[b] - dz * l);
        }
      }
    }

    // 4. Table friction: small nudges don't slide cloth that's lying flat
    if (stick > 0) {
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const k = j * cols + i;
          if (!free[k] || pz[k] - rough[k] >= 0.5) continue;
          const dx = px[k] - ox[k], dy = py[k] - oy[k];
          const d = Math.hypot(dx, dy);
          if (d < stick) {
            px[k] = ox[k];
            py[k] = oy[k];
          } else {
            const f = 1 - slide / d;
            px[k] = ox[k] + dx * f;
            py[k] = oy[k] + dy * f;
          }
        }
      }
    }

    // 5. Fabric stiffness: soften tiny wrinkles into proper folds
    for (let j = j0 + 1; j < j1; j++) {
      for (let i = i0 + 1; i < i1; i++) {
        const k = j * cols + i;
        if (!free[k]) continue;
        const avg = (pz[k - 1] + pz[k + 1] + pz[k - cols] + pz[k + cols]) * 0.25;
        pz[k] = Math.max(rough[k], pz[k] + (avg - pz[k]) * 0.12);
      }
    }

    // 6. Positions, normals, crease depth and layering for the renderer
    let maxDev = 0;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * cols + i;
        pos[2 * k] = px[k];
        pos[2 * k + 1] = py[k];

        const kl = i > 0 ? k - 1 : k, kr = i < cols - 1 ? k + 1 : k;
        const ku = j > 0 ? k - cols : k, kd = j < rows - 1 ? k + cols : k;
        const tx = px[kr] - px[kl], ty = py[kr] - py[kl], tz = pz[kr] - pz[kl];
        const bx = px[kd] - px[ku], by = py[kd] - py[ku], bz = pz[kd] - pz[ku];
        let nx = ty * bz - tz * by, ny = tz * bx - tx * bz, nz = tx * by - ty * bx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nrm[3 * k] = nx / nl;
        nrm[3 * k + 1] = ny / nl;
        nrm[3 * k + 2] = nz / nl;

        // Positive where this point sits lower than its neighbours: the bottom of a crease
        crease[k] = (pz[kl] + pz[kr] + pz[ku] + pz[kd]) * 0.25 - pz[k];

        // What's on top when cloth overlaps: raised cloth, then cloth dragged further
        const moved = Math.hypot(px[k] - rx[k], py[k] - ry[k]);
        layer[k] = (pz[k] - rough[k]) + moved * DRAG_LAYER;

        const dev = Math.abs(px[k] - rx[k]) + Math.abs(py[k] - ry[k]) + (pz[k] - rough[k]);
        if (dev > maxDev) maxDev = dev;
      }
    }
    markDirty(j0, j1);

    // Settled: snap exactly flat and stop simulating
    if (!held && maxDev < 0.05) reset();
  }

  function takeDirty() {
    if (dirtyFrom < 0) return null;
    const range = [dirtyFrom, dirtyTo];
    dirtyFrom = dirtyTo = -1;
    return range;
  }

  window.App = window.App || {};
  window.App.cloth = {
    build, start, pull, release, reset, step, takeDirty,
    mesh: () => ({ pos, nrm, uv, crease, layer, cols, rows, margin: M }),
    bottom: () => -M + (rows - 1) * S, // bottom edge of the cloth at rest
  };
})();
