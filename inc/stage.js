/* Stage loop: reads the audible media time, asks the director for a frame and
   drives the WebGL lights, the fog and the logo. The media clock is
   authoritative, so seeks and slow frames never drift the show. */
(() => {
  const Director = window.DemeritDirector;
  const lightCanvas = document.querySelector('.stage-lights');
  const mistCanvas = document.querySelector('.atmosphere-canvas');
  const lights = window.DemeritStageLights?.create(lightCanvas);
  const atmosphere = window.DemeritAtmosphere?.create(mistCanvas);
  window.DemeritStageAtmosphere = atmosphere;
  if (lightCanvas && !lights) lightCanvas.hidden = true;
  if (mistCanvas && !atmosphere) mistCanvas.hidden = true;
  const logo = document.querySelector('.logo');
  const player = document.querySelector('.player');
  const audio = document.getElementById('music');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const IDLE_INTERVAL = 1000 / 30, MIST_INTERVAL = 1000 / 30;

  const stage = window.DemeritStage = {
    frame: null,
    // Tuning switches, also driven by the ?debug panel.
    options: { flashes: true, floor: true, intensity: 1 },
    transform: null,
    get show() { return show; },
  };
  let sound = { playing: false, advancing: false, cues: null };
  let show = null, layout = null, frameId = 0, ready = false, layoutDirty = false;
  let lastFrame = 0, lastMist = -Infinity, mistTime = 0, mistLight = .6;
  let drawnBright = NaN, drawnPunch = NaN;

  function setData(name, value) {
    if (!lightCanvas) return;
    const text = String(value);
    if (lightCanvas.dataset[name] !== text) lightCanvas.dataset[name] = text;
  }

  function measure() {
    layoutDirty = false;
    const width = innerWidth, height = innerHeight;
    const bounds = logo.getBoundingClientRect();
    const floorY = Math.min(height, player ? player.getBoundingClientRect().top : height) + 6;
    const target = [bounds.left + bounds.width * .5, bounds.top + bounds.height * .38];
    const aim = x => Math.atan2(target[1] - floorY, target[0] - x) * 180 / Math.PI;
    const left = -10, right = width + 10;
    layout = {
      eyes: [[bounds.left + bounds.width * .275, bounds.top + bounds.height * .245],
        [bounds.left + bounds.width * .59, bounds.top + bounds.height * .27]],
      // [x, y, base angle, mirror]; the right corner mirrors the director's offsets.
      floor: [[left, floorY, aim(left) - 12, 1], [left, floorY, aim(left) + 8, 1],
        [right, floorY, aim(right) + 12, -1], [right, floorY, aim(right) - 8, -1]],
      center: target,
      reach: Math.hypot(width, height) * 1.1,
      glowRadius: Math.max(9, bounds.width * .046),
      scale: Math.max(.55, Math.min(1.2, Math.min(width, height) / 800)),
    };
    lights?.resize(width, height);
    atmosphere?.resize(width, height, layout.eyes);
    lastMist = -Infinity;
    ready = true;
    schedule(true);
  }

  // Scrolling only moves fixtures; batch it into the next frame.
  function moved() {
    layoutDirty = true;
    schedule(true);
  }

  function floorForFog(frame) {
    return [0, 2].map(first => {
      const pair = [first, first + 1].map(index => {
        const [x, y, base, mirror] = layout.floor[index];
        return { x, y, angle: base + mirror * frame.floor[index].offset, fixture: frame.floor[index] };
      });
      const weight = pair[0].fixture.level + pair[1].fixture.level;
      const angle = weight > .001
        ? (pair[0].angle * pair[0].fixture.level + pair[1].angle * pair[1].fixture.level) / weight
        : pair[0].angle;
      const color = [0, 1, 2].map(channel => (pair[0].fixture.color[channel] * pair[0].fixture.level +
        pair[1].fixture.color[channel] * pair[1].fixture.level) * .55);
      return { x: pair[0].x, y: pair[0].y, angle, color };
    });
  }

  function compose(now) {
    const seconds = now / 1000;
    if (reduce.matches) return Director.idle(0, false);
    // Debug: freeze the show at a fixed song time, playing or not.
    if (show && Number.isFinite(stage.options.at)) return Director.frame(show, stage.options.at, stage.options);
    if (!sound.playing) return Director.idle(seconds, false);
    if (!show) return Director.idle(seconds, false);
    const latency = window.DemeritAudio?.latency?.() || 0;
    const time = Math.max(0, (audio.currentTime || 0) - latency * (audio.playbackRate || 1));
    let frame = Director.frame(show, time, stage.options);
    if (!sound.advancing) {
      // Buffering or seeking: hold the look, dimmed, without flashes.
      frame.eyes.forEach(item => { item.level *= .35; });
      frame.floor.forEach(item => { item.level *= .35; });
      frame.flash = 0; frame.flare = 0; frame.wash = 0; frame.haze *= .5;
    }
    if (stage.transform) frame = stage.transform(frame, time, sound.cues) || frame;
    return frame;
  }

  function draw(now) {
    frameId = 0;
    if (layoutDirty) measure();
    const animate = !reduce.matches;
    const dt = Math.min(.05, (now - (lastFrame || now)) / 1000 || 1 / 60);
    lastFrame = now;
    const frame = stage.frame = compose(now);

    lights?.render(frame, layout, animate ? now / 1000 : 0);

    if (animate) mistTime += dt;
    mistLight += (frame.haze - mistLight) * (1 - Math.exp(-dt * (frame.haze > mistLight ? 25 : 6)));
    if (atmosphere && (!animate || now - lastMist >= MIST_INTERVAL - .5)) {
      atmosphere.render(mistTime, frame.eyes.map(eye => eye.angle), mistLight, frame.eyes.map(eye => eye.level), {
        colors: frame.eyes.map(eye => eye.color),
        floor: floorForFog(frame),
        wash: frame.washColor.map(channel => channel * frame.wash * .12),
      });
      lastMist = now;
    }

    if (animate) {
      const bright = Math.round(frame.logo.bright * 100) / 100;
      if (bright !== drawnBright) { logo.style.filter = `brightness(${bright})`; drawnBright = bright; }
      const punch = Math.round(frame.logo.punch * 1000) / 1000;
      if (punch !== drawnPunch) { logo.style.transform = punch === 1 ? '' : `scale(${punch})`; drawnPunch = punch; }
    } else if (!Number.isNaN(drawnBright)) {
      logo.style.filter = ''; logo.style.transform = ''; drawnBright = drawnPunch = NaN;
    }

    setData('mode', sound.playing ? 'music' : 'idle');
    setData('look', frame.look);
    setData('tier', frame.tier);
    if (animate) schedule();
  }

  function schedule(immediate = false) {
    if (frameId || !ready || document.hidden) return;
    if (immediate || sound.playing || Number.isFinite(stage.options.at)) { frameId = requestAnimationFrame(draw); return; }
    // Idle breathing needs no more than 30 frames per second.
    const wait = Math.max(0, IDLE_INTERVAL - (performance.now() - lastFrame));
    frameId = setTimeout(() => { frameId = requestAnimationFrame(draw); }, wait);
  }
  function cancel() {
    cancelAnimationFrame(frameId); clearTimeout(frameId); frameId = 0; lastFrame = 0;
  }

  window.addEventListener('demerit:playback', event => {
    sound = event.detail;
    show = Director.prepare(sound.cues);
    cancel();
    schedule(true);
  });
  addEventListener('resize', measure, { passive: true });
  addEventListener('scroll', moved, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancel();
    else measure();
  });
  reduce.addEventListener('change', measure);
  if (lightCanvas) lightCanvas.classList.add('is-ready');
  measure();

  if (/[?&]debug\b/.test(location.search)) {
    const script = document.createElement('script');
    script.src = '/inc/stage-debug.js';
    document.head.append(script);
  }
})();
