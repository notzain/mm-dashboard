// Self-contained WebGL STL + Bambu A1 (256x256x256 mm) Build-Plate Viewer
const PLATE_SIZE = 256;

class StlBuildPlateViewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext("webgl", { antialias: true, alpha: true });
    this.yaw = 0.65;
    this.pitch = 0.55;
    this.distance = 390;
    this.dragging = false;
    this.lastX = 0;
    this.lastY = 0;
    this.meshBuffer = null;
    this.meshVertCount = 0;
    this.plateBuffer = null;
    this.plateVertCount = 0;

    if (this.gl) {
      this._initShaders();
      this._buildPlateGeometry();
      this._bindEvents();
      this.render();
    }
  }

  _initShaders() {
    const gl = this.gl;
    const vs = `
      attribute vec3 aPos;
      attribute vec3 aNorm;
      uniform mat4 uMVP;
      varying vec3 vNorm;
      void main() {
        vNorm = aNorm;
        gl_Position = uMVP * vec4(aPos, 1.0);
      }
    `;
    const fs = `
      precision mediump float;
      varying vec3 vNorm;
      uniform vec4 uColor;
      uniform float uShaded;
      void main() {
        if (uShaded < 0.5) {
          gl_FragColor = uColor;
        } else {
          vec3 light = normalize(vec3(0.45, 0.75, 0.95));
          float diff = max(dot(normalize(vNorm), light), 0.0);
          float amb = 0.35;
          gl_FragColor = vec4(uColor.rgb * (amb + diff * 0.65), uColor.a);
        }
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
    this.uColor = gl.getUniformLocation(prog, "uColor");
    this.uShaded = gl.getUniformLocation(prog, "uShaded");

    gl.enable(gl.DEPTH_TEST);
  }

  _buildPlateGeometry() {
    const gl = this.gl;
    const half = PLATE_SIZE / 2;
    const lines = [];
    const pushLine = (x1, y1, z1, x2, y2, z2) => {
      lines.push(x1, y1, z1, 0, 0, 1, x2, y2, z2, 0, 0, 1);
    };

    // 256x256 mm build plate grid (16mm / 32mm steps)
    for (let i = -half; i <= half; i += 32) {
      pushLine(i, -half, 0, i, half, 0);
      pushLine(-half, i, 0, half, i, 0);
    }
    // 256 mm Z-height bounding outline (4 corners)
    const h = PLATE_SIZE;
    pushLine(-half, -half, 0, -half, -half, h);
    pushLine(half, -half, 0, half, -half, h);
    pushLine(half, half, 0, half, half, h);
    pushLine(-half, half, 0, -half, half, h);
    pushLine(-half, -half, h, half, -half, h);
    pushLine(half, -half, h, half, half, h);
    pushLine(half, half, h, -half, half, h);
    pushLine(-half, half, h, -half, -half, h);

    this.plateBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.plateBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.STATIC_DRAW);
    this.plateVertCount = lines.length / 6;
  }

  _bindEvents() {
    this.canvas.addEventListener("mousedown", (e) => {
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    window.addEventListener("mouseup", () => { this.dragging = false; });
    window.addEventListener("mousemove", (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.yaw += dx * 0.01;
      this.pitch = Math.max(-1.4, Math.min(1.4, this.pitch + dy * 0.01));
      this.render();
    });
    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.distance = Math.max(120, Math.min(800, this.distance + e.deltaY * 0.35));
      this.render();
    }, { passive: false });
  }

  loadStlBuffer(arrayBuffer) {
    const parsed = parseStl(arrayBuffer);
    if (!parsed || parsed.count === 0) return null;

    const { data, min, max } = parsed;
    const sizeX = max[0] - min[0];
    const sizeY = max[1] - min[1];
    const sizeZ = max[2] - min[2];
    const cx = (min[0] + max[0]) / 2;
    const cy = (min[1] + max[1]) / 2;

    // Center X/Y on build plate (0,0) and sit Z=0 on the plate
    for (let i = 0; i < data.length; i += 6) {
      data[i] -= cx;
      data[i + 1] -= cy;
      data[i + 2] -= min[2];
    }

    if (this.gl) {
      const gl = this.gl;
      if (!this.meshBuffer) this.meshBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      this.meshVertCount = parsed.count;
      this.render();
    }

    const fits = sizeX <= PLATE_SIZE && sizeY <= PLATE_SIZE && sizeZ <= PLATE_SIZE;
    return { sizeX, sizeY, sizeZ, fits };
  }

  render() {
    const gl = this.gl;
    if (!gl) return;
    const w = this.canvas.clientWidth || 600;
    const h = this.canvas.clientHeight || 340;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.06, 0.07, 0.10, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const aspect = w / h;
    const proj = mat4Perspective(Math.PI / 4, aspect, 1, 2500);
    const eye = [
      this.distance * Math.cos(this.pitch) * Math.cos(this.yaw),
      this.distance * Math.cos(this.pitch) * Math.sin(this.yaw),
      this.distance * Math.sin(this.pitch) + 50,
    ];
    const view = mat4LookAt(eye, [0, 0, 30], [0, 0, 1]);
    const mvp = mat4Mul(proj, view);
    gl.uniformMatrix4fv(this.uMVP, false, mvp);

    const stride = 24;

    // Draw 256x256x256 mm build plate + volume box
    gl.bindBuffer(gl.ARRAY_BUFFER, this.plateBuffer);
    gl.enableVertexAttribArray(this.aPos);
    gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(this.aNorm);
    gl.vertexAttribPointer(this.aNorm, 3, gl.FLOAT, false, stride, 12);
    gl.uniform4f(this.uColor, 0.35, 0.45, 0.62, 0.65);
    gl.uniform1f(this.uShaded, 0.0);
    gl.drawArrays(gl.LINES, 0, this.plateVertCount);

    // Draw STL mesh
    if (this.meshBuffer && this.meshVertCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuffer);
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0);
      gl.vertexAttribPointer(this.aNorm, 3, gl.FLOAT, false, stride, 12);
      gl.uniform4f(this.uColor, 0.22, 0.74, 0.56, 1.0);
      gl.uniform1f(this.uShaded, 1.0);
      gl.drawArrays(gl.TRIANGLES, 0, this.meshVertCount);
    }
  }
}

function parseStl(buf) {
  const view = new DataView(buf);
  if (buf.byteLength < 84) return null;

  const triCount = view.getUint32(80, true);
  const expectedBinSize = 84 + triCount * 50;
  if (buf.byteLength === expectedBinSize || buf.byteLength >= expectedBinSize) {
    const header = new TextDecoder().decode(new Uint8Array(buf, 0, 5));
    if (header !== "solid" || buf.byteLength === expectedBinSize) {
      return parseBinaryStl(view, triCount);
    }
  }
  return parseAsciiStl(new TextDecoder().decode(buf));
}

function parseBinaryStl(view, triCount) {
  const data = new Float32Array(triCount * 18);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let offset = 84;
  let idx = 0;

  for (let i = 0; i < triCount; i++) {
    const nx = view.getFloat32(offset, true);
    const ny = view.getFloat32(offset + 4, true);
    const nz = view.getFloat32(offset + 8, true);
    offset += 12;

    for (let v = 0; v < 3; v++) {
      const x = view.getFloat32(offset, true);
      const y = view.getFloat32(offset + 4, true);
      const z = view.getFloat32(offset + 8, true);
      offset += 12;
      if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
      if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
      if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
      data[idx++] = x; data[idx++] = y; data[idx++] = z;
      data[idx++] = nx; data[idx++] = ny; data[idx++] = nz;
    }
    offset += 2;
  }
  return { data, count: triCount * 3, min, max };
}

function parseAsciiStl(text) {
  const verts = [];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let nx = 0, ny = 0, nz = 1;

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.startsWith("facet normal")) {
      const p = line.split(/\s+/);
      nx = parseFloat(p[2]) || 0;
      ny = parseFloat(p[3]) || 0;
      nz = parseFloat(p[4]) || 1;
    } else if (line.startsWith("vertex")) {
      const p = line.split(/\s+/);
      const x = parseFloat(p[1]) || 0;
      const y = parseFloat(p[2]) || 0;
      const z = parseFloat(p[3]) || 0;
      if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
      if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
      if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
      verts.push(x, y, z, nx, ny, nz);
    }
  }
  return { data: new Float32Array(verts), count: verts.length / 6, min, max };
}

function mat4Perspective(fov, aspect, near, far) {
  const f = 1.0 / Math.tan(fov / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function mat4LookAt(eye, center, up) {
  let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

function mat4Mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

window.StlBuildPlateViewer = StlBuildPlateViewer;
