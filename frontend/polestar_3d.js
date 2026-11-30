// Self-contained WebGL 3D Polestar 2 Fastback Turntable (multi-material shaded mesh)
const POLESTAR_PALETTE = {
  Thunder:  [0.46, 0.53, 0.60],
  Snow:     [0.92, 0.94, 0.96],
  Void:     [0.14, 0.15, 0.18],
  Midnight: [0.18, 0.29, 0.42],
  Jupiter:  [0.71, 0.65, 0.59],
};

class Polestar3DViewer {
  constructor(canvas, colorName = "Thunder", env = {}) {
    this.canvas = canvas;
    this.colorName = colorName;
    this.env = {
      kind: "cloudy",
      isDay: true,
      charging: false,
      preheating: false,
      batteryPrecond: false,
      doorFL: false,
      doorFR: false,
      hoodOpen: false,
      ...env,
    };
    this.doorLAnim = 0;
    this.doorRAnim = 0;
    this.hoodAnim = 0;
    this.gl = canvas.getContext("webgl", { antialias: true, alpha: true });
    this.yaw = 0.6;
    this.pitch = 0.26;
    this.camDist = 5.1;
    this.dragging = false;
    this.lastX = 0;
    this.lastY = 0;
    this.rafId = null;
    this.parts = [];
    this.frontDir = [1, 0];
    this.headPos = [2.10, 0.56, 0.60]; // [fwd, y, absSide]
    this.tailPos = [-2.08, 0.68, 0.66]; // [fwd, y, halfWidth]
    this.userOrbited = false;
    this.yaw = this._heroYaw();
    this.elapsed = 0;
    this._lastFrame = performance.now();
    this.particles = this._initParticles(180);

    if (this.gl) {
      this._initShaders();
      this._buildGroundPlane();
      this._buildShadowDisc();
      this._buildCarGeometry();
      this._bindEvents();
      this._tryLoadGlb("/assets/polestar2.glb");
      this._startLoop();
    }
  }

  _initParticles(count) {
    const out = [];
    for (let i = 0; i < count; i++) {
      out.push({
        x: (Math.random() - 0.5) * 8.0,
        y: Math.random() * 4.5,
        z: (Math.random() - 0.5) * 8.0,
        speed: 0.7 + Math.random() * 0.6,
        phase: Math.random() * Math.PI * 2,
      });
    }
    return out;
  }

  setEnvironment(env = {}) {
    this.env = { ...this.env, ...env };
  }

  _heroYaw() {
    const [fx, fz] = this.frontDir || [1, 0];
    return 0.55 - Math.atan2(fx, fz);
  }

  resetView() {
    this.userOrbited = false;
    this.userZoomed = false;
    this.yaw = this._heroYaw();
    this.pitch = 0.26;
    const isDriving = this.env.lights === "driving" || (this.env.lights !== "off" && this.env.driving);
    this.camDist = isDriving ? 6.1 : 5.1;
    this._lastInteractAt = performance.now();
  }

