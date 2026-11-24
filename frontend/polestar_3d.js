// Self-contained WebGL 3D Polestar 2 Fastback Turntable (multi-material shaded mesh)
const POLESTAR_PALETTE = {
  Thunder:  [0.46, 0.53, 0.60],
  Snow:     [0.92, 0.94, 0.96],
  Void:     [0.14, 0.15, 0.18],
  Midnight: [0.18, 0.29, 0.42],
  Jupiter:  [0.71, 0.65, 0.59],
};

class Polestar3DViewer {
  constructor(canvas, colorName = "Thunder") {
    this.canvas = canvas;
    this.colorName = colorName;
    this.gl = canvas.getContext("webgl", { antialias: true, alpha: true });
    this.yaw = 0.6;
    this.pitch = 0.26;
    this.camDist = 5.1;
    this.dragging = false;
    this.lastX = 0;
    this.lastY = 0;
    this.rafId = null;
    this.parts = [];

    if (this.gl) {
      this._initShaders();
      this._buildShadowDisc();
      this._buildCarGeometry();
      this._bindEvents();
      this._tryLoadGlb("/assets/polestar2.glb");
      this._startLoop();
    }
  }

  resetView() {
    this.yaw = 0.6;
    this.pitch = 0.26;
    this.camDist = 5.1;
  }

