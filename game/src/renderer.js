// WebGL2 renderer: terrain chunks, the breathing sea, sky, models and particles.
import { expandQuads } from './mesher.js';
import { multiply, invert } from './mat4.js';

const TERRAIN_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aColor;
layout(location=2) in float aLight;
layout(location=3) in float aGlow;
uniform mat4 uViewProj;
out vec3 vColor; out vec3 vWorld; out float vGlow;
void main() {
  vColor = aColor;
  vWorld = aPos;
  vGlow = aGlow;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const TERRAIN_FS = `#version 300 es
precision highp float;
in vec3 vColor; in vec3 vWorld; in float vGlow;
uniform vec3 uCam; uniform vec3 uFog; uniform float uFogDensity;
uniform float uTide; uniform float uTime;
out vec4 outColor;
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main() {
  // Block tiling: a bevel at every cell edge and a sprinkle of grain.
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  vec3 an = abs(n);
  vec2 uv = an.y > 0.5 ? vWorld.xz : (an.x > 0.5 ? vWorld.zy : vWorld.xy);
  vec2 cell = fract(uv);
  float edge = min(min(cell.x, 1.0 - cell.x), min(cell.y, 1.0 - cell.y));
  float bevel = smoothstep(0.0, 0.06, edge);
  float speck = hash21(floor(uv * 7.0) + vec2(floor(vWorld.y * 5.0), 3.0));
  vec3 c = vColor * (0.87 + 0.13 * bevel) * (0.92 + 0.16 * speck);
  // Wet stone at and just above the waterline.
  float wet = 1.0 - smoothstep(uTide + 0.02, uTide + 0.9, vWorld.y);
  c *= mix(1.0, 0.66, wet * 0.8);
  // A green algae line marks the last high-water mark, so you can read how far
  // the next flood will climb.
  float algae = smoothstep(0.0, 0.08, vWorld.y - (uTide - 0.34))
              * (1.0 - smoothstep(0.10, 0.24, vWorld.y - (uTide - 0.34)));
  c = mix(c, c * vec3(0.72, 0.88, 0.70), algae * 0.55);
  if (vGlow > 0.01) {
    float pulse = 0.62 + 0.38 * sin(uTime * 2.1 + vWorld.x * 0.8 + vWorld.z * 1.4);
    c = c * (1.0 + vGlow * 0.5 * pulse) + vec3(0.03, 0.14, 0.12) * vGlow * pulse;
  }
  float d = length(vWorld - uCam);
  float f = 1.0 - exp(-pow(d * uFogDensity, 2.0));
  outColor = vec4(mix(c, uFog, clamp(f, 0.0, 1.0)), 1.0);
}`;

const SKY_VS = `#version 300 es
layout(location=0) in vec2 aPos;
uniform mat4 uInvViewProj;
out vec3 vRay;
void main() {
  vec4 far = uInvViewProj * vec4(aPos, 1.0, 1.0);
  vRay = far.xyz / far.w;
  gl_Position = vec4(aPos, 0.999999, 1.0);
}`;

const SKY_FS = `#version 300 es
precision highp float;
in vec3 vRay;
uniform vec3 uCam; uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uSun;
uniform float uTime; uniform float uMood;
out vec4 outColor;
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i), b = hash21(i + vec2(1,0)), c = hash21(i + vec2(0,1)), d = hash21(i + vec2(1,1));
  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
}
float clouds(vec2 p){
  float s = 0.0, amp = 0.5, f = 1.0;
  for (int i = 0; i < 4; i++) { s += vnoise(p * f) * amp; amp *= 0.5; f *= 2.13; }
  return s;
}
void main() {
  vec3 ray = normalize(vRay - uCam);
  float h = clamp(ray.y, -1.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55));
  float sunAmt = max(dot(ray, uSun), 0.0);
  col += vec3(1.0, 0.90, 0.68) * pow(sunAmt, 900.0) * 2.2;
  col += vec3(1.0, 0.70, 0.42) * pow(sunAmt, 10.0) * 0.30;
  col += vec3(1.0, 0.52, 0.30) * pow(sunAmt, 3.0) * 0.10;
  // A few high stars and a pale moon come out as the tide (and mood) rises.
  if (h > 0.02 && uMood > 0.55) {
    vec2 sp = floor((ray.xz / max(h, 0.08)) * 190.0);
    float star = step(0.9975, hash21(sp));
    float twinkle = 0.55 + 0.45 * sin(uTime * 2.4 + hash21(sp + 9.0) * 30.0);
    col += vec3(0.86, 0.92, 1.0) * star * twinkle * smoothstep(0.55, 0.95, uMood) * 0.85;
    float moonAmt = pow(max(dot(ray, normalize(vec3(0.42, 0.55, 0.72))), 0.0), 220.0);
    col += vec3(0.82, 0.88, 0.96) * moonAmt * smoothstep(0.5, 0.9, uMood) * 1.4;
  }
  if (h > 0.0) {
    vec2 p = uCam.xz + ray.xz * (70.0 / max(h, 0.015));
    float c = clouds(p * 0.013 + vec2(uTime * 0.005, uTime * 0.0015));
    c = smoothstep(0.46, 0.70, c) * smoothstep(0.04, 0.30, h);
    vec3 cloudCol = mix(uHorizon * 1.15 + 0.09, vec3(1.0, 0.93, 0.85), 0.55 - uMood * 0.25);
    col = mix(col, cloudCol, c * 0.72);
  }
  outColor = vec4(col, 1.0);
}`;

const WATER_VS = `#version 300 es
layout(location=0) in vec4 aPos; // xyz + depth below the surface
uniform mat4 uViewProj;
uniform float uTime;
out vec3 vWorld; out float vDepth; out vec3 vNormal;
void main() {
  vec3 p = aPos.xyz;
  float w = sin(p.x * 0.72 + uTime * 1.15) * 0.5
          + sin(p.z * 0.55 - uTime * 0.85) * 0.5
          + sin((p.x + p.z) * 0.29 + uTime * 1.6) * 0.4;
  // Analytic slope of the swell, so the glitter follows the real surface
  // instead of a flat mirror.
  float dx = cos(p.x * 0.72 + uTime * 1.15) * 0.36
           + cos((p.x + p.z) * 0.29 + uTime * 1.6) * 0.116;
  float dz = cos(p.z * 0.55 - uTime * 0.85) * 0.275
           + cos((p.x + p.z) * 0.29 + uTime * 1.6) * 0.116;
  p.y += w * 0.055;
  vWorld = p; vDepth = aPos.w;
  vNormal = normalize(vec3(-dx * 0.55, 1.0, -dz * 0.55));
  gl_Position = uViewProj * vec4(p, 1.0);
}`;

const WATER_FS = `#version 300 es
precision highp float;
in vec3 vWorld; in float vDepth; in vec3 vNormal;
uniform vec3 uCam; uniform vec3 uFog; uniform vec3 uSky; uniform vec3 uSun;
uniform float uFogDensity; uniform float uTime;
out vec4 outColor;
void main() {
  float d = length(vWorld - uCam);
  vec3 view = normalize(vWorld - uCam);
  // smoothstep edges run low-to-high: the lagoon is where depth is small.
  float shallow = 1.0 - smoothstep(0.0, 3.4, vDepth);
  vec3 deep = vec3(0.10, 0.34, 0.45);
  vec3 lagoon = vec3(0.34, 0.80, 0.74);
  vec3 col = mix(deep, lagoon, shallow);
  // Beer-Lambert absorption: the deeper the column, the faster the reds go.
  vec3 absorb = exp(-vDepth * vec3(0.62, 0.30, 0.22));
  col *= mix(vec3(0.55), absorb, 0.55);
  // Fresnel: grazing water mirrors the warm sky.
  float fres = pow(1.0 - clamp(-view.y, 0.0, 1.0), 2.4);
  col = mix(col, uSky * 1.05 + 0.05, fres * 0.7);
  // Foam: a bright lace where the water is only a hand deep.
  float foam = 1.0 - smoothstep(0.0, 0.9, vDepth);
  float lace = sin(vWorld.x * 2.3 + uTime * 1.9) * sin(vWorld.z * 2.1 - uTime * 1.4);
  foam *= 0.55 + 0.45 * lace;
  col = mix(col, vec3(0.93, 0.97, 0.94), clamp(foam, 0.0, 0.85));
  // Sun glitter off the real ripple normal.
  vec3 n = normalize(vNormal);
  float glint = pow(max(dot(reflect(view, n), uSun), 0.0), 72.0);
  col += vec3(1.0, 0.85, 0.6) * glint * 0.65;
  // A slow turquoise shimmer over the shelf, like light on a sandy floor.
  float caustic = pow(max(0.0, sin(vWorld.x * 0.9 + uTime * 0.7) * sin(vWorld.z * 0.8 - uTime * 0.55)), 6.0);
  col += vec3(0.10, 0.26, 0.22) * caustic * shallow * 0.6;
  float f = 1.0 - exp(-pow(d * uFogDensity, 2.0) * 0.45);
  col = mix(col, uFog * 0.92, clamp(f, 0.0, 1.0));
  outColor = vec4(col, mix(0.82, 0.95, shallow));
}`;

const MODEL_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aColor;
layout(location=2) in float aLight;
uniform mat4 uViewProj; uniform mat4 uModel;
out vec3 vColor; out vec3 vWorld;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vColor = aColor;
  vWorld = w.xyz;
  gl_Position = uViewProj * w;
}`;

const MODEL_FS = `#version 300 es
precision highp float;
in vec3 vColor; in vec3 vWorld;
uniform vec3 uCam; uniform vec3 uFog; uniform float uFogDensity;
out vec4 outColor;
void main() {
  float d = length(vWorld - uCam);
  float f = 1.0 - exp(-pow(d * uFogDensity, 2.0));
  outColor = vec4(mix(vColor, uFog, clamp(f, 0.0, 1.0)), 1.0);
}`;

const PART_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aColor;
layout(location=2) in float aSize;
uniform mat4 uViewProj; uniform float uScale;
out vec3 vColor;
void main() {
  vec4 clip = uViewProj * vec4(aPos, 1.0);
  gl_Position = clip;
  gl_PointSize = max(1.0, aSize * uScale / max(0.6, clip.w));
  vColor = aColor;
}`;