  _bindEvents() {
    this.canvas.style.cursor = "grab";
    this.canvas.style.touchAction = "none";
    const pointers = new Map();
    let lastPinchDist = null;

    const pinchDistance = () => {
      if (pointers.size < 2) return null;
      const [a, b] = Array.from(pointers.values());
      return Math.hypot(a.x - b.x, a.y - b.y);
    };

    this.canvas.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {}
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        this.dragging = true;
        this.userOrbited = true;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        lastPinchDist = null;
        this.canvas.style.cursor = "grabbing";
      } else if (pointers.size === 2) {
        this.dragging = false;
        lastPinchDist = pinchDistance();
      }
    });

    const endPointer = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) lastPinchDist = null;
      if (pointers.size === 1) {
        const [remaining] = pointers.values();
        this.dragging = true;
        this.lastX = remaining.x;
        this.lastY = remaining.y;
      } else if (pointers.size === 0) {
        this.dragging = false;
        this.canvas.style.cursor = "grab";
      }
    };

    this.canvas.addEventListener("pointerup", endPointer);
    this.canvas.addEventListener("pointercancel", endPointer);

    this.canvas.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 2) {
        const dist = pinchDistance();
        if (dist != null && lastPinchDist != null) {
          this.userZoomed = true;
          this.camDist = Math.max(2.8, Math.min(8.5, this.camDist - (dist - lastPinchDist) * 0.015));
          this._lastInteractAt = performance.now();
        }
        lastPinchDist = dist;
        return;
      }

      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.yaw += dx * 0.012;
      this.pitch = Math.max(-0.2, Math.min(1.4, this.pitch + dy * 0.01));
      this._lastInteractAt = performance.now();
    });

    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.userZoomed = true;
      this.camDist = Math.max(2.8, Math.min(8.5, this.camDist + e.deltaY * 0.004));
      this._lastInteractAt = performance.now();
    }, { passive: false });
  }

  async _tryLoadGlb(url) {
    try {
      const res = await fetch(url);
      if (!res.ok) return;
      const buf = await res.arrayBuffer();
      const loaded = parseGlbMeshes(buf);
      if (!loaded || loaded.length === 0) return;

      const gl = this.gl;
      this.parts = [];
      const frontMesh = loaded.find((m) => m.kind === "head_glass" && m.verts.length >= 6) ||
        loaded.find((m) => m.kind === "head" && m.verts.length >= 6);
      if (frontMesh) {
        let sx = 0, sz = 0;
        for (let i = 0; i < frontMesh.verts.length; i += 6) {
          sx += frontMesh.verts[i];
          sz += frontMesh.verts[i + 2];
        }
        const len = Math.hypot(sx, sz) || 1;
        this.frontDir = [sx / len, sz / len];
        if (!this.userOrbited) this.yaw = this._heroYaw();

        // Compute exact light positions in (fwd, y, side) space from front-only GLB vertices
        const [fx, fz] = this.frontDir;
        let hFwd = 0, hY = 0, hSide = 0, hN = 0;
        for (let i = 0; i < frontMesh.verts.length; i += 6) {
          const vx = frontMesh.verts[i], vy = frontMesh.verts[i + 1], vz = frontMesh.verts[i + 2];
          const vf = vx * fx + vz * fz;
          if (vf < 0.5) continue;
          hFwd += vf;
          hY += vy;
          hSide += Math.abs(vx * (-fz) + vz * fx);
          hN++;
        }
        if (hN > 0) this.headPos = [hFwd / hN + 0.08, hY / hN, hSide / hN];
      }
      const tailMesh = loaded.find((m) => m.kind === "tail" && m.verts.length >= 6);
      if (tailMesh) {
        const [fx, fz] = this.frontDir;
        let tFwd = 0, tY = 0, tMaxSide = 0, tN = 0;
        for (let i = 0; i < tailMesh.verts.length; i += 6) {
          const vx = tailMesh.verts[i], vy = tailMesh.verts[i + 1], vz = tailMesh.verts[i + 2];
          tFwd += vx * fx + vz * fz;
          tY += vy;
          const s = Math.abs(vx * (-fz) + vz * fx);
          if (s > tMaxSide) tMaxSide = s;
          tN++;
        }
        if (tN > 0) this.tailPos = [tFwd / tN - 0.08, tY / tN, Math.min(0.75, tMaxSide * 0.92)];
      }
      for (const m of loaded) {
        const bufObj = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, bufObj);
        gl.bufferData(gl.ARRAY_BUFFER, m.verts, gl.STATIC_DRAW);
        this.parts.push({
          buf: bufObj,
          count: m.verts.length / 6,
          kind: m.kind,
          baseColor: m.baseColor,
          gloss: m.kind === "head_glass" ? 0.98 : m.kind === "glass" ? 0.85 : 0.55,
          emissive: (m.kind === "head" || m.kind === "tail") ? 1.0 : 0.0,
          pivot: m.pivot || null,
          articulation: m.articulation || null,
        });
      }
    } catch (e) {
      // Keep procedural fallback if polestar2.glb is not present
    }
  }

  setColor(name) {
    this.colorName = name;
  }

  destroy() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
  }

  _initShaders() {
    const gl = this.gl;
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const link = (vsSrc, fsSrc) => {
      const p = gl.createProgram();
      gl.attachShader(p, compile(gl.VERTEX_SHADER, vsSrc));
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsSrc));
      gl.linkProgram(p);
      return p;
    };

    const vs = `
      attribute vec3 aPos;
      attribute vec3 aNorm;
      uniform mat4 uMVP;
      uniform mat4 uModel;
      varying vec3 vNorm;
      varying vec3 vPos;
      varying vec3 vLocal;
      varying vec3 vLocalNorm;
      void main() {
        vNorm = mat3(uModel) * aNorm;
        vPos = (uModel * vec4(aPos, 1.0)).xyz;
        vLocal = aPos;
        vLocalNorm = aNorm;
        gl_Position = uMVP * vec4(aPos, 1.0);
      }
    `;
    const fs = `
      precision mediump float;
      varying vec3 vNorm;
      varying vec3 vPos;
      varying vec3 vLocal;
      varying vec3 vLocalNorm;
      uniform vec4 uColor;
      uniform float uGloss;
      uniform float uEmissive;
      uniform vec3 uSunDir;
      uniform vec3 uSunCol;
      uniform vec3 uAmbCol;
      uniform vec3 uFogCol;
      uniform float uFogAmt;
      uniform vec3 uGlowCol;
      uniform float uGlowAmt;
      uniform float uLightsAmt;
      uniform vec2 uFrontDir;
      uniform vec3 uHeadPos;
      uniform vec3 uTailPos;
      uniform float uRoadOffset;
      uniform float uDriving;
      uniform float uCharging;
      void main() {
        float fwd = dot(vLocal.xz, uFrontDir);
        float side = vLocal.x * (-uFrontDir.y) + vLocal.z * uFrontDir.x;
        float absSide = abs(side);
        if (uEmissive > 2.5) {
          // Ground disc: radial horizon fog fade + optional moving road + dual headlight beams + rear taillight red glow
          float d = length(vLocal.xz);
          float ring = smoothstep(7.5, 1.8, d);
          vec3 base = mix(uFogCol, uAmbCol * 0.65, ring);
          if (uDriving > 0.5) {
            // Subtle asphalt road band & scrolling dashed lane markings
            float roadMask = smoothstep(2.2, 1.75, absSide);
            base = mix(base, uAmbCol * 0.42, roadMask * 0.65);
            float dash = step(0.45, fract((fwd + uRoadOffset) * 0.42));
            float centerLine = smoothstep(0.08, 0.03, absSide) * dash;
            float edgeLine = smoothstep(0.05, 0.02, abs(absSide - 1.55));
            base += vec3(0.85, 0.88, 0.94) * (centerLine * 0.45 + edgeLine * 0.25) * ring;
          }
          if (uCharging > 0.5) {
            float halo = smoothstep(3.4, 1.1, d) * smoothstep(0.5, 1.4, d);
            base += uGlowCol * halo * uGlowAmt * 0.68;
          }
          float beamL = smoothstep(1.1, 2.2, fwd) * smoothstep(0.65, 0.08, abs(side - 0.52));
          float beamR = smoothstep(1.1, 2.2, fwd) * smoothstep(0.65, 0.08, abs(side + 0.52));
          float widePool = smoothstep(1.2, 2.3, fwd) * smoothstep(1.6, 0.15, absSide) * 0.40;
          float fullBeam = (beamL + beamR + widePool) * smoothstep(5.4, 2.2, fwd);
          float parkPool = smoothstep(1.5, 2.15, fwd) * smoothstep(2.9, 2.2, fwd) * smoothstep(1.05, 0.2, absSide) * 0.40;
          float headBeam = mix(parkPool, fullBeam, smoothstep(0.35, 0.85, uLightsAmt));
          float tailGlow = smoothstep(-1.2, -2.1, fwd) * smoothstep(-3.6, -2.0, fwd) * smoothstep(1.35, 0.15, absSide);
          base += vec3(1.0, 0.96, 0.86) * headBeam * uLightsAmt * 0.44;
          base += vec3(1.0, 0.16, 0.12) * tailGlow * uLightsAmt * 0.36;
          gl_FragColor = vec4(mix(uFogCol, base, clamp(ring + (1.0 - uFogAmt) * 0.4, 0.0, 1.0)), 1.0);
          return;
        }
        if (uEmissive > 1.5) {
          float r = length(vNorm.xz);
          float alpha = smoothstep(1.0, 0.12, r) * (uCharging > 0.5 ? 0.85 : 0.68);
          vec3 col = mix(vec3(0.0), uGlowCol, uGlowAmt * (uCharging > 0.5 ? 0.92 : 0.48) * smoothstep(0.15, 0.92, r));
          gl_FragColor = vec4(col, alpha);
          return;
        }
        if (uEmissive > 0.5) {
          gl_FragColor = uColor;
          return;
        }
        vec3 N = normalize(vNorm);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(vec3(0.0, 1.4, 4.8) - vPos);
        float diff = max(dot(N, L), 0.0);
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 32.0) * uGloss;
        float fresnel = uGloss > 0.9 ? pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.55 : 0.0;
        vec3 col = uColor.rgb * (uAmbCol + uSunCol * diff * 0.92) + uSunCol * spec + vec3(0.85, 0.93, 1.0) * fresnel;
        // Local light spill from charging underglow, headlights, and taillights
        if (uCharging > 0.5) {
          float rocker = smoothstep(0.68, 0.12, vLocal.y);
          col += uGlowCol * rocker * uGlowAmt * 0.42;
        }
        if (uLightsAmt > 0.01) {
          vec3 pCar = vec3(fwd, vLocal.y, side);
          vec3 nCar = normalize(vec3(
            dot(vLocalNorm.xz, uFrontDir),
            vLocalNorm.y,
            vLocalNorm.x * (-uFrontDir.y) + vLocalNorm.z * uFrontDir.x
          ));
          vec3 surfTint = mix(uColor.rgb, vec3(1.0), 0.35);
          float bodyStrength = min(1.0, uLightsAmt * 1.15 + 0.22 * step(0.05, uLightsAmt));

          // Left & right headlights: tight radius & fast falloff
          vec3 dHL = pCar - vec3(uHeadPos.x, uHeadPos.y, uHeadPos.z);
          float distHL = length(dHL);
          vec3 lHL = -dHL / max(distHL, 0.001);
          float haloHL = exp(-distHL * 3.8);
          float diffHL = max(dot(nCar, lHL) * 0.50 + 0.50, 0.0);
          float specHL = pow(max(dot(nCar, lHL), 0.0), 12.0) * (uGloss + 0.25) * 0.85;

          vec3 dHR = pCar - vec3(uHeadPos.x, uHeadPos.y, -uHeadPos.z);
          float distHR = length(dHR);
          vec3 lHR = -dHR / max(distHR, 0.001);
          float haloHR = exp(-distHR * 3.8);
          float diffHR = max(dot(nCar, lHR) * 0.50 + 0.50, 0.0);
          float specHR = pow(max(dot(nCar, lHR), 0.0), 12.0) * (uGloss + 0.25) * 0.85;

          float frontMask = smoothstep(1.15, 1.85, fwd);
          float frontEnergy = (haloHL * diffHL + haloHR * diffHR) * 0.95 + (haloHL * specHL + haloHR * specHR);
          vec3 headTint = vec3(0.92, 0.96, 1.0);
          col += surfTint * headTint * frontEnergy * frontMask * bodyStrength;
          col += headTint * (haloHL + haloHR) * 0.24 * frontMask * bodyStrength;

          // Full-width rear lightbar: tight radius & fast falloff
          vec3 barPt = vec3(uTailPos.x, uTailPos.y, clamp(side, -uTailPos.z, uTailPos.z));
          vec3 dTail = pCar - barPt;
          float distTail = length(dTail);
          vec3 lTail = -dTail / max(distTail, 0.001);
          float haloTail = exp(-distTail * 3.8);
          float diffTail = max(dot(nCar, lTail) * 0.55 + 0.45, 0.0);
          float specTail = pow(max(dot(nCar, lTail), 0.0), 12.0) * uGloss * 0.65;
          float rearMask = smoothstep(-1.15, -1.85, fwd);
          float rearEnergy = haloTail * (diffTail * 0.95 + specTail);
          col += surfTint * vec3(1.0, 0.16, 0.12) * rearEnergy * rearMask * bodyStrength;
        }
        float dist = length(vPos);
        float fogF = clamp((dist - 2.2) * 0.14 * uFogAmt, 0.0, 0.65);
        col = mix(col, uFogCol, fogF);
        float outAlpha = uGloss > 0.9 ? clamp(uColor.a + fresnel * 0.65 + spec * 0.75, 0.0, 0.92) : uColor.a;
        gl_FragColor = vec4(col, outAlpha);
      }
    `;
    const prog = link(vs, fs);
    this.prog = prog;
    this.aPos = gl.getAttribLocation(prog, "aPos");
    this.aNorm = gl.getAttribLocation(prog, "aNorm");
    this.uMVP = gl.getUniformLocation(prog, "uMVP");
    this.uModel = gl.getUniformLocation(prog, "uModel");
    this.uColor = gl.getUniformLocation(prog, "uColor");
    this.uGloss = gl.getUniformLocation(prog, "uGloss");
    this.uEmissive = gl.getUniformLocation(prog, "uEmissive");
    this.uSunDir = gl.getUniformLocation(prog, "uSunDir");
    this.uSunCol = gl.getUniformLocation(prog, "uSunCol");
    this.uAmbCol = gl.getUniformLocation(prog, "uAmbCol");
    this.uFogCol = gl.getUniformLocation(prog, "uFogCol");
    this.uFogAmt = gl.getUniformLocation(prog, "uFogAmt");
    this.uGlowCol = gl.getUniformLocation(prog, "uGlowCol");
    this.uGlowAmt = gl.getUniformLocation(prog, "uGlowAmt");
    this.uLightsAmt = gl.getUniformLocation(prog, "uLightsAmt");
    this.uFrontDir = gl.getUniformLocation(prog, "uFrontDir");
    this.uHeadPos = gl.getUniformLocation(prog, "uHeadPos");
    this.uTailPos = gl.getUniformLocation(prog, "uTailPos");
    this.uRoadOffset = gl.getUniformLocation(prog, "uRoadOffset");
    this.uDriving = gl.getUniformLocation(prog, "uDriving");
    this.uCharging = gl.getUniformLocation(prog, "uCharging");

    // Skybox gradient backdrop shader
    const skyVs = `attribute vec2 aP; varying vec2 vUv; void main(){ vUv = aP * 0.5 + 0.5; gl_Position = vec4(aP, 0.999, 1.0); }`;
    const skyFs = `
      precision mediump float;
      varying vec2 vUv;
      uniform vec3 uTop;
      uniform vec3 uBot;
      void main() {
        gl_FragColor = vec4(mix(uBot, uTop, smoothstep(0.15, 0.95, vUv.y)), 1.0);
      }
    `;
    this.skyProg = link(skyVs, skyFs);
    this.skyPos = gl.getAttribLocation(this.skyProg, "aP");
    this.skyTop = gl.getUniformLocation(this.skyProg, "uTop");
    this.skyBot = gl.getUniformLocation(this.skyProg, "uBot");
    this.skyBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    // Precipitation particle shader (rain streaks / snow flakes)
    const pVs = `
      attribute vec3 aPos;
      uniform mat4 uVP;
      void main() { gl_Position = uVP * vec4(aPos, 1.0); gl_PointSize = 2.8; }
    `;
    const pFs = `
      precision mediump float;
      uniform vec4 uPCol;
      void main() { gl_FragColor = uPCol; }
    `;
    this.pProg = link(pVs, pFs);
    this.pPos = gl.getAttribLocation(this.pProg, "aPos");
    this.pVP = gl.getUniformLocation(this.pProg, "uVP");
    this.pCol = gl.getUniformLocation(this.pProg, "uPCol");
    this.pBuf = gl.createBuffer();

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  _buildGroundPlane() {
    const gl = this.gl;
    const verts = [];
    const segs = 48;
    const r = 8.0;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      verts.push(0, -0.005, 0, 0, 1, 0);
      verts.push(Math.cos(a0) * r, -0.005, Math.sin(a0) * r, 0, 1, 0);
      verts.push(Math.cos(a1) * r, -0.005, Math.sin(a1) * r, 0, 1, 0);
    }
    this.groundBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.groundBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    this.groundCount = segs * 3;
  }

  _buildShadowDisc() {
    const gl = this.gl;
    const verts = [];
    const segs = 40;
    const rx = 2.45;
    const rz = 1.45;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const x0 = Math.cos(a0), z0 = Math.sin(a0);
      const x1 = Math.cos(a1), z1 = Math.sin(a1);
      // Store normalized radial coords in aNorm.xz for smooth radial falloff in shader
      verts.push(0, 0.002, 0, 0, 1, 0);
      verts.push(x0 * rx, 0.002, z0 * rz, x0, 1, z0);
      verts.push(x1 * rx, 0.002, z1 * rz, x1, 1, z1);
    }
    this.shadowBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.shadowBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    this.shadowCount = segs * 3;
  }

  _uploadPart(verts, kind, gloss = 0.35, emissive = 0.0, pivot = null) {
    const gl = this.gl;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    this.parts.push({ buf, count: verts.length / 6, kind, gloss, emissive, pivot });
  }

  _buildCarGeometry() {
    // 1. Sculpted Polestar 2 Lower Body (cross-sections along X from rear -2.25 to front +2.25)
    const bodySections = [
      // [x, halfWidth, bottomY, topY, topInset]
      [-2.22, 0.78, 0.28, 0.86, 0.08], // Rear bumper / trunk edge
      [-1.75, 0.90, 0.24, 0.90, 0.06], // Rear haunches
      [-0.85, 0.91, 0.24, 0.88, 0.05], // Mid body
      [0.45,  0.91, 0.24, 0.86, 0.05], // Front doors
      [1.35,  0.88, 0.25, 0.82, 0.07], // Front fenders
      [2.05,  0.80, 0.26, 0.68, 0.10], // Hood slope
      [2.24,  0.70, 0.28, 0.56, 0.12], // Front nose
    ];
    this._uploadPart(loftSections(bodySections), "body", 0.55, 0.0);

    // 2. Fastback Cabin / Glasshouse
    const cabinSections = [
      [-1.58, 0.68, 0.88, 0.94, 0.06], // Fastback tail
      [-0.85, 0.74, 0.86, 1.32, 0.12], // Rear roof
      [0.10,  0.75, 0.85, 1.34, 0.12], // Roof peak
      [0.85,  0.73, 0.84, 0.92, 0.08], // Windshield base
    ];
    this._uploadPart(loftSections(cabinSections), "glass", 0.85, 0.0);

    // 3. Roof Cap (painted body color)
    const roofSections = [
      [-0.82, 0.60, 1.31, 1.36, 0.04],
      [0.08,  0.61, 1.33, 1.38, 0.04],
    ];
    this._uploadPart(loftSections(roofSections), "body", 0.55, 0.0);

    // 4. Four Wheels (Tires + Alloy Rims, uploaded per-wheel with axle pivot for driving spin)
    const wheelPositions = [
      [-1.36, 0.34, -0.84],
      [-1.36, 0.34,  0.84],
      [ 1.38, 0.34, -0.84],
      [ 1.38, 0.34,  0.84],
    ];
    for (const [wx, wy, wz] of wheelPositions) {
      const tw = [];
      const rw = [];
      pushCylinderZ(tw, wx, wy, wz, 0.34, 0.24, 24);
      pushCylinderZ(rw, wx, wy, wz + (wz > 0 ? 0.02 : -0.02), 0.22, 0.23, 20);
      this._uploadPart(tw, "tire", 0.12, 0.0, [wx, wy, wz]);
      this._uploadPart(rw, "rim", 0.75, 0.0, [wx, wy, wz]);
    }

    // 5. Signature Rear Lightbar & Front Headlights
    const rearBar = [];
    pushBox(rearBar, -2.23, 0.76, 0.0, 0.03, 0.045, 1.48);
    this._uploadPart(rearBar, "tail", 0.0, 1.0);

    const headLights = [];
    pushBox(headLights, 2.23, 0.54, -0.54, 0.04, 0.05, 0.26);
    pushBox(headLights, 2.23, 0.54,  0.54, 0.04, 0.05, 0.26);
    this._uploadPart(headLights, "head", 0.0, 1.0);
  }

  _startLoop() {
    this._lastRenderAt = 0;
    this._lastInteractAt = 0;
    const tick = (now) => {
      if (!document.body.contains(this.canvas)) return;
      if (document.hidden) {
        this._lastFrame = now;
        this.rafId = requestAnimationFrame(tick);
        return;
      }
      const isDriving = this.env.lights === "driving" || (this.env.lights !== "off" && this.env.driving);
      const hasPrecip = this.env.kind === "rain" || this.env.kind === "storm" || this.env.kind === "snow";
      const interacting = this.dragging || (now - this._lastInteractAt < 1000);
      const dimmed = Boolean(window.__mmScreenDimmed) && !interacting;
      const animBusy =
        Math.abs((this.env.doorFL ? 1 : 0) - this.doorLAnim) > 0.005 ||
        Math.abs((this.env.doorFR ? 1 : 0) - this.doorRAnim) > 0.005 ||
        Math.abs((this.env.hoodOpen ? 1 : 0) - this.hoodAnim) > 0.005;
      const active = interacting || isDriving || this.env.charging || this.env.preheating || this.env.batteryPrecond || animBusy || hasPrecip;
      const minInterval = dimmed ? 1000 : interacting ? 0 : active ? 33 : 200;
      if (now - this._lastRenderAt < minInterval) {
        this.rafId = requestAnimationFrame(tick);
        return;
      }
      this._lastRenderAt = now;

      const dt = Math.min(0.25, Math.max(0.001, (now - this._lastFrame) / 1000));
      this._lastFrame = now;
      this.elapsed += dt;
      if (!this.dragging && !this.userOrbited) {
        const hero = this._heroYaw();
        const targetYaw = isDriving
          ? hero
          : hero + Math.sin(this.elapsed * 0.13) * 0.045 + Math.sin(this.elapsed * 0.21) * 0.025;
        this.yaw += (targetYaw - this.yaw) * Math.min(1, dt * 3.0);
        if (!isDriving) {
          const targetPitch = 0.26 + Math.sin(this.elapsed * 0.17) * 0.02;
          this.pitch += (targetPitch - this.pitch) * Math.min(1, dt * 3.0);
        }
      }
      if (!this.userZoomed) {
        const baseDist = isDriving ? 6.1 : 5.1;
        const targetDist = isDriving ? baseDist : baseDist + Math.sin(this.elapsed * 0.19) * 0.12;
        this.camDist += (targetDist - this.camDist) * Math.min(1, dt * 3.0);
      }
      this.render(dt);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  render(dt = 0.016) {
    const gl = this.gl;
    if (!gl) return;
    const w = this.canvas.clientWidth || 300;
    const h = this.canvas.clientHeight || 160;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const atm = computePolestarAtmosphere(this.env);

    // 1. Skybox backdrop gradient
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.skyProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuf);
    gl.enableVertexAttribArray(this.skyPos);
    gl.vertexAttribPointer(this.skyPos, 2, gl.FLOAT, false, 0, 0);
    gl.uniform3fv(this.skyTop, atm.skyTop);
    gl.uniform3fv(this.skyBot, atm.skyBot);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 2. 3D Diorama scene
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(this.prog);

    const aspect = w / h;
    const proj = p3dPerspective(0.62, aspect, 0.5, 50);
    const view = p3dLookAt([0, 1.55 * (this.camDist / 5.1), this.camDist], [0, 0.62, 0], [0, 1, 0]);
    const model = p3dMul(p3dRotateX(this.pitch * 0.35), p3dRotateY(this.yaw));
    const vp = p3dMul(proj, view);
    const mvp = p3dMul(vp, model);

    gl.uniformMatrix4fv(this.uMVP, false, mvp);
    gl.uniformMatrix4fv(this.uModel, false, model);
    gl.uniform3fv(this.uSunDir, atm.sunDir);
    gl.uniform3fv(this.uSunCol, atm.sunCol);
    gl.uniform3fv(this.uAmbCol, atm.ambCol);
    gl.uniform3fv(this.uFogCol, atm.fogCol);
    gl.uniform1f(this.uFogAmt, atm.fogAmt);
    gl.uniform2fv(this.uFrontDir, this.frontDir);
    gl.uniform3fv(this.uHeadPos, this.headPos);
    gl.uniform3fv(this.uTailPos, this.tailPos);
    gl.uniform1f(this.uRoadOffset, atm.driving ? this.elapsed * 3.8 : 0.0);
    gl.uniform1f(this.uDriving, atm.driving ? 1.0 : 0.0);

    const preheat = Boolean(this.env.preheating);
    const batPre = Boolean(this.env.batteryPrecond);
    const pulse = atm.charging ? (0.55 + 0.45 * Math.sin(this.elapsed * 2.8)) : 1.0;
    const glowCol = atm.charging ? [0.10, 1.0, 0.62] : [0.85, 0.92, 1.0];
    const lightLevel = atm.lightsLevel != null ? atm.lightsLevel : (atm.lightsOn ? 1.0 : 0.0);
    const glowAmt = atm.charging ? pulse : (lightLevel > 0 ? 0.25 + 0.50 * lightLevel : 0.0);
    gl.uniform3fv(this.uGlowCol, glowCol);
    gl.uniform1f(this.uGlowAmt, glowAmt);
    gl.uniform1f(this.uLightsAmt, lightLevel * 0.90);
    gl.uniform1f(this.uCharging, atm.charging ? 1.0 : 0.0);
    const heatPulse = preheat ? (0.55 + 0.45 * Math.sin(this.elapsed * 2.2)) : 0.0;
    const batPulse = batPre ? (0.50 + 0.50 * Math.sin(this.elapsed * 3.4)) : 0.0;

    const bodyRgb = POLESTAR_PALETTE[this.colorName] || POLESTAR_PALETTE.Thunder;
    const stride = 24;

    // Ground plane
    if (this.groundBuf) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.groundBuf);
      gl.enableVertexAttribArray(this.aPos);
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(this.aNorm);
      gl.vertexAttribPointer(this.aNorm, 3, gl.FLOAT, false, stride, 12);
      gl.uniform4f(this.uColor, 0, 0, 0, 1);
      gl.uniform1f(this.uGloss, 0.0);
      gl.uniform1f(this.uEmissive, 3.0);
      gl.drawArrays(gl.TRIANGLES, 0, this.groundCount);
    }

    // Draw 3D turntable shadow / underglow disc at y = 0.002 right under the tires
    if (this.shadowBuf) {
      gl.depthMask(false);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.shadowBuf);
      gl.enableVertexAttribArray(this.aPos);
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(this.aNorm);
      gl.vertexAttribPointer(this.aNorm, 3, gl.FLOAT, false, stride, 12);
      gl.uniform4f(this.uColor, 0, 0, 0, 1);
      gl.uniform1f(this.uGloss, 0.0);
      gl.uniform1f(this.uEmissive, 2.0);
      gl.drawArrays(gl.TRIANGLES, 0, this.shadowCount);
      gl.depthMask(true);
    }

    const wheelAngle = atm.driving ? this.elapsed * 11.0 : 0.0;
    const spinAxis = [this.frontDir[1], 0, -this.frontDir[0]];
    const lerpRate = 0.16;
    this.doorLAnim += ((this.env.doorFL ? 1 : 0) - this.doorLAnim) * lerpRate;
    this.doorRAnim += ((this.env.doorFR ? 1 : 0) - this.doorRAnim) * lerpRate;
    this.hoodAnim += ((this.env.hoodOpen ? 1 : 0) - this.hoodAnim) * lerpRate;

    for (const p of this.parts) {
      let partModel = model;
      if (atm.driving && p.pivot && !p.articulation) {
        const [px, py, pz] = p.pivot;
        const spinMat = p3dMul(p3dTranslate(px, py, pz), p3dMul(p3dAxisAngle(spinAxis, wheelAngle), p3dTranslate(-px, -py, -pz)));
        partModel = p3dMul(model, spinMat);
      } else if (p.articulation && p.pivot) {
        let ang = 0;
        let axis = [0, 1, 0];
        if (p.articulation === "door_l") {
          ang = -0.82 * this.doorLAnim;
        } else if (p.articulation === "door_r") {
          ang = 0.82 * this.doorRAnim;
        } else if (p.articulation === "hood") {
          ang = -0.52 * this.hoodAnim;
          axis = [1, 0, 0];
        }
        if (Math.abs(ang) > 0.001) {
          const [px, py, pz] = p.pivot;
          const artMat = p3dMul(p3dTranslate(px, py, pz), p3dMul(p3dAxisAngle(axis, ang), p3dTranslate(-px, -py, -pz)));
          partModel = p3dMul(model, artMat);
        }
      }
      if (partModel !== model) {
        gl.uniformMatrix4fv(this.uModel, false, partModel);
        gl.uniformMatrix4fv(this.uMVP, false, p3dMul(vp, partModel));
      } else {
        gl.uniformMatrix4fv(this.uModel, false, model);
        gl.uniformMatrix4fv(this.uMVP, false, mvp);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, p.buf);
      gl.enableVertexAttribArray(this.aPos);
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(this.aNorm);
      gl.vertexAttribPointer(this.aNorm, 3, gl.FLOAT, false, stride, 12);

      let col = [bodyRgb[0], bodyRgb[1], bodyRgb[2], 1.0];
      let emissive = p.emissive;
      if (p.kind === "glass") {
        if (preheat) {
          col = [0.07 + 0.44 * heatPulse, 0.09 + 0.19 * heatPulse, 0.13 + 0.02 * heatPulse, 1.0];
        } else {
          col = [0.07, 0.09, 0.13, 1.0];
        }
      } else if (p.kind === "tire") col = [0.10, 0.11, 0.13, 1.0];
      else if (p.kind === "rim") {
        if (batPre) {
          col = [0.76 - 0.48 * batPulse, 0.79 + 0.06 * batPulse, 0.84 + 0.16 * batPulse, 1.0];
        } else {
          col = [0.76, 0.79, 0.84, 1.0];
        }
      }
      else if (p.kind === "tail") {
        const lLvl = atm.lightsLevel != null ? atm.lightsLevel : (atm.lightsOn ? 1.0 : 0.0);
        const dim = 0.55 + 0.45 * lLvl;
        col = lLvl > 0 ? [1.0 * dim, 0.22 * dim, 0.18 * dim, 1.0] : [0.45, 0.10, 0.10, 1.0];
        emissive = lLvl > 0 ? 1.0 : 0.0;
      } else if (p.kind === "head") {
        const lLvl = atm.lightsLevel != null ? atm.lightsLevel : (atm.lightsOn ? 1.0 : 0.0);
        const dim = 0.62 + 0.38 * lLvl;
        col = lLvl > 0 ? [1.0 * dim, 0.99 * dim, 0.92 * dim, 1.0] : [0.55, 0.58, 0.62, 1.0];
        emissive = lLvl > 0 ? 1.0 : 0.0;
      } else if (p.kind === "head_glass") {
        const lLvl = atm.lightsLevel != null ? atm.lightsLevel : (atm.lightsOn ? 1.0 : 0.0);
        col = lLvl > 0 ? [0.40, 0.54, 0.70, 0.08 + 0.05 * lLvl] : [0.35, 0.46, 0.60, 0.10];
        emissive = 0.0;
      } else if (p.kind === "fixed" && p.baseColor) col = p.baseColor;

      if (p.kind === "head_glass") gl.depthMask(false);
      gl.uniform4f(this.uColor, col[0], col[1], col[2], col[3]);
      gl.uniform1f(this.uGloss, p.gloss);
      gl.uniform1f(this.uEmissive, emissive);
      gl.drawArrays(gl.TRIANGLES, 0, p.count);
      if (p.kind === "head_glass") gl.depthMask(true);
    }

    // 3. Precipitation particles (rain / storm / snow)
    if (atm.kind === "rain" || atm.kind === "storm" || atm.kind === "snow") {
      const isSnow = atm.kind === "snow";
      const fallSpeed = isSnow ? 0.8 : 4.2;
      const coords = [];
      for (const pt of this.particles) {
        pt.y -= dt * fallSpeed * pt.speed;
        if (pt.y < 0) pt.y = 4.5;
        const sway = isSnow ? Math.sin(this.elapsed * 1.5 + pt.phase) * 0.25 : 0;
        const px = pt.x + sway;
        if (isSnow) {
          coords.push(px, pt.y, pt.z);
        } else {
          coords.push(px, pt.y, pt.z, px - 0.04, pt.y + 0.22, pt.z);
        }
      }
      gl.useProgram(this.pProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.pBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(coords), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(this.pPos);
      gl.vertexAttribPointer(this.pPos, 3, gl.FLOAT, false, 0, 0);
      gl.uniformMatrix4fv(this.pVP, false, vp);
      gl.uniform4fv(this.pCol, isSnow ? [0.95, 0.97, 1.0, 0.85] : [0.68, 0.82, 1.0, 0.55]);
      gl.drawArrays(isSnow ? gl.POINTS : gl.LINES, 0, coords.length / 3);
    }

    // 4. Preheat rising cabin heat wisps (above roof, warm amber)
    if (preheat && this.pProg) {
      const heatCoords = [];
      for (let i = 0; i < 24; i++) {
        const phase = i * 1.37;
        const life = ((this.elapsed * 0.65 + (i / 24)) % 1.0);
        const y0 = 1.25 + life * 0.85;
        const y1 = y0 + 0.16;
        const sway = Math.sin(this.elapsed * 2.4 + phase) * 0.06;
        const lx = ((i % 4) - 1.5) * 0.28 + sway;
        const lz = (Math.floor(i / 4) - 2.5) * 0.26;
        const p0 = [
          model[0] * lx + model[4] * y0 + model[8] * lz + model[12],
          model[1] * lx + model[5] * y0 + model[9] * lz + model[13],
          model[2] * lx + model[6] * y0 + model[10] * lz + model[14],
        ];
        const p1 = [
          model[0] * (lx - sway * 0.4) + model[4] * y1 + model[8] * lz + model[12],
          model[1] * (lx - sway * 0.4) + model[5] * y1 + model[9] * lz + model[13],
          model[2] * (lx - sway * 0.4) + model[6] * y1 + model[10] * lz + model[14],
        ];
        heatCoords.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
      }
      gl.useProgram(this.pProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.pBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(heatCoords), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(this.pPos);
      gl.vertexAttribPointer(this.pPos, 3, gl.FLOAT, false, 0, 0);
      gl.uniformMatrix4fv(this.pVP, false, vp);
      gl.uniform4fv(this.pCol, [1.0, 0.58, 0.18, 0.45 + 0.35 * heatPulse]);
      gl.drawArrays(gl.LINES, 0, heatCoords.length / 3);
    }

    // 5. Battery preconditioning energy rails along lower sills (cool sky-blue)
    if (batPre && this.pProg) {
      const batCoords = [];
      for (const side of [-0.94, 0.94]) {
        for (let s = 0; s < 6; s++) {
          const t0 = ((this.elapsed * 0.85 + s / 6) % 1.0);
          const z0 = -1.15 + t0 * 2.15;
          const z1 = z0 + 0.22;
          const y = 0.27 + 0.02 * Math.sin(this.elapsed * 4.0 + s);
          const p0 = [
            model[0] * side + model[4] * y + model[8] * z0 + model[12],
            model[1] * side + model[5] * y + model[9] * z0 + model[13],
            model[2] * side + model[6] * y + model[10] * z0 + model[14],
          ];
          const p1 = [
            model[0] * side + model[4] * y + model[8] * z1 + model[12],
            model[1] * side + model[5] * y + model[9] * z1 + model[13],
            model[2] * side + model[6] * y + model[10] * z1 + model[14],
          ];
          batCoords.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
        }
      }
      gl.useProgram(this.pProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.pBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(batCoords), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(this.pPos);
      gl.vertexAttribPointer(this.pPos, 3, gl.FLOAT, false, 0, 0);
      gl.uniformMatrix4fv(this.pVP, false, vp);
      gl.uniform4fv(this.pCol, [0.22, 0.78, 1.0, 0.55 + 0.35 * batPulse]);
      gl.drawArrays(gl.LINES, 0, batCoords.length / 3);
    }
  }
}

function computePolestarAtmosphere(env = {}) {
  const now = new Date();
  const hour = env.minutes != null ? (Number(env.minutes) / 60) : (now.getHours() + now.getMinutes() / 60);
  const sunAngle = ((hour - 6) / 13) * Math.PI;
  let elev = Math.sin(sunAngle);
  if (env.minutes == null && env.isDay === false && elev > 0) elev = -0.35;

  const isNight = (env.minutes == null && env.isDay === false) || elev < 0.05;
  const isTwilight = !isNight && elev <= 0.28 || (elev >= -0.22 && elev < 0.05);
  const sunX = Math.cos(sunAngle) * 3.5;
  const sunY = Math.max(0.35, elev * 3.8 + 0.5);
  const sunZ = 2.2;

  const lerp = (a, b, t) => a + (b - a) * t;
  const lerp3 = (c1, c2, t) => [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
  const clamp01 = (v) => Math.max(0, Math.min(1, v));

  let skyTop, skyBot, sunCol, ambCol, fogAmt = 0.28;
  if (elev > 0.25 && (env.minutes != null || env.isDay !== false)) {
    const t = clamp01((elev - 0.25) / 0.75);
    skyTop = lerp3([0.15, 0.34, 0.62], [0.11, 0.42, 0.78], t);
    skyBot = lerp3([0.55, 0.72, 0.88], [0.62, 0.80, 0.94], t);
    sunCol = [1.0, 0.97, 0.90];
    ambCol = [0.36, 0.42, 0.50];
  } else if (elev >= -0.22) {
    const t = clamp01((elev + 0.22) / 0.47);
    skyTop = lerp3([0.05, 0.07, 0.16], [0.22, 0.28, 0.52], t);
    skyBot = lerp3([0.28, 0.16, 0.24], [0.92, 0.50, 0.28], t);
    sunCol = [1.0, 0.62, 0.32];
    ambCol = [0.24, 0.20, 0.28];
    fogAmt = 0.40;
  } else {
    skyTop = [0.02, 0.03, 0.07];
    skyBot = [0.06, 0.09, 0.17];
    sunCol = [0.35, 0.46, 0.70];
    ambCol = [0.12, 0.15, 0.24];
    fogAmt = 0.35;
  }

  const kind = env.kind || "cloudy";
  if (kind === "cloudy") {
    skyTop = lerp3(skyTop, [0.24, 0.28, 0.34], isNight ? 0.45 : 0.65);
    skyBot = lerp3(skyBot, [0.42, 0.46, 0.52], isNight ? 0.45 : 0.65);
    sunCol = lerp3(sunCol, [0.65, 0.68, 0.74], 0.55);
    fogAmt = Math.max(fogAmt, 0.48);
  } else if (kind === "fog") {
    const fc = isNight ? [0.14, 0.17, 0.22] : [0.66, 0.71, 0.76];
    skyTop = lerp3(skyTop, fc, 0.80);
    skyBot = lerp3(skyBot, fc, 0.92);
    fogAmt = 0.85;
  } else if (kind === "rain" || kind === "storm") {
    const rc = kind === "storm" ? [0.08, 0.10, 0.15] : [0.18, 0.23, 0.30];
    skyTop = lerp3(skyTop, rc, isNight ? 0.60 : 0.78);
    skyBot = lerp3(skyBot, [rc[0] + 0.12, rc[1] + 0.15, rc[2] + 0.20], 0.80);
    sunCol = lerp3(sunCol, [0.45, 0.52, 0.62], 0.70);
    fogAmt = 0.68;
  } else if (kind === "snow") {
    const sc = isNight ? [0.14, 0.18, 0.26] : [0.72, 0.78, 0.85];
    skyTop = lerp3(skyTop, sc, 0.70);
    skyBot = lerp3(skyBot, [sc[0] + 0.10, sc[1] + 0.10, sc[2] + 0.10], 0.82);
    fogAmt = 0.72;
  }

  const lightsMode = env.lights || "auto";
  const driving = lightsMode === "driving" ? true : (lightsMode === "off" || lightsMode === "parked") ? false : Boolean(env.driving);
  const charging = lightsMode === "charging" ? true : (lightsMode === "off" || lightsMode === "parked") ? false : Boolean(env.charging);
  const isDarkOrWeather = isNight || isTwilight || kind === "fog" || kind === "storm" || kind === "rain";
  let lightsLevel = 0.0;
  if (lightsMode === "on" || lightsMode === "driving") {
    lightsLevel = 1.0;
  } else if (lightsMode === "parked") {
    lightsLevel = 0.35;
  } else if (lightsMode === "off" || lightsMode === "charging") {
    lightsLevel = 0.0;
  } else {
    // Auto: full lights when driving in dark/weather, half/parked lights when parked in dark/weather
    if (driving && isDarkOrWeather) lightsLevel = 1.0;
    else if (driving) lightsLevel = 0.35;
    else if (!charging && isDarkOrWeather) lightsLevel = 0.35;
  }
  const lightsOn = lightsLevel > 0.0;
  return { skyTop, skyBot, fogCol: skyBot, fogAmt, sunDir: [sunX, sunY, sunZ], sunCol, ambCol, lightsOn, lightsLevel, charging, driving, kind };
}

function pushTri(out, a, b, c) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;
  out.push(a[0], a[1], a[2], nx, ny, nz);
  out.push(b[0], b[1], b[2], nx, ny, nz);
  out.push(c[0], c[1], c[2], nx, ny, nz);
}

function pushQuad(out, a, b, c, d) {
  pushTri(out, a, b, c);
  pushTri(out, a, c, d);
}

function loftSections(sections) {
  const out = [];
  const ring = (s) => {
    const [x, hw, by, ty, inset] = s;
    return [
      [x, by, -hw],
      [x, by,  hw],
      [x, ty,  hw - inset],
      [x, ty, -hw + inset],
    ];
  };
  const rings = sections.map(ring);
  for (let i = 0; i < rings.length - 1; i++) {
    const r0 = rings[i], r1 = rings[i + 1];
    for (let k = 0; k < 4; k++) {
      const kn = (k + 1) % 4;
      pushQuad(out, r0[k], r0[kn], r1[kn], r1[k]);
    }
  }
  // End caps
  const first = rings[0];
  pushQuad(out, first[3], first[2], first[1], first[0]);
  const last = rings[rings.length - 1];
  pushQuad(out, last[0], last[1], last[2], last[3]);
  return out;
}

function pushCylinderZ(out, cx, cy, cz, radius, width, segs) {
  const z0 = cz - width / 2, z1 = cz + width / 2;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const x0 = cx + Math.cos(a0) * radius, y0 = cy + Math.sin(a0) * radius;
    const x1 = cx + Math.cos(a1) * radius, y1 = cy + Math.sin(a1) * radius;
    pushQuad(out, [x0, y0, z0], [x1, y1, z0], [x1, y1, z1], [x0, y0, z1]);
    pushTri(out, [cx, cy, z1], [x0, y0, z1], [x1, y1, z1]);
    pushTri(out, [cx, cy, z0], [x1, y1, z0], [x0, y0, z0]);
  }
}

