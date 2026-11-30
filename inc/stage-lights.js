/* WebGL stage lights. Every fixture is drawn analytically in one additive pass:
   volumetric beams (halo, body, hot core, drifting dust), eye glows with an
   anamorphic flare, and a whole-stage flash. Colour, width and direction are
   free per frame; nothing is pre-rasterised. The canvas is opaque black and
   composited with mix-blend-mode: screen. */
(() => {
  const PROJECT = `
    uniform vec2 resolution;
    vec4 project(vec2 p) {
      vec2 clip = p / resolution * 2.0 - 1.0;
      return vec4(clip.x, -clip.y, 0.0, 1.0);
    }
  `;
  const BEAM_VERTEX = `
    attribute vec2 corner;
    uniform vec2 origin;
    uniform vec2 direction;
    uniform float reach;
    uniform float spread;
    varying vec2 local;
    varying float vSpread;
    varying float vReach;
    ${PROJECT}
    void main() {
      // Shared values travel as varyings: a uniform declared in both stages
      // must match precision, and phones lack highp in fragment shaders.
      vSpread = spread; vReach = reach;
      float along = mix(-40.0, reach, corner.x);
      float halfWidth = (20.0 + max(along, 0.0) * .085) * spread * 2.4;
      local = vec2(along, corner.y * halfWidth);
      gl_Position = project(origin + direction * local.x + vec2(-direction.y, direction.x) * local.y);
    }
  `;
  const BEAM_FRAGMENT = `
    precision mediump float;
    uniform vec3 color;
    uniform float level;
    uniform float time;
    varying vec2 local;
    varying float vSpread;
    varying float vReach;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                 mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    void main() {
      float a = max(local.x, 0.0);
      float x = local.y;
      // Plain squares: GLSL power with a negative base is undefined
      // and returns NaN on real GPUs, which erased every beam.
      float h = x / ((9.0 + a * .062) * vSpread);
      float b = x / ((3.0 + a * .022) * vSpread);
      float c = x / ((1.3 + a * .009) * vSpread);
      float halo = exp(-h * h);
      float body = exp(-b * b);
      float core = exp(-c * c);
      float fall = exp(-a / (vReach * .5)) * smoothstep(-26.0, 34.0, local.x);
      float dust = .76 + .24 * noise(vec2(a * .011 - time * .32, x * .035 + time * .08));
      float intensity = (halo * .3 + body * .42 + core * .5) * fall * dust;
      vec3 tint = mix(color, vec3(1.0, .95, .86), core * exp(-a / 260.0) * .7);
      gl_FragColor = vec4(tint * intensity * level, 1.0);
    }
  `;
  const GLOW_VERTEX = `
    attribute vec2 corner;
    uniform vec2 center;
    uniform float radius;
    varying vec2 local;
    varying float vRadius;
    ${PROJECT}
    void main() {
      vRadius = radius;
      local = corner * vec2(radius * 11.0, radius * 2.6);
      gl_Position = project(center + local);
    }
  `;
  const GLOW_FRAGMENT = `
    precision mediump float;
    uniform vec3 color;
    uniform float level;
    uniform float flare;
    varying vec2 local;
    varying float vRadius;
    void main() {
      float r = length(local);
      float glow = exp(-r * r / (vRadius * vRadius * .36)) * .85 + exp(-r / (vRadius * .55)) * .3;
      float streak = flare * exp(-abs(local.y) / 2.0) * exp(-abs(local.x) / (vRadius * 3.6)) * .9;
      vec3 tint = mix(color, vec3(1.0, .96, .9), .35);
      gl_FragColor = vec4(tint * (glow * level + streak), 1.0);
    }
  `;
  const FLASH_VERTEX = `
    attribute vec2 corner;
    varying vec2 uv;
    void main() { uv = corner * .5 + .5; gl_Position = vec4(corner, 0.0, 1.0); }
  `;
  const FLASH_FRAGMENT = `
    precision mediump float;
    uniform vec2 resolution;
    uniform vec2 center;
    uniform vec3 color;
    uniform float level;
    varying vec2 uv;
    void main() {
      vec2 p = vec2(uv.x, 1.0 - uv.y) * resolution;
      float d = length(p - center) / max(resolution.x, resolution.y);
      gl_FragColor = vec4(color * level * (.25 + .75 * exp(-d * d * 7.0)), 1.0);
    }
  `;

  function create(canvas) {
    if (!canvas) return null;
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false,
      stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'low-power' });
    if (!gl) return null;
    let programs = null, buffers = null, lost = false;
    let width = 1, height = 1, scale = 1;

    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      return shader;
    }
    function program(vertex, fragment, names) {
      const handle = gl.createProgram();
      const vs = compile(gl.VERTEX_SHADER, vertex), fs = compile(gl.FRAGMENT_SHADER, fragment);
      gl.attachShader(handle, vs); gl.attachShader(handle, fs);
      gl.bindAttribLocation(handle, 0, 'corner');
      gl.linkProgram(handle);
      gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(handle));
      return { handle, uniforms: Object.fromEntries(names.map(name => [name, gl.getUniformLocation(handle, name)])) };
    }
    function quad(points) {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
      return buffer;
    }
    function initialize() {
      try {
        programs = {
          beam: program(BEAM_VERTEX, BEAM_FRAGMENT, ['resolution', 'origin', 'direction', 'reach', 'spread', 'color', 'level', 'time']),
          glow: program(GLOW_VERTEX, GLOW_FRAGMENT, ['resolution', 'center', 'radius', 'color', 'level', 'flare']),
          flash: program(FLASH_VERTEX, FLASH_FRAGMENT, ['resolution', 'center', 'color', 'level']),
        };
      } catch (error) {
        console.warn('Stage lights unavailable:', error.message);
        programs = null;
        return false;
      }
      buffers = {
        beam: quad([0, -1, 1, -1, 0, 1, 0, 1, 1, -1, 1, 1]),
        square: quad([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      };
      gl.enableVertexAttribArray(0);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      return true;
    }
    if (!initialize()) return null;

    canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); lost = true; canvas.hidden = true; });
    canvas.addEventListener('webglcontextrestored', () => {
      lost = !initialize();
      canvas.hidden = lost;
      resize(width, height);
    });

    function resize(w, h) {
      width = Math.max(1, w); height = Math.max(1, h);
      // Soft light needs few pixels: CSS resolution on desktop, less on phones.
      const compact = width < 700 || matchMedia('(pointer: coarse)').matches;
      scale = compact ? .7 : 1;
      const nextWidth = Math.round(width * scale), nextHeight = Math.round(height * scale);
      if (canvas.width !== nextWidth) canvas.width = nextWidth;
      if (canvas.height !== nextHeight) canvas.height = nextHeight;
      gl.viewport(0, 0, canvas.width, canvas.height);
    }

    function use(name, buffer) {
      const { handle, uniforms } = programs[name];
      gl.useProgram(handle);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.uniform2f(uniforms.resolution, width, height);
      return uniforms;
    }

    // frame: DemeritDirector frame. layout: fixture positions in CSS pixels.
    function render(frame, layout, seconds) {
      if (lost || !programs) return;
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const beams = [];
      frame.eyes.forEach((eye, index) => beams.push([layout.eyes[index], eye.angle, eye]));
      frame.floor.forEach((fixture, index) => {
        const mount = layout.floor[index];
        if (mount) beams.push([mount, mount[2] + (mount[3] || 1) * fixture.offset, fixture]);
      });
      let uniforms = use('beam', buffers.beam);
      gl.uniform1f(uniforms.reach, layout.reach);
      gl.uniform1f(uniforms.time, seconds);
      for (const [[x, y], angle, fixture] of beams) {
        if (fixture.level < .004) continue;
        const radians = angle * Math.PI / 180;
        gl.uniform2f(uniforms.origin, x, y);
        gl.uniform2f(uniforms.direction, Math.cos(radians), Math.sin(radians));
        gl.uniform1f(uniforms.spread, fixture.width * layout.scale);
        gl.uniform3fv(uniforms.color, fixture.color);
        gl.uniform1f(uniforms.level, fixture.level);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      uniforms = use('glow', buffers.square);
      layout.eyes.forEach(([x, y], index) => {
        const level = frame.glow[index];
        if (level < .004 && frame.flare < .004) return;
        gl.uniform2f(uniforms.center, x, y);
        gl.uniform1f(uniforms.radius, layout.glowRadius * (1 + frame.flare * .35));
        gl.uniform3fv(uniforms.color, frame.eyes[index].color);
        gl.uniform1f(uniforms.level, level);
        gl.uniform1f(uniforms.flare, frame.flare * level);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      });
      if (frame.flash > .004) {
        uniforms = use('flash', buffers.square);
        gl.uniform2f(uniforms.center, layout.center[0], layout.center[1]);
        gl.uniform3fv(uniforms.color, frame.flashColor);
        gl.uniform1f(uniforms.level, frame.flash);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    }

    canvas.dataset.renderer = 'webgl-stage-lights';
    return { resize, render };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.DemeritStageLights = api;
})();
