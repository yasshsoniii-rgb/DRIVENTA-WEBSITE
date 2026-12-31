(() => {
  const TOTAL_FRAMES = 219;
  const FRAME_PATH = (index) =>
    `frames/ezgif-frame-${String(index).padStart(3, "0")}.jpg`;

  const isMobile =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
      navigator.userAgent
    ) || window.innerWidth < 768;

  const canvas = document.getElementById("drone-canvas");
  const stage = document.getElementById("scroll-stage");
  const heroOverlay = document.getElementById("hero-overlay");
  const loaderEl = document.getElementById("loader");
  const loaderBar = document.getElementById("loader-bar");
  const loaderPercent = document.getElementById("loader-percent");

  if ("scrollRestoration" in history) {
    history.scrollRestoration = "manual";
  }
  window.scrollTo(0, 0);
  document.documentElement.classList.add("is-loading");
  document.body.classList.add("is-loading");

  const images = new Array(TOTAL_FRAMES);
  let loadedCount = 0;
  let keyframeLoadedCount = 0;
  let displayedPercent = 0;
  let isReady = false;
  const loadStartTime = performance.now();
  const MIN_LOADER_MS = isMobile ? 850 : 1100;
  const KEYFRAME_STRIDE = isMobile ? 5 : 3;
  const KEYFRAME_INDICES = [];
  const REMAINING_INDICES = [];
  for (let idx = 0; idx < TOTAL_FRAMES; idx++) {
    if (idx === 0 || idx === TOTAL_FRAMES - 1 || idx % KEYFRAME_STRIDE === 0) {
      KEYFRAME_INDICES.push(idx);
    } else {
      REMAINING_INDICES.push(idx);
    }
  }
  const INITIAL_TARGET_COUNT = KEYFRAME_INDICES.length;

  let targetFrameFloat = 0;
  let currentFrameFloat = 0;
  let imgAspect = 16 / 9;

  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    powerPreference: "high-performance",
  });

  let renderer = null;

  function findNearestImgIndex(index) {
    if (images[index] && images[index].complete && images[index].naturalWidth > 0) {
      return index;
    }
    for (let off = 1; off < TOTAL_FRAMES; off++) {
      if (index - off >= 0 && images[index - off]?.complete && images[index - off].naturalWidth > 0) {
        return index - off;
      }
      if (index + off < TOTAL_FRAMES && images[index + off]?.complete && images[index + off].naturalWidth > 0) {
        return index + off;
      }
    }
    return -1;
  }

  function initWebGL() {
    if (!gl) return null;

    const vsSource = `#version 300 es
      in vec2 a_pos;
      out vec2 v_uv;
      uniform vec2 u_scale;
      void main() {
        v_uv = (a_pos * 0.5 + 0.5);
        v_uv.y = 1.0 - v_uv.y;
        v_uv = (v_uv - 0.5) * u_scale + 0.5;
        gl_Position = vec4(a_pos, 0.0, 1.0);
      }
    `;

    const fsSource = `#version 300 es
      precision mediump float;
      in vec2 v_uv;
      out vec4 outColor;

      uniform sampler2D u_tex;
      uniform vec2 u_texelSize;

      void main() {
        vec3 c = texture(u_tex, v_uv).rgb;

        vec3 n = texture(u_tex, v_uv + vec2(0.0, -u_texelSize.y)).rgb;
        vec3 s = texture(u_tex, v_uv + vec2(0.0,  u_texelSize.y)).rgb;
        vec3 e = texture(u_tex, v_uv + vec2( u_texelSize.x, 0.0)).rgb;
        vec3 w = texture(u_tex, v_uv + vec2(-u_texelSize.x, 0.0)).rgb;

        vec3 blur = (n + s + e + w) * 0.25;
        vec3 detail = c - blur;

        float edgeStrength = clamp(length(detail) * 14.0, 0.0, 1.0);
        vec3 sharpened = c + detail * (0.75 * edgeStrength);

        sharpened = clamp(sharpened, 0.0, 1.0);
        sharpened = mix(sharpened, sharpened * sharpened * (3.0 - 2.0 * sharpened), 0.14);

        float luma = dot(sharpened, vec3(0.2126, 0.7152, 0.0722));
        sharpened = mix(vec3(luma), sharpened, 1.08);

        vec2 d = v_uv - 0.5;
        float vig = 1.0 - dot(d, d) * 0.14;
        sharpened *= vig;

        outColor = vec4(clamp(sharpened, 0.0, 1.0), 1.0);
      }
    `;

    function compile(type, src) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    }

    const vs = compile(gl.VERTEX_SHADER, vsSource);
    const fs = compile(gl.FRAGMENT_SHADER, fsSource);
    if (!vs || !fs) return null;

    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;

    gl.useProgram(program);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const posLoc = gl.getAttribLocation(program, "a_pos");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const uScale = gl.getUniformLocation(program, "u_scale");
    const uTex = gl.getUniformLocation(program, "u_tex");
    const uTexelSize = gl.getUniformLocation(program, "u_texelSize");

    gl.uniform1i(uTex, 0);

    // Single reusable GPU texture (~8MB VRAM) with crisp nearest-integer frame snapping (zero ghosting/blur)
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    let uploadedIdx = -1;

    return {
      resize(w, h) {
        gl.viewport(0, 0, w, h);
        const viewAspect = w / h;
        let sx = 1.0;
        let sy = 1.0;
        if (viewAspect > imgAspect) {
          sy = imgAspect / viewAspect;
        } else {
          sx = viewAspect / imgAspect;
        }
        gl.uniform2f(uScale, sx, sy);
        gl.uniform2f(uTexelSize, 1.0 / 1920, 1.0 / 1080);
        uploadedIdx = -1;
      },
      render(frameFloat, force = false) {
        if (gl.isContextLost()) return;

        const target = Math.max(0, Math.min(TOTAL_FRAMES - 1, Math.round(frameFloat)));
        const idx = findNearestImgIndex(target);
        if (idx === -1) return;

        if (!force && idx === uploadedIdx) {
          return;
        }

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        if (idx !== uploadedIdx) {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, images[idx]);
          uploadedIdx = idx;
        }

        gl.drawArrays(gl.TRIANGLES, 0, 6);
      },
    };
  }

  function init2DFallback() {
    const ctx = canvas.getContext("2d", { alpha: false });
    let lastIdx = -1;

    return {
      resize() {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = isMobile ? "medium" : "high";
        lastIdx = -1;
      },
      render(frameFloat, force = false) {
        const target = Math.max(0, Math.min(TOTAL_FRAMES - 1, Math.round(frameFloat)));
        const idx = findNearestImgIndex(target);
        if (idx === -1) return;
        if (!force && idx === lastIdx) return;
        const img = images[idx];

        const w = canvas.width;
        const h = canvas.height;
        const viewAspect = w / h;
        let dw, dh, ox, oy;
        if (viewAspect > imgAspect) {
          dw = w;
          dh = w / imgAspect;
          ox = 0;
          oy = (h - dh) * 0.5;
        } else {
          dh = h;
          dw = h * imgAspect;
          ox = (w - dw) * 0.5;
          oy = 0;
        }
        ctx.drawImage(img, ox, oy, dw, dh);
        lastIdx = idx;
      },
    };
  }

  let lastViewW = 0;
  let lastViewH = 0;

  function resizeCanvas(force = false) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // Ignore tiny mobile URL-bar height shifts to prevent scroll jitter on Android
    if (!force && isMobile && vw === lastViewW && Math.abs(vh - lastViewH) < 120) {
      return;
    }
    lastViewW = vw;
    lastViewH = vh;

    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(1, Math.round(rect.width || vw));
    const cssH = Math.max(1, Math.round(rect.height || vh));

    const maxDpr = isMobile ? 1.5 : 2.5;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const w = Math.floor(cssW * dpr);
    const h = Math.floor(cssH * dpr);
    canvas.width = w;
    canvas.height = h;
    renderer.resize(w, h);
    renderer.render(currentFrameFloat, true);
  }

  function getScrollProgress() {
    const rect = stage.getBoundingClientRect();
    const scrollable = stage.offsetHeight - window.innerHeight;
    if (scrollable <= 0) return 0;
    return Math.max(0, Math.min(1, -rect.top / scrollable));
  }

  function tick() {
    if (!isReady) {
      const actualPercent = Math.min(100, (keyframeLoadedCount / INITIAL_TARGET_COUNT) * 100);
      const maxStep = isMobile ? 4.2 : 3.5;
      if (displayedPercent < actualPercent) {
        displayedPercent = Math.min(actualPercent, displayedPercent + maxStep);
      }

      const shown = Math.round(displayedPercent);
      loaderBar.style.width = `${shown}%`;
      loaderPercent.textContent = `${shown}%`;

      const elapsed = performance.now() - loadStartTime;
      if (keyframeLoadedCount >= INITIAL_TARGET_COUNT && shown >= 100 && elapsed >= MIN_LOADER_MS) {
        window.scrollTo(0, 0);
        targetFrameFloat = 0;
        currentFrameFloat = 0;
        isReady = true;
        document.documentElement.classList.remove("is-loading");
        document.body.classList.remove("is-loading");
        loaderEl.classList.add("is-hidden");
        renderer.render(0, true);
        preloadRemainingFrames();
      } else {
        renderer.render(0);
      }

      requestAnimationFrame(tick);
      return;
    }

    const progress = getScrollProgress();
    if (heroOverlay) {
      heroOverlay.classList.toggle("is-faded", progress > 0.04);
    }
    targetFrameFloat = progress * (TOTAL_FRAMES - 1);
    currentFrameFloat += (targetFrameFloat - currentFrameFloat) * (isMobile ? 0.38 : 0.32);

    if (Math.abs(targetFrameFloat - currentFrameFloat) < 0.08) {
      currentFrameFloat = targetFrameFloat;
    }

    renderer.render(currentFrameFloat);
    requestAnimationFrame(tick);
  }

  // Progressive keyframe preloading for fast mobile startup, followed by background lazy-loading
  function loadFrameIndex(i, isKeyframe, onDone) {
    if (images[i]) {
      onDone();
      return;
    }
    const img = new Image();
    img.decoding = "async";
    img.src = FRAME_PATH(i + 1);
    images[i] = img;

    const done = () => {
      loadedCount++;
      if (isKeyframe) keyframeLoadedCount++;
      if (i === 0 && img.naturalWidth > 0) {
        imgAspect = img.naturalWidth / img.naturalHeight;
        resizeCanvas(true);
        renderer.render(0, true);
      }
      onDone();
    };

    img.onload = done;
    img.onerror = done;
  }

  function preloadFrames() {
    const concurrency = isMobile ? 8 : 16;
    let ptr = 0;

    function nextKeyframe() {
      if (ptr >= KEYFRAME_INDICES.length) return;
      const idx = KEYFRAME_INDICES[ptr++];
      loadFrameIndex(idx, true, nextKeyframe);
    }

    for (let c = 0; c < concurrency; c++) {
      nextKeyframe();
    }
  }

  function preloadRemainingFrames() {
    const concurrency = isMobile ? 4 : 10;
    let ptr = 0;

    function nextRest() {
      if (ptr >= REMAINING_INDICES.length) return;
      const idx = REMAINING_INDICES[ptr++];
      loadFrameIndex(idx, false, nextRest);
    }

    for (let c = 0; c < concurrency; c++) {
      nextRest();
    }
  }

  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    renderer = init2DFallback();
    resizeCanvas(true);
  });

  renderer = initWebGL() || init2DFallback();
  window.addEventListener("resize", () => resizeCanvas(false));
  resizeCanvas(true);
  preloadFrames();
  requestAnimationFrame(tick);
})();