function pushBox(out, cx, cy, cz, sx, sy, sz) {
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const p = [
    [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz],
    [cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz],
    [cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz],
    [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz],
  ];
  pushQuad(out, p[0], p[1], p[2], p[3]);
  pushQuad(out, p[5], p[4], p[7], p[6]);
  pushQuad(out, p[4], p[0], p[3], p[7]);
  pushQuad(out, p[1], p[5], p[6], p[2]);
  pushQuad(out, p[3], p[2], p[6], p[7]);
  pushQuad(out, p[4], p[5], p[1], p[0]);
}

function p3dPerspective(fov, aspect, near, far) {
  const f = 1.0 / Math.tan(fov / 2);
  const nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}
function p3dRotateY(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
}
function p3dRotateX(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]);
}
function p3dTranslate(x, y, z) {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
}
function p3dAxisAngle(axis, a) {
  const len = Math.hypot(axis[0], axis[1], axis[2]) || 1;
  const x = axis[0] / len, y = axis[1] / len, z = axis[2] / len;
  const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  return new Float32Array([
    t*x*x + c,   t*x*y + s*z, t*x*z - s*y, 0,
    t*x*y - s*z, t*y*y + c,   t*y*z + s*x, 0,
    t*x*z + s*y, t*y*z - s*x, t*z*z + c,   0,
    0,           0,           0,           1,
  ]);
}
function p3dLookAt(eye, center, up) {
  let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return new Float32Array([
    xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1,
  ]);
}
function p3dMul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] + a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] + a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

