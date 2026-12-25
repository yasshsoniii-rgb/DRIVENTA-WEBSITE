(() => {
  const TOTAL_FRAMES = 219;
  const FRAME_PATH = (index) =>
    `frames/ezgif-frame-${String(index).padStart(3, "0")}.jpg`;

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
      precision highp float;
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

    const textures = new Array(TOTAL_FRAMES).fill(null);

    function createTexFromImage(img) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      return tex;
    }

    function getTexture(index) {
      if (textures[index]) return textures[index];
      const img = images[index];
      if (img && img.complete && img.naturalWidth > 0) {
        textures[index] = createTexFromImage(img);
        return textures[index];
      }
      return null;
    }

    function findNearestTex(index) {
      const direct = getTexture(index);
      if (direct) return direct;
      for (let off = 1; off < TOTAL_FRAMES; off++) {
        if (index - off >= 0) {
          const t = getTexture(index - off);
          if (t) return t;
        }
        if (index + off < TOTAL_FRAMES) {
          const t = getTexture(index + off);
          if (t) return t;
        }
      }
      return null;
    }

    let lastIdxA = -1;
    let lastIdxB = -1;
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
        lastIdxA = -1;
      },
      render(frameFloat, force = false) {
        const idxA = Math.max(0, Math.min(TOTAL_FRAMES - 1, Math.floor(frameFloat)));
        const idxB = Math.min(TOTAL_FRAMES - 1, idxA + 1);
        const blend = frameFloat - idxA;

        if (!force && idxA === lastIdxA && idxB === lastIdxB && Math.abs(blend - lastBlend) < 0.004) {
          return;
        }

        const texA = findNearestTex(idxA);
        if (!texA) return;
        const texB = findNearestTex(idxB) || texA;

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texA);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, texB);

        gl.uniform1f(uBlend, texA === texB ? 0.0 : blend);
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        lastIdxA = idxA;
        lastIdxB = idxB;
        lastBlend = blend;
      },
    };
  }

  function init2DFallback() {
    const ctx = canvas.getContext("2d", { alpha: false });
    let lastIdx = -1;

    function findNearestImg(index) {
      if (images[index] && images[index].complete && images[index].naturalWidth > 0) {
        return images[index];
      }
      for (let off = 1; off < TOTAL_FRAMES; off++) {
        if (index - off >= 0 && images[index - off]?.complete && images[index - off].naturalWidth > 0) {
          return images[index - off];
        }
        if (index + off < TOTAL_FRAMES && images[index + off]?.complete && images[index + off].naturalWidth > 0) {
          return images[index + off];
        }
      }
      return null;
    }

    return {
      resize() {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        lastIdx = -1;
      },
      render(frameFloat, force = false) {
        const idx = Math.max(0, Math.min(TOTAL_FRAMES - 1, Math.round(frameFloat)));
        if (!force && idx === lastIdx) return;
        const img = findNearestImg(idx);
        if (!img) return;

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

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = Math.floor(window.innerWidth * dpr);
    const h = Math.floor(window.innerHeight * dpr);
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = `${window.innerWidth}px`;
    canvas.style.height = `${window.innerHeight}px`;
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
    currentFrameFloat += (targetFrameFloat - currentFrameFloat) * 0.14;

    if (Math.abs(targetFrameFloat - currentFrameFloat) < 0.005) {
      currentFrameFloat = targetFrameFloat;
    }

    renderer.render(currentFrameFloat);
    requestAnimationFrame(tick);
  }

  function preloadFrames() {
    for (let i = 0; i < TOTAL_FRAMES; i++) {
      const img = new Image();
      img.decoding = "async";
      img.src = FRAME_PATH(i + 1);
      img.onload = img.onerror = () => {
        loadedCount++;

        if (i === 0 && img.naturalWidth > 0) {
          imgAspect = img.naturalWidth / img.naturalHeight;
          resizeCanvas();
          renderer.render(0, true);
        }
      };
      images[i] = img;
    }
  }

  renderer = initWebGL() || init2DFallback();
  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();
  preloadFrames();
  requestAnimationFrame(tick);
})();