  _bindEvents() {
    this.canvas.style.cursor = "grab";
    this.canvas.addEventListener("mousedown", (e) => {
      e.stopPropagation();
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.canvas.style.cursor = "grabbing";
    });
    window.addEventListener("mouseup", () => {
      this.dragging = false;
      this.canvas.style.cursor = "grab";
    });
    window.addEventListener("mousemove", (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.yaw += dx * 0.012;
      this.pitch = Math.max(-0.2, Math.min(1.4, this.pitch + dy * 0.01));
    });
    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.camDist = Math.max(2.8, Math.min(8.5, this.camDist + e.deltaY * 0.004));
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
      for (const m of loaded) {
        const bufObj = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, bufObj);
        gl.bufferData(gl.ARRAY_BUFFER, m.verts, gl.STATIC_DRAW);
        this.parts.push({
          buf: bufObj,
          count: m.verts.length / 6,
          kind: m.kind,
          baseColor: m.baseColor,
          gloss: m.kind === "glass" ? 0.85 : 0.55,
          emissive: 0.0,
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
    const vs = `
      attribute vec3 aPos;
      attribute vec3 aNorm;
      uniform mat4 uMVP;
      uniform mat4 uModel;
      varying vec3 vNorm;
      varying vec3 vPos;
      void main() {
        vNorm = mat3(uModel) * aNorm;
        vPos = (uModel * vec4(aPos, 1.0)).xyz;
        gl_Position = uMVP * vec4(aPos, 1.0);
      }
    `;
    const fs = `
      precision mediump float;
      varying vec3 vNorm;
      varying vec3 vPos;
      uniform vec4 uColor;
      uniform float uGloss;
      uniform float uEmissive;
      void main() {
        if (uEmissive > 1.5) {
          float r = length(vNorm.xz);
          float alpha = smoothstep(1.0, 0.15, r) * 0.65;
          gl_FragColor = vec4(0.0, 0.0, 0.0, alpha);
          return;
        }
        if (uEmissive > 0.5) {
          gl_FragColor = uColor;
          return;
        }
        vec3 N = normalize(vNorm);
        vec3 L1 = normalize(vec3(2.0, 3.5, 2.5));
        vec3 L2 = normalize(vec3(-2.5, 1.5, -1.5));
        vec3 V = normalize(vec3(0.0, 1.2, 4.5) - vPos);
        float diff = max(dot(N, L1), 0.0) * 0.72 + max(dot(N, L2), 0.0) * 0.28;
        vec3 H = normalize(L1 + V);
        float spec = pow(max(dot(N, H), 0.0), 28.0) * uGloss;
        vec3 col = uColor.rgb * (0.28 + diff * 0.78) + vec3(spec);
        gl_FragColor = vec4(col, uColor.a);
      }
    `;
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog);
    gl.useProgram(prog);

    this.prog = prog;
    this.aPos = gl.getAttribLocation(prog, "aPos");
    this.aNorm = gl.getAttribLocation(prog, "aNorm");
    this.uMVP = gl.getUniformLocation(prog, "uMVP");
    this.uModel = gl.getUniformLocation(prog, "uModel");
    this.uColor = gl.getUniformLocation(prog, "uColor");
    this.uGloss = gl.getUniformLocation(prog, "uGloss");
    this.uEmissive = gl.getUniformLocation(prog, "uEmissive");
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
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

  _uploadPart(verts, kind, gloss = 0.35, emissive = 0.0) {
    const gl = this.gl;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    this.parts.push({ buf, count: verts.length / 6, kind, gloss, emissive });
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

    // 4. Four Wheels (Tires + Alloy Rims)
    const tireVerts = [];
    const rimVerts = [];
    const wheelPositions = [
      [-1.36, 0.34, -0.84],
      [-1.36, 0.34,  0.84],
      [ 1.38, 0.34, -0.84],
      [ 1.38, 0.34,  0.84],
    ];
    for (const [wx, wy, wz] of wheelPositions) {
      pushCylinderZ(tireVerts, wx, wy, wz, 0.34, 0.24, 24);
      pushCylinderZ(rimVerts, wx, wy, wz + (wz > 0 ? 0.02 : -0.02), 0.22, 0.23, 20);
    }
    this._uploadPart(tireVerts, "tire", 0.12, 0.0);
    this._uploadPart(rimVerts, "rim", 0.75, 0.0);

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
    const tick = () => {
      if (!document.body.contains(this.canvas)) return;
      if (!this.dragging) {
        this.yaw += 0.0018;
      }
      this.render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  render() {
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

    const aspect = w / h;
    const proj = p3dPerspective(0.62, aspect, 0.5, 50);
    const view = p3dLookAt([0, 1.55 * (this.camDist / 5.1), this.camDist], [0, 0.62, 0], [0, 1, 0]);
    const model = p3dMul(p3dRotateX(this.pitch * 0.35), p3dRotateY(this.yaw));
    const mvp = p3dMul(proj, p3dMul(view, model));

    gl.uniformMatrix4fv(this.uMVP, false, mvp);
    gl.uniformMatrix4fv(this.uModel, false, model);

    const bodyRgb = POLESTAR_PALETTE[this.colorName] || POLESTAR_PALETTE.Thunder;
    const stride = 24;

    // Draw 3D turntable shadow disc at y = 0.002 right under the tires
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

    for (const p of this.parts) {
      gl.bindBuffer(gl.ARRAY_BUFFER, p.buf);
      gl.enableVertexAttribArray(this.aPos);
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(this.aNorm);
      gl.vertexAttribPointer(this.aNorm, 3, gl.FLOAT, false, stride, 12);

      let col = [bodyRgb[0], bodyRgb[1], bodyRgb[2], 1.0];
      if (p.kind === "glass") col = [0.07, 0.09, 0.13, 1.0];
      else if (p.kind === "tire") col = [0.10, 0.11, 0.13, 1.0];
      else if (p.kind === "rim") col = [0.76, 0.79, 0.84, 1.0];
      else if (p.kind === "tail") col = [0.95, 0.22, 0.20, 1.0];
      else if (p.kind === "head") col = [0.95, 0.97, 1.00, 1.0];
      else if (p.kind === "fixed" && p.baseColor) col = p.baseColor;

      gl.uniform4f(this.uColor, col[0], col[1], col[2], col[3]);
      gl.uniform1f(this.uGloss, p.gloss);
      gl.uniform1f(this.uEmissive, p.emissive);
      gl.drawArrays(gl.TRIANGLES, 0, p.count);
    }
  }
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
    if (n.includes("glass")) return "glass";
    if (n.includes("tyre") || n.includes("rubber")) return "tire";
    if (n.includes("hub") || n.includes("disk") || n.includes("rim") || n.includes("alloy")) return "rim";
    if (n.includes("lights")) return "head";
    if (n.includes("chassis") || n.includes("details") || n.includes("carpaint_black") || n.includes("alpha") || n.includes("brake")) return "fixed";
    if (n.includes("polestar") || n.includes("base") || n.includes("carpaint")) return "body";
    return "fixed";
  };

  const buckets = {
    body: [], glass: [], tire: [], rim: [], tail: [], head: [], fixed: [],
  };
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const ident = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);

  const visitNode = (nodeIdx, parentMat) => {
    const node = json.nodes?.[nodeIdx];
    if (!node) return;
    const worldMat = p3dMul(parentMat, nodeLocalMat(node));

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
        const dst = buckets[kind] || buckets.fixed;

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
      visitNode(childIdx, worldMat);
    }
  };

  const scene = json.scenes?.[json.scene || 0];
  for (const rootIdx of scene?.nodes || []) {
    visitNode(rootIdx, ident);
  }

  const cx = (min[0] + max[0]) / 2;
  const cz = (min[2] + max[2]) / 2;
  const extent = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
  const scale = 4.4 / extent;

  const out = [];
  for (const [kind, arr] of Object.entries(buckets)) {
    if (arr.length === 0) continue;
    const verts = new Float32Array(arr.length);
    for (let i = 0; i < arr.length; i += 6) {
      verts[i]     = (arr[i]     - cx) * scale;
      verts[i + 1] = (arr[i + 1] - min[1]) * scale;
      verts[i + 2] = (arr[i + 2] - cz) * scale;
      verts[i + 3] = arr[i + 3];
      verts[i + 4] = arr[i + 4];
      verts[i + 5] = arr[i + 5];
    }
    out.push({
      verts,
      kind,
      baseColor: kind === "fixed" ? [0.11, 0.12, 0.14, 1.0] : null,
    });
  }
  return out;
}