window.Polestar3DViewer = Polestar3DViewer;

// Minimal zero-dependency GLB (glTF 2.0) parser for WebGL
function parseGlbMeshes(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  if (view.byteLength < 20 || view.getUint32(0, true) !== 0x46546C67) return null;

  let offset = 12;
  let json = null;
  let bin = null;
  while (offset + 8 <= view.byteLength) {
    const chunkLen = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    if (chunkType === 0x4E4F534A) {
      json = JSON.parse(new TextDecoder().decode(new Uint8Array(arrayBuffer, chunkStart, chunkLen)));
    } else if (chunkType === 0x004E4942) {
      bin = new DataView(arrayBuffer, chunkStart, chunkLen);
    }
    offset = chunkStart + chunkLen;
  }
  if (!json || !bin || !json.meshes) return null;

  const getAccessorData = (accIdx) => {
    const acc = json.accessors[accIdx];
    const bv = json.bufferViews[acc.bufferView];
    const byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.type] || 1;
    const count = acc.count * comps;
    if (acc.componentType === 5126) return new Float32Array(arrayBuffer, bin.byteOffset + byteOffset, count);
    if (acc.componentType === 5123) return new Uint16Array(arrayBuffer, bin.byteOffset + byteOffset, count);
    if (acc.componentType === 5125) return new Uint32Array(arrayBuffer, bin.byteOffset + byteOffset, count);
    if (acc.componentType === 5121) return new Uint8Array(arrayBuffer, bin.byteOffset + byteOffset, count);
    return null;
  };

  const nodeLocalMat = (node) => {
    if (node.matrix) return new Float32Array(node.matrix);
    const t = node.translation || [0, 0, 0];
    const r = node.rotation || [0, 0, 0, 1];
    const s = node.scale || [1, 1, 1];
    const [x, y, z, w] = r;
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    return new Float32Array([
      (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
      (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
      (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
      t[0], t[1], t[2], 1,
    ]);
  };

  const classifyMaterial = (matName) => {
    const n = matName.toLowerCase();
    if (n.includes("red_glass") || n.includes("taillight")) return "tail";
    if (n.includes("glass_light")) return "head_glass";
    if (n.includes("glass")) return "glass";
    if (n.includes("tyre") || n.includes("rubber")) return "tire";
    if (n.includes("hub") || n.includes("disk") || n.includes("rim") || n.includes("alloy")) return "rim";
    if (n.includes("lights")) return "head";
    if (n.includes("chassis") || n.includes("details") || n.includes("carpaint_black") || n.includes("alpha") || n.includes("brake")) return "fixed";
    if (n.includes("polestar") || n.includes("base") || n.includes("carpaint")) return "body";
    return "fixed";
  };

  const buckets = {};
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const ident = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);

  const detectArticulation = (name) => {
    if (!name) return "";
    if (name.includes("_ANC_Door_L_")) return "door_l";
    if (name.includes("_ANC_Door_R_")) return "door_r";
    if (name.includes("_SM_Hood_")) return "hood";
    return "";
  };

  const visitNode = (nodeIdx, parentMat, parentArt = "") => {
    const node = json.nodes?.[nodeIdx];
    if (!node) return;
    const worldMat = p3dMul(parentMat, nodeLocalMat(node));
    const articulation = detectArticulation(node.name) || parentArt;

    if (node.mesh !== undefined) {
      const mesh = json.meshes[node.mesh];
      for (const prim of mesh?.primitives || []) {
        if (prim.mode !== undefined && prim.mode !== 4) continue;
        const pos = prim.attributes?.POSITION !== undefined ? getAccessorData(prim.attributes.POSITION) : null;
        if (!pos) continue;
        const norm = prim.attributes?.NORMAL !== undefined ? getAccessorData(prim.attributes.NORMAL) : null;
        const idx = prim.indices !== undefined ? getAccessorData(prim.indices) : null;

        const mat = prim.material !== undefined ? json.materials?.[prim.material] : null;
        const kind = classifyMaterial(mat?.name || mesh.name || "");
        const bKey = articulation ? `${kind}:${articulation}` : kind;
        if (!buckets[bKey]) buckets[bKey] = [];
        const dst = buckets[bKey];

        const triCount = idx ? idx.length : pos.length / 3;
        for (let i = 0; i < triCount; i++) {
          const vi = idx ? idx[i] : i;
          const px = pos[vi * 3], py = pos[vi * 3 + 1], pz = pos[vi * 3 + 2];
          const wx = worldMat[0] * px + worldMat[4] * py + worldMat[8] * pz + worldMat[12];
          const wy = worldMat[1] * px + worldMat[5] * py + worldMat[9] * pz + worldMat[13];
          const wz = worldMat[2] * px + worldMat[6] * py + worldMat[10] * pz + worldMat[14];

          if (wx < min[0]) min[0] = wx; if (wx > max[0]) max[0] = wx;
          if (wy < min[1]) min[1] = wy; if (wy > max[1]) max[1] = wy;
          if (wz < min[2]) min[2] = wz; if (wz > max[2]) max[2] = wz;

          let nx = 0, ny = 1, nz = 0;
          if (norm) {
            const lnx = norm[vi * 3], lny = norm[vi * 3 + 1], lnz = norm[vi * 3 + 2];
            nx = worldMat[0] * lnx + worldMat[4] * lny + worldMat[8] * lnz;
            ny = worldMat[1] * lnx + worldMat[5] * lny + worldMat[9] * lnz;
            nz = worldMat[2] * lnx + worldMat[6] * lny + worldMat[10] * lnz;
            const nlen = Math.hypot(nx, ny, nz) || 1;
            nx /= nlen; ny /= nlen; nz /= nlen;
          }
          dst.push(wx, wy, wz, nx, ny, nz);
        }
      }
    }

    for (const childIdx of node.children || []) {
      visitNode(childIdx, worldMat, articulation);
    }
  };

  const scene = json.scenes?.[json.scene || 0];
  for (const rootIdx of scene?.nodes || []) {
    visitNode(rootIdx, ident, "");
  }

  const cx = (min[0] + max[0]) / 2;
  const cz = (min[2] + max[2]) / 2;
  const extent = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
  const scale = 4.4 / extent;

  const artBounds = {};
  const scaledBuckets = {};
  for (const [bKey, arr] of Object.entries(buckets)) {
    if (arr.length === 0) continue;
    const [kind, art = ""] = bKey.split(":");
    const verts = new Float32Array(arr.length);
    for (let i = 0; i < arr.length; i += 6) {
      const sx = (arr[i] - cx) * scale;
      const sy = (arr[i + 1] - min[1]) * scale;
      const sz = (arr[i + 2] - cz) * scale;
      verts[i] = sx;
      verts[i + 1] = sy;
      verts[i + 2] = sz;
      verts[i + 3] = arr[i + 3];
      verts[i + 4] = arr[i + 4];
      verts[i + 5] = arr[i + 5];
      if (art) {
        if (!artBounds[art]) {
          artBounds[art] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        }
        const b = artBounds[art];
        if (sx < b[0]) b[0] = sx; if (sx > b[3]) b[3] = sx;
        if (sy < b[1]) b[1] = sy; if (sy > b[4]) b[4] = sy;
        if (sz < b[2]) b[2] = sz; if (sz > b[5]) b[5] = sz;
      }
    }
    scaledBuckets[bKey] = { kind, art, verts };
  }

  const artPivots = {};
  for (const [art, b] of Object.entries(artBounds)) {
    if (art === "door_l") {
      artPivots[art] = [b[3], (b[1] + b[4]) / 2, b[5]];
    } else if (art === "door_r") {
      artPivots[art] = [b[0], (b[1] + b[4]) / 2, b[5]];
    } else if (art === "hood") {
      artPivots[art] = [(b[0] + b[3]) / 2, b[4], b[2]];
    }
  }

  const out = [];
  for (const { kind, art, verts } of Object.values(scaledBuckets)) {
    if (!art && (kind === "tire" || kind === "rim")) {
      // Split into 4 wheel quadrants so each wheel spins around its own axle
      const quads = [[], [], [], []];
      for (let i = 0; i < verts.length; i += 18) {
        const mx = (verts[i] + verts[i + 6] + verts[i + 12]) / 3;
        const mz = (verts[i + 2] + verts[i + 8] + verts[i + 14]) / 3;
        const qi = (mx >= 0 ? 2 : 0) + (mz >= 0 ? 1 : 0);
        for (let k = 0; k < 18; k++) quads[qi].push(verts[i + k]);
      }
      for (const q of quads) {
        if (q.length === 0) continue;
        let x0 = Infinity, y0 = Infinity, z0 = Infinity;
        let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
        for (let i = 0; i < q.length; i += 6) {
          if (q[i] < x0) x0 = q[i]; if (q[i] > x1) x1 = q[i];
          if (q[i+1] < y0) y0 = q[i+1]; if (q[i+1] > y1) y1 = q[i+1];
          if (q[i+2] < z0) z0 = q[i+2]; if (q[i+2] > z1) z1 = q[i+2];
        }
        out.push({
          verts: new Float32Array(q),
          kind,
          baseColor: null,
          pivot: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2],
        });
      }
      continue;
    }
    out.push({
      verts,
      kind,
      baseColor: kind === "fixed" ? [0.11, 0.12, 0.14, 1.0] : null,
      articulation: art || null,
      pivot: art ? (artPivots[art] || null) : null,
    });
  }
  return out;
}