const PART_FS = `#version 300 es
precision highp float;
in vec3 vColor;
out vec4 outColor;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.18, length(p));
  if (a < 0.02) discard;
  outColor = vec4(vColor, a);
}`;

const QUAD_VS = `#version 300 es
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const OVERLAY_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uColor; uniform float uAlpha; uniform float uTime;
out vec4 outColor;
void main() {
  float vig = smoothstep(0.25, 0.9, length(vUv - 0.5));
  outColor = vec4(uColor, uAlpha * (0.55 + 0.45 * vig));
}`;

const LINE_VS = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uViewProj; uniform mat4 uModel;
void main(){ gl_Position = uViewProj * uModel * vec4(aPos, 1.0); }`;
const LINE_FS = `#version 300 es
precision highp float;
uniform vec3 uColor; uniform float uAlpha;
out vec4 outColor;
void main(){ outColor = vec4(uColor, uAlpha); }`;

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error('shader: ' + gl.getShaderInfoLog(sh) + '\n' + src);
  }
  return sh;
}

function makeProgram(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
  return p;
}

function collectUniforms(gl, program) {
  const out = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    out[info.name] = gl.getUniformLocation(program, info.name);
  }
  return out;
}

function normalizeVec(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is required to play Pulau Pasang.');
    this.gl = gl;
    this.canvas = canvas;
    this.prog = {
      terrain: makeProgram(gl, TERRAIN_VS, TERRAIN_FS),
      sky: makeProgram(gl, SKY_VS, SKY_FS),
      water: makeProgram(gl, WATER_VS, WATER_FS),
      model: makeProgram(gl, MODEL_VS, MODEL_FS),
      particle: makeProgram(gl, PART_VS, PART_FS),
      overlay: makeProgram(gl, QUAD_VS, OVERLAY_FS),
      line: makeProgram(gl, LINE_VS, LINE_FS),
    };
    this.uniforms = {};
    for (const [name, p] of Object.entries(this.prog)) this.uniforms[name] = collectUniforms(gl, p);

    this.chunks = new Map();
    this.chunkBuffers = new Map();
    this.waterBuf = gl.createBuffer();
    this.waterCount = 0;
    this.quadBuf = gl.createBuffer();
    this.entityBuf = gl.createBuffer();
    this.partBuf = gl.createBuffer();
    this.lineBuf = gl.createBuffer();
    this.dynBuf = gl.createBuffer();

    this.skyVao = this.makeVao([[this.quadBuf, 2]]);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    this.lineVao = this.makeVao([[this.lineBuf, 3]]);
    this.partVao = this.makeVao([[this.partBuf, 3, 3, 1]]);
    this.entityVao = this.makeVao([[this.entityBuf, 3, 3, 1]]);

    this.fogDensity = 0.0125;
    this.sun = normalizeVec([-0.62, 0.15, -0.77]);
    this.resize();
  }

  makeVao(layouts) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    for (const [buf, ...spec] of layouts) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      let offset = 0;
      const stride = spec.reduce((a, b) => a + b, 0) * 4;
      for (let i = 0; i < spec.length; i++) {
        const size = spec[i];
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride, offset);
        offset += size * 4;
      }
    }
    gl.bindVertexArray(null);
    return vao;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const w = Math.floor(this.canvas.clientWidth * dpr);
    const h = Math.floor(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    this.aspect = Math.max(1, w) / Math.max(1, h);
  }

  uploadChunk(cx, cz, quadVerts) {
    const gl = this.gl;
    const key = cx + ',' + cz;
    let entry = this.chunkBuffers.get(key);
    if (!entry) {
      entry = { buffer: gl.createBuffer(), vao: null, count: 0 };
      this.chunkBuffers.set(key, entry);
    }
    const data = expandQuads(quadVerts);
    gl.bindBuffer(gl.ARRAY_BUFFER, entry.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    entry.count = data.length / 8;
    if (!entry.vao) {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, entry.buffer);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 32, 24);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 32, 28);
      gl.bindVertexArray(null);
      entry.vao = vao;
    }
    this.chunks.set(key, entry.count);
  }

  dropChunk(cx, cz) {
    const key = cx + ',' + cz;
    const entry = this.chunkBuffers.get(key);
    if (!entry) return;
    this.gl.deleteBuffer(entry.buffer);
    this.gl.deleteVertexArray(entry.vao);
    this.chunkBuffers.delete(key);
    this.chunks.delete(key);
  }

  // Warm sunset at low water, sullen blue-grey by high water: the mood number
  // the HUD and the audio share.
  skyColors(mood) {
    const loZ = [0.10, 0.30, 0.50], hiZ = [0.07, 0.13, 0.28];
    const loH = [0.98, 0.72, 0.48], hiH = [0.58, 0.62, 0.73];
    const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    return { zenith: mix(loZ, hiZ, mood), horizon: mix(loH, hiH, mood) };
  }

  begin(view, proj, camera) {
    const gl = this.gl;
    this.viewProj = multiply(proj, view);
    this.camera = camera;
    this.resize();
    gl.clearColor(0.03, 0.07, 0.12, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.disable(gl.BLEND);
  }

  drawSky(scene) {
    const gl = this.gl;
    const { zenith, horizon } = this.skyColors(scene.mood);
    this.fog = horizon;
    gl.useProgram(this.prog.sky);
    const u = this.uniforms.sky;
    gl.uniformMatrix4fv(u.uInvViewProj, false, invert(this.viewProj));
    gl.uniform3fv(u.uCam, scene.camera.pos);
    gl.uniform3fv(u.uZenith, zenith);
    gl.uniform3fv(u.uHorizon, horizon);
    gl.uniform3fv(u.uSun, this.sun);
    gl.uniform1f(u.uTime, scene.time);
    gl.uniform1f(u.uMood, scene.mood);
    gl.depthMask(false);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.skyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
  }

  drawTerrain(scene) {
    const gl = this.gl;
    gl.useProgram(this.prog.terrain);
    const u = this.uniforms.terrain;
    gl.uniformMatrix4fv(u.uViewProj, false, this.viewProj);
    gl.uniform3fv(u.uCam, scene.camera.pos);
    gl.uniform3fv(u.uFog, this.fog);
    gl.uniform1f(u.uFogDensity, this.fogDensity);
    gl.uniform1f(u.uTide, scene.tide);
    gl.uniform1f(u.uTime, scene.time);
    for (const [key, count] of this.chunks) {
      const entry = this.chunkBuffers.get(key);
      if (!entry || count === 0) continue;
      const cx = Number(key.split(',')[0]), cz = Number(key.split(',')[1]);
      const wx = cx * 16 + 8, wz = cz * 16 + 8;
      if (Math.hypot(wx - scene.camera.pos[0], wz - scene.camera.pos[2]) > 130) continue;
      gl.bindVertexArray(entry.vao);
      gl.drawArrays(gl.TRIANGLES, 0, count);
    }
    gl.bindVertexArray(null);
  }

  // Surface quads for every flooded column: the tide is one animated sheet.
  buildWater(world, tide) {
    const gl = this.gl;
    const data = [];
    for (let z = 0; z < world.d; z++) {
      for (let x = 0; x < world.w; x++) {
        // Ground, not props: an oyster on a flooded bed must not punch a dry
        // hole in the sea surface above it.
        const top = world.groundTop(x, z);
        const depth = tide - (top + 1);
        if (depth <= 0.01) continue;
        const y = tide - 0.03;
        const p = [
          [x, y, z], [x + 1, y, z], [x + 1, y, z + 1], [x, y, z + 1],
        ];
        for (const v of [p[0], p[1], p[2], p[0], p[2], p[3]]) {
          data.push(v[0], v[1], v[2], depth);
        }
      }
    }
    this.waterCount = data.length / 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.waterBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    if (!this.waterVao) this.waterVao = this.makeVao([[this.waterBuf, 4]]);
  }

  drawWater(scene) {
    if (!this.waterVao || this.waterCount === 0) return;
    const gl = this.gl;
    gl.useProgram(this.prog.water);
    const u = this.uniforms.water;
    gl.uniformMatrix4fv(u.uViewProj, false, this.viewProj);
    gl.uniform3fv(u.uCam, scene.camera.pos);
    gl.uniform3fv(u.uFog, this.fog);
    gl.uniform3fv(u.uSky, this.skyColors(scene.mood).zenith);
    gl.uniform3fv(u.uSun, this.sun);
    gl.uniform1f(u.uFogDensity, this.fogDensity);
    gl.uniform1f(u.uTime, scene.time);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(this.waterVao);
    gl.drawArrays(gl.TRIANGLES, 0, this.waterCount);
    gl.bindVertexArray(null);
    gl.enable(gl.CULL_FACE);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  drawModels(scene) {
    if (!scene.models || scene.models.length === 0) return;
    const gl = this.gl;
    gl.useProgram(this.prog.model);
    const u = this.uniforms.model;
    gl.uniformMatrix4fv(u.uViewProj, false, this.viewProj);
    gl.uniform3fv(u.uCam, scene.camera.pos);
    gl.uniform3fv(u.uFog, this.fog);
    gl.uniform1f(u.uFogDensity, this.fogDensity);
    gl.bindVertexArray(this.entityVao);
    for (const m of scene.models) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.entityBuf);
      gl.bufferData(gl.ARRAY_BUFFER, m.vertices, gl.DYNAMIC_DRAW);
      gl.uniformMatrix4fv(u.uModel, false, m.matrix);
      gl.drawArrays(gl.TRIANGLES, 0, m.vertices.length / 7);
    }
    gl.bindVertexArray(null);
  }

  // The tide chisel in the player's hands: drawn over the world, no depth.
  drawHand(models) {
    if (!models || models.length === 0) return;
    const gl = this.gl;
    gl.useProgram(this.prog.model);
    const u = this.uniforms.model;
    gl.uniformMatrix4fv(u.uViewProj, false, this.viewProj);
    gl.uniform3fv(u.uCam, this.camera.pos);
    gl.uniform3fv(u.uFog, this.fog);
    gl.uniform1f(u.uFogDensity, 0.0001);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.bindVertexArray(this.entityVao);
    for (const m of models) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.entityBuf);
      gl.bufferData(gl.ARRAY_BUFFER, m.vertices, gl.DYNAMIC_DRAW);
      gl.uniformMatrix4fv(u.uModel, false, m.matrix);
      gl.drawArrays(gl.TRIANGLES, 0, m.vertices.length / 7);
    }
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
  }

  drawParticles(scene) {
    if (!scene.particles || scene.particles.length === 0) return;
    const gl = this.gl;
    const arr = new Float32Array(scene.particles.length * 7);
    let o = 0;
    for (const p of scene.particles) {
      arr[o++] = p.x; arr[o++] = p.y; arr[o++] = p.z;
      arr[o++] = p.r; arr[o++] = p.g; arr[o++] = p.b;
      arr[o++] = p.size;
    }
    gl.useProgram(this.prog.particle);
    const u = this.uniforms.particle;
    gl.uniformMatrix4fv(u.uViewProj, false, this.viewProj);
    gl.uniform1f(u.uScale, this.canvas.height * 0.55);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.partBuf);
    gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.bindVertexArray(this.partVao);
    gl.drawArrays(gl.POINTS, 0, scene.particles.length);
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  drawHighlight(hit) {
    if (!hit) return;
    const gl = this.gl;
    const e = 0.002, s = 1.004;
    const x0 = hit.x - e, y0 = hit.y - e, z0 = hit.z - e;
    const x1 = hit.x + s, y1 = hit.y + s, z1 = hit.z + s;
    const L = [
      [x0, y0, z0, x1, y0, z0], [x1, y0, z0, x1, y0, z1], [x1, y0, z1, x0, y0, z1], [x0, y0, z1, x0, y0, z0],
      [x0, y1, z0, x1, y1, z0], [x1, y1, z0, x1, y1, z1], [x1, y1, z1, x0, y1, z1], [x0, y1, z1, x0, y1, z0],
      [x0, y0, z0, x0, y1, z0], [x1, y0, z0, x1, y1, z0], [x1, y0, z1, x1, y1, z1], [x0, y0, z1, x0, y1, z1],
    ];
    const data = [];
    for (const seg of L) data.push(...seg);
    gl.useProgram(this.prog.line);
    const u = this.uniforms.line;
    gl.uniformMatrix4fv(u.uViewProj, false, this.viewProj);
    gl.uniformMatrix4fv(u.uModel, false, IDENTITY);
    gl.uniform3fv(u.uColor, [0.95, 0.98, 0.92]);
    gl.uniform1f(u.uAlpha, 0.85);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    gl.bindVertexArray(this.lineVao);
    gl.drawArrays(gl.LINES, 0, data.length / 3);
    gl.bindVertexArray(null);
  }

  // Full-screen tint: the underwater wash and the hurt flash.
  drawOverlay(color, alpha) {
    const gl = this.gl;
    gl.useProgram(this.prog.overlay);
    const u = this.uniforms.overlay;
    gl.uniform3fv(u.uColor, color);
    gl.uniform1f(u.uAlpha, alpha);
    gl.uniform1f(u.uTime, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.bindVertexArray(this.skyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
}
