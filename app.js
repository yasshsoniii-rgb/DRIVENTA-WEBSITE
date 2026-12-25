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
  let displayedPercent = 0;
  let isReady = false;
  const loadStartTime = performance.now();
  const MIN_LOADER_MS = 1600;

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

      uniform sampler2D u_texA;
      uniform sampler2D u_texB;
      uniform float u_blend;
      uniform vec2 u_texelSize;

      vec3 sampleBlended(vec2 uv) {
        vec3 a = texture(u_texA, uv).rgb;
        if (u_blend <= 0.005) return a;
        vec3 b = texture(u_texB, uv).rgb;
        return mix(a, b, u_blend);
      }

      void main() {
        vec3 c = sampleBlended(v_uv);

        vec3 n = sampleBlended(v_uv + vec2(0.0, -u_texelSize.y));
        vec3 s = sampleBlended(v_uv + vec2(0.0,  u_texelSize.y));
        vec3 e = sampleBlended(v_uv + vec2( u_texelSize.x, 0.0));
        vec3 w = sampleBlended(v_uv + vec2(-u_texelSize.x, 0.0));

        vec3 blur = (n + s + e + w) * 0.25;
        vec3 detail = c - blur;

        float edgeStrength = clamp(length(detail) * 14.0, 0.0, 1.0);
        vec3 sharpened = c + detail * (0.55 * edgeStrength);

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
    const uTexA = gl.getUniformLocation(program, "u_texA");
    const uTexB = gl.getUniformLocation(program, "u_texB");
    const uBlend = gl.getUniformLocation(program, "u_blend");
    const uTexelSize = gl.getUniformLocation(program, "u_texelSize");

    gl.uniform1i(uTexA, 0);
    gl.uniform1i(uTexB, 1);

    // Only 2 reusable GPU textures (~16MB VRAM total) so Android never runs out of memory or lags
    function makeTex() {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return tex;
    }

    const texA = makeTex();
    const texB = makeTex();
    let uploadedA = -1;
    let uploadedB = -1;
    let lastBlend = -1;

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
        lastBlend = -1;
      },
      render(frameFloat, force = false) {
        if (gl.isContextLost()) return;

        const targetA = Math.max(0, Math.min(TOTAL_FRAMES - 1, Math.floor(frameFloat)));
        const targetB = Math.min(TOTAL_FRAMES - 1, targetA + 1);
        const idxA = findNearestImgIndex(targetA);
        if (idxA === -1) return;
        const idxB = findNearestImgIndex(targetB);
        const blend = idxA === idxB || idxB === -1 ? 0.0 : frameFloat - targetA;

        if (!force && idxA === uploadedA && idxB === uploadedB && Math.abs(blend - lastBlend) < 0.006) {
          return;
        }

        if (idxA !== uploadedA) {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, texA);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, images[idxA]);
          uploadedA = idxA;
        } else {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, texA);
        }

        if (idxB !== -1 && idxB !== idxA) {
          if (idxB !== uploadedB) {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, texB);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, images[idxB]);
            uploadedB = idxB;
          } else {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, texB);
          }
        } else {
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, texA);
        }

        gl.uniform1f(uBlend, blend);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        lastBlend = blend;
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

    const maxDpr = isMobile ? 1.5 : 2.5;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const w = Math.floor(vw * dpr);
    const h = Math.floor(vh * dpr);
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = `${vw}px`;
    canvas.style.height = `${vh}px`;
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
      const actualPercent = (loadedCount / TOTAL_FRAMES) * 100;
      const maxStep = 2.5;
      if (displayedPercent < actualPercent) {
        displayedPercent = Math.min(actualPercent, displayedPercent + maxStep);
      }

      const shown = Math.round(displayedPercent);
      loaderBar.style.width = `${shown}%`;
      loaderPercent.textContent = `${shown}%`;

      const elapsed = performance.now() - loadStartTime;
      if (loadedCount >= TOTAL_FRAMES && shown >= 100 && elapsed >= MIN_LOADER_MS) {
        window.scrollTo(0, 0);
        targetFrameFloat = 0;
        currentFrameFloat = 0;
        isReady = true;
        document.documentElement.classList.remove("is-loading");
        document.body.classList.remove("is-loading");
        loaderEl.classList.add("is-hidden");
        renderer.render(0, true);
      } else {
        renderer.render(0);
      }

      requestAnimationFrame(tick);
      return;
    }

    const progress = getScrollProgress();
    targetFrameFloat = progress * (TOTAL_FRAMES - 1);
    currentFrameFloat += (targetFrameFloat - currentFrameFloat) * (isMobile ? 0.22 : 0.14);

    if (Math.abs(targetFrameFloat - currentFrameFloat) < 0.005) {
      currentFrameFloat = targetFrameFloat;
    }

    renderer.render(currentFrameFloat);
    requestAnimationFrame(tick);
  }

  // Batched preloading so Android network stack doesn't choke on 219 simultaneous requests
  function preloadFrames() {
    const concurrency = isMobile ? 10 : 24;
    let nextIndex = 0;

    function loadNext() {
      if (nextIndex >= TOTAL_FRAMES) return;
      const i = nextIndex++;
      const img = new Image();
      img.decoding = "async";
      img.src = FRAME_PATH(i + 1);
      images[i] = img;

      const done = () => {
        loadedCount++;
        if (i === 0 && img.naturalWidth > 0) {
          imgAspect = img.naturalWidth / img.naturalHeight;
          resizeCanvas(true);
          renderer.render(0, true);
        }
        loadNext();
      };

      img.onload = done;
      img.onerror = done;
    }

    for (let c = 0; c < concurrency; c++) {
      loadNext();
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
