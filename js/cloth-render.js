// Draws the simulated cloth (white sheet + its text) with WebGL, lit from the
// upper left, plus the soft shadow it casts on the picture when lifted.
(function () {
  const sim = window.App.cloth;
  const canvas = document.getElementById('cloth');
  const sheetEl = document.getElementById('sheet');
  const countdown = document.getElementById('countdown');
  const gl = canvas.getContext('webgl', {
    alpha: true, premultipliedAlpha: true, antialias: true, depth: true,
  });

  // How strongly the folds read
  const RELIEF = 1.8;   // exaggerates fold slopes (1 = physically accurate)
  const CREASE = 0.08;  // darkness added per px of crease depth
  const SHADOW_COLOR = [0.42, 0.44, 0.52]; // darkest shade of the cloth

  if (!gl) {
    // No WebGL: plain sheet without folds
    canvas.style.display = 'none';
    sheetEl.style.visibility = 'visible';
    const build = () => sim.build(window.innerWidth, window.innerHeight);
    build();
    window.addEventListener('resize', build);
    window.App.clothView = {
      draw(offset) { sheetEl.style.transform = `translateY(${offset}px)`; },
    };
    return;
  }

  const CLOTH_VS = `
    attribute vec2 a_pos;
    attribute vec2 a_uv;
    attribute vec3 a_nrm;
    attribute float a_crease;
    attribute float a_layer;
    uniform vec2 u_view;
    uniform float u_offset;
    varying vec2 v_uv;
    varying vec3 v_nrm;
    varying float v_crease;
    void main() {
      vec2 p = vec2(a_pos.x, a_pos.y + u_offset);
      float depth = -clamp(a_layer / 200.0, 0.0, 0.99); // higher layer = nearer = drawn on top
      gl_Position = vec4(p.x / u_view.x * 2.0 - 1.0, 1.0 - p.y / u_view.y * 2.0, depth, 1.0);
      v_uv = a_uv;
      v_nrm = a_nrm;
      v_crease = a_crease;
    }
  `;

  const CLOTH_FS = `
    precision mediump float;
    uniform sampler2D u_tex;
    uniform vec3 u_light;
    uniform float u_amount;
    uniform float u_relief;
    uniform float u_crease;
    uniform vec3 u_shadow;
    varying vec2 v_uv;
    varying vec3 v_nrm;
    varying float v_crease;
    void main() {
      vec3 n = normalize(v_nrm);
      n = normalize(vec3(n.xy * u_relief, n.z));                 // stronger fold relief
      float lit = clamp(dot(n, u_light) / u_light.z, 0.0, 1.0);  // 1.0 where the cloth lies flat
      float crease = clamp(v_crease * u_crease, 0.0, 0.4);       // dark lines in the valleys
      float t = mix(1.0, lit * (1.0 - crease), u_amount);
      vec3 shade = mix(u_shadow, vec3(1.0), t);
      gl_FragColor = vec4(texture2D(u_tex, v_uv).rgb * shade, 1.0);
    }
  `;

  const SHADOW_VS = `
    attribute vec3 a_pos; // x, y, strength
    uniform vec2 u_view;
    uniform float u_offset;
    varying float v_s;
    void main() {
      vec2 p = vec2(a_pos.x, a_pos.y + u_offset);
      gl_Position = vec4(p.x / u_view.x * 2.0 - 1.0, 1.0 - p.y / u_view.y * 2.0, 0.0, 1.0);
      v_s = a_pos.z;
    }
  `;

  const SHADOW_FS = `
    precision mediump float;
    varying float v_s;
    void main() {
      gl_FragColor = vec4(0.0, 0.0, 0.0, v_s * v_s * 0.35);
    }
  `;

  function compile(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  }

  function program(vs, fs, attribs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    attribs.forEach((name, i) => gl.bindAttribLocation(p, i, name));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  const clothProg = program(CLOTH_VS, CLOTH_FS, ['a_pos', 'a_uv', 'a_nrm', 'a_crease', 'a_layer']);
  const shadowProg = program(SHADOW_VS, SHADOW_FS, ['a_pos']);
  const cu = {
    view: gl.getUniformLocation(clothProg, 'u_view'),
    offset: gl.getUniformLocation(clothProg, 'u_offset'),
    tex: gl.getUniformLocation(clothProg, 'u_tex'),
    light: gl.getUniformLocation(clothProg, 'u_light'),
    amount: gl.getUniformLocation(clothProg, 'u_amount'),
    relief: gl.getUniformLocation(clothProg, 'u_relief'),
    crease: gl.getUniformLocation(clothProg, 'u_crease'),
    shadow: gl.getUniformLocation(clothProg, 'u_shadow'),
  };
  const su = {
    view: gl.getUniformLocation(shadowProg, 'u_view'),
    offset: gl.getUniformLocation(shadowProg, 'u_offset'),
  };

  // Light from the upper left (screen y points down, z points toward you)
  const L = [-0.45, -0.6, 0.66];
  const ll = Math.hypot(L[0], L[1], L[2]);
  const LIGHT = L.map((v) => v / ll);

  const posBuf = gl.createBuffer();
  const nrmBuf = gl.createBuffer();
  const uvBuf = gl.createBuffer();
  const creaseBuf = gl.createBuffer();
  const layerBuf = gl.createBuffer();
  const idxBuf = gl.createBuffer();
  const shadowBuf = gl.createBuffer();
  let idxCount = 0;
  let needsDraw = true, lastOffset = NaN, lastAmount = NaN;

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);
  gl.clearDepth(1);
  gl.depthFunc(gl.LEQUAL);

  // ---------- Sheet texture: white cloth with the page's text printed on it ----------

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const texCanvas = document.createElement('canvas');
  const tctx = texCanvas.getContext('2d', { willReadFrequently: true });
  let texScale = 1, texMargin = 0, lastArea = null;

  const fontOf = (cs) => `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;

  function textRect(el) {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect();
  }

  // Texture-pixel area around a page rect (with a little padding)
  function areaOf(r) {
    const s = texScale, m = texMargin;
    return {
      x0: Math.max(0, Math.floor((r.left + m - 4) * s)),
      y0: Math.max(0, Math.floor((r.top + m - 4) * s)),
      x1: Math.min(texCanvas.width, Math.ceil((r.right + m + 4) * s)),
      y1: Math.min(texCanvas.height, Math.ceil((r.bottom + m + 4) * s)),
    };
  }

  // Paints one element's text onto the cloth where it sits on the page
  function paintElementText(el) {
    const r = textRect(el);
    const cs = getComputedStyle(el);
    const s = texScale, m = texMargin;

    tctx.setTransform(s, 0, 0, s, m * s, m * s);
    tctx.font = fontOf(cs);
    tctx.fillStyle = cs.color;
    tctx.textBaseline = 'alphabetic';
    const text = el.textContent;
    const ascent = tctx.measureText(text).fontBoundingBoxAscent || r.height * 0.8;
    tctx.fillText(text, r.left, r.top + ascent);
  }

  // Repaints the countdown; returns the texture area touched
  function drawText() {
    const area = areaOf(textRect(countdown));
    const touched = lastArea
      ? {
          x0: Math.min(area.x0, lastArea.x0), y0: Math.min(area.y0, lastArea.y0),
          x1: Math.max(area.x1, lastArea.x1), y1: Math.max(area.y1, lastArea.y1),
        }
      : area;
    lastArea = area;

    tctx.setTransform(1, 0, 0, 1, 0, 0);
    tctx.fillStyle = '#fff';
    tctx.fillRect(touched.x0, touched.y0, touched.x1 - touched.x0, touched.y1 - touched.y0);

    paintElementText(countdown);
    return touched;
  }

  // Each tick, re-upload only the small patch around the countdown
  function updateText() {
    const a = drawText();
    const w = a.x1 - a.x0, h = a.y1 - a.y0;
    if (w <= 0 || h <= 0) return;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, a.x0, a.y0, gl.RGBA, gl.UNSIGNED_BYTE,
                     tctx.getImageData(a.x0, a.y0, w, h));
    needsDraw = true;
  }

  new MutationObserver(updateText).observe(countdown, {
    childList: true, characterData: true, subtree: true,
  });

  // ---------- Rainbow text (.rainbow-animated): repainted ~30 times a second ----------

  const RAINBOW_SPEED = 120; // hue degrees per second
  let rainbowItems = [];
  let lastRainbow = 0;

  function setupRainbow() {
    rainbowItems = [];
    for (const el of sheetEl.querySelectorAll('.rainbow-animated')) {
      const r = textRect(el);
      const { x0, y0, x1, y1 } = areaOf(r);
      if (x1 <= x0 || y1 <= y0) continue;

      const c = document.createElement('canvas');
      c.width = x1 - x0;
      c.height = y1 - y0;
      const ctx = c.getContext('2d');
      const font = fontOf(getComputedStyle(el));
      ctx.font = font;
      const ascent = ctx.measureText(el.textContent).fontBoundingBoxAscent || r.height * 0.8;

      rainbowItems.push({ text: el.textContent, r, font, ascent, x0, y0, canvas: c, ctx });
    }
  }

  function paintRainbow(now) {
    const s = texScale, m = texMargin;
    const hue = (now / 1000) * RAINBOW_SPEED;
    gl.bindTexture(gl.TEXTURE_2D, tex);

    for (const it of rainbowItems) {
      const { ctx, canvas: c, r } = it;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);

      // Page coordinates → this small patch
      ctx.setTransform(s, 0, 0, s, m * s - it.x0, m * s - it.y0);
      const g = ctx.createLinearGradient(r.left, 0, r.right, 0);
      for (let i = 0; i <= 6; i++) {
        const h = (((hue - i * 60) % 360) + 360) % 360; // colors flow left → right
        g.addColorStop(i / 6, `hsl(${h}, 90%, 50%)`);
      }
      ctx.font = it.font;
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = g; // emojis keep their own colors
      ctx.fillText(it.text, r.left, r.top + it.ascent);

      gl.texSubImage2D(gl.TEXTURE_2D, 0, it.x0, it.y0, gl.RGBA, gl.UNSIGNED_BYTE, c);
    }
    needsDraw = true;
  }

  function paintTexture(width, height, margin) {
    texScale = Math.min(window.devicePixelRatio || 1, 2);
    texMargin = margin;
    texCanvas.width = Math.round((width + 2 * margin) * texScale);
    texCanvas.height = Math.round((height + 2 * margin) * texScale);
    tctx.setTransform(1, 0, 0, 1, 0, 0);
    tctx.fillStyle = '#fff';
    tctx.fillRect(0, 0, texCanvas.width, texCanvas.height);

    // Static text in the sheet is painted once here
    for (const el of sheetEl.children) {
      if (el !== countdown && !el.classList.contains('rainbow-animated')) paintElementText(el);
    }

    lastArea = null;
    drawText();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texCanvas);

    setupRainbow();
    paintRainbow(performance.now());
  }

  // ---------- Mesh ----------

  function rebuild() {
    const W = window.innerWidth, H = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);

    sim.build(W, H);
    sim.takeDirty();
    const { pos, nrm, uv, crease, layer, cols, rows, margin } = sim.mesh();

    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, nrmBuf);
    gl.bufferData(gl.ARRAY_BUFFER, nrm, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, creaseBuf);
    gl.bufferData(gl.ARRAY_BUFFER, crease, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, layerBuf);
    gl.bufferData(gl.ARRAY_BUFFER, layer, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);

    const idx = new Uint16Array((cols - 1) * (rows - 1) * 6);
    let t = 0;
    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const k = j * cols + i;
        idx[t++] = k; idx[t++] = k + 1; idx[t++] = k + cols;
        idx[t++] = k + 1; idx[t++] = k + cols + 1; idx[t++] = k + cols;
      }
    }
    idxCount = idx.length;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);

    // Soft shadow strip under the cloth's bottom edge
    const yb = sim.bottom(), x0 = -margin, x1 = W + margin;
    gl.bindBuffer(gl.ARRAY_BUFFER, shadowBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      x0, yb - 4, 1,  x1, yb - 4, 1,
      x0, yb + 60, 0, x1, yb + 60, 0,
    ]), gl.STATIC_DRAW);

    paintTexture(W, H, margin);
    needsDraw = true;
  }

  function draw(offset, amount) {
    const now = performance.now();
    if (rainbowItems.length && now - lastRainbow >= 33) {
      lastRainbow = now;
      paintRainbow(now);
    }

    const dirty = sim.takeDirty();
    if (!dirty && !needsDraw && offset === lastOffset && amount === lastAmount) return;
    needsDraw = false;
    lastOffset = offset;
    lastAmount = amount;

    if (dirty) {
      const { pos, nrm, crease, layer } = sim.mesh();
      const [a, b] = dirty;
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, a * 8, pos.subarray(a * 2, b * 2));
      gl.bindBuffer(gl.ARRAY_BUFFER, nrmBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, a * 12, nrm.subarray(a * 3, b * 3));
      gl.bindBuffer(gl.ARRAY_BUFFER, creaseBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, a * 4, crease.subarray(a, b));
      gl.bindBuffer(gl.ARRAY_BUFFER, layerBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, a * 4, layer.subarray(a, b));
    }

    const W = window.innerWidth, H = window.innerHeight;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // Shadow on the picture (no layering needed)
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(shadowProg);
    gl.uniform2f(su.view, W, H);
    gl.uniform1f(su.offset, offset);
    gl.disableVertexAttribArray(1);
    gl.disableVertexAttribArray(2);
    gl.disableVertexAttribArray(3);
    gl.disableVertexAttribArray(4);
    gl.bindBuffer(gl.ARRAY_BUFFER, shadowBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Cloth, with overlapping parts layered correctly
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(clothProg);
    gl.uniform2f(cu.view, W, H);
    gl.uniform1f(cu.offset, offset);
    gl.uniform3f(cu.light, LIGHT[0], LIGHT[1], LIGHT[2]);
    gl.uniform1f(cu.amount, amount);
    gl.uniform1f(cu.relief, RELIEF);
    gl.uniform1f(cu.crease, CREASE);
    gl.uniform3f(cu.shadow, SHADOW_COLOR[0], SHADOW_COLOR[1], SHADOW_COLOR[2]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(cu.tex, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, nrmBuf);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, creaseBuf);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, layerBuf);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.drawElements(gl.TRIANGLES, idxCount, gl.UNSIGNED_SHORT, 0);
  }

  rebuild();
  window.addEventListener('resize', rebuild);

  window.App.clothView = { draw };
})();
