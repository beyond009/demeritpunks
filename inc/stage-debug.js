/* ?debug: lighting timeline, live readout, tuning switches and an A/B toggle
   against the old baked score (only while the raw analysis JSON, which still
   carries the baked channels, is served — i.e. in development). */
(() => {
  const stage = window.DemeritStage;
  const audio = document.getElementById('music');
  if (!stage || !audio) return;
  const LOOK_COLORS = { dark: '#2b3a55', pulse: '#a8641d', scan: '#c98a2e', fan: '#c0291b', swing: '#e0512a', chase: '#f2ead8' };

  const panel = document.createElement('aside');
  panel.className = 'stage-debug';
  panel.innerHTML = `
    <style>
      .stage-debug { position: fixed; z-index: 9; top: 12px; right: 12px; width: min(420px, calc(100vw - 24px));
        padding: 10px 12px; background: #0b0806ee; border: 1px solid #92857880; color: #d8cbb7;
        font: 12px/1.5 ui-monospace, Menlo, monospace; }
      .stage-debug canvas { display: block; width: 100%; height: 46px; margin: 8px 0; cursor: pointer; }
      .stage-debug label { margin-right: 10px; white-space: nowrap; }
      .stage-debug output { display: block; white-space: pre; min-height: 3em; }
      .stage-debug .legend span { display: inline-block; margin-right: 8px; }
      .stage-debug .legend i { display: inline-block; width: 9px; height: 9px; margin-right: 3px; vertical-align: -1px; }
    </style>
    <strong>Lighting debug</strong>
    <output></output>
    <canvas width="840" height="92" aria-label="Lighting timeline, click to seek"></canvas>
    <div class="legend">${Object.entries(LOOK_COLORS).map(([name, color]) => `<span><i style="background:${color}"></i>${name}</span>`).join('')}</div>
    <div>
      <label><input type="checkbox" data-option="flashes" checked> flashes</label>
      <label><input type="checkbox" data-option="floor" checked> floor beams</label>
      <label><input type="checkbox" data-classic> classic (A/B)</label>
    </div>
    <label>intensity <input type="range" min="0.3" max="1.5" step="0.05" value="1" data-intensity></label>
  `;
  document.body.append(panel);
  const output = panel.querySelector('output');
  const canvas = panel.querySelector('canvas');
  const context = canvas.getContext('2d');

  panel.querySelectorAll('[data-option]').forEach(input => input.addEventListener('change', () => {
    stage.options[input.dataset.option] = input.checked;
  }));
  panel.querySelector('[data-intensity]').addEventListener('input', event => {
    stage.options.intensity = Number(event.target.value);
  });

  const classic = panel.querySelector('[data-classic]');
  let scoreLoaded = null;
  function loadScore() {
    scoreLoaded ??= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/inc/light-score.js';
      script.onload = resolve; script.onerror = reject;
      document.head.append(script);
    });
    return scoreLoaded;
  }
  classic.addEventListener('change', async () => {
    if (!classic.checked) { stage.transform = null; return; }
    await loadScore();
    const amber = window.DemeritDirector.COLORS.amber;
    stage.transform = (frame, time, cues) => {
      if (!cues?.channels) return frame;
      const score = window.DemeritScore.read(cues, time);
      if (score.version !== 3) return frame;
      return { ...frame, look: 'classic',
        eyes: score.levels.map((level, index) => ({ angle: score.angles[index], level, color: amber, width: 1 })),
        floor: frame.floor.map(item => ({ ...item, level: 0 })),
        glow: score.levels, flare: 0, flash: 0, wash: 0, haze: score.haze,
        logo: { bright: .65, punch: 1 }, mouth: 0 };
    };
  });

  canvas.addEventListener('click', event => {
    const show = stage.show;
    if (!show) return;
    const bounds = canvas.getBoundingClientRect();
    audio.currentTime = (event.clientX - bounds.left) / bounds.width * show.duration;
  });

  let drawnShow = null;
  const timeline = document.createElement('canvas');
  function paintTimeline(show) {
    timeline.width = canvas.width; timeline.height = canvas.height;
    const g = timeline.getContext('2d');
    const x = time => time / show.duration * timeline.width;
    g.fillStyle = '#000'; g.fillRect(0, 0, timeline.width, timeline.height);
    for (const phrase of show.phrases) {
      g.fillStyle = LOOK_COLORS[phrase.look] || '#444';
      const top = 70 - (phrase.tier + 1) * 18;
      g.fillRect(x(phrase.start), top, Math.max(1, x(phrase.end) - x(phrase.start) - 1), 72 - top);
    }
    g.fillStyle = '#000';
    for (const blackout of show.blackouts) g.fillRect(x(blackout.start), 0, Math.max(2, x(blackout.end) - x(blackout.start)), 72);
    g.fillStyle = '#fff';
    for (const flash of show.flashes) g.fillRect(x(flash.time), 74, 2, 6 + flash.strength * 10);
    drawnShow = show;
  }

  function tick() {
    const show = stage.show, frame = stage.frame;
    if (show && show !== drawnShow) paintTimeline(show);
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (show) {
      context.drawImage(timeline, 0, 0);
      context.fillStyle = '#5cf';
      context.fillRect(audio.currentTime / show.duration * canvas.width - 1, 0, 3, canvas.height);
    }
    if (frame) {
      const levels = values => values.map(value => value.toFixed(2)).join(' ');
      output.textContent = `t ${audio.currentTime.toFixed(2)}s  look ${frame.look}  tier ${frame.tier}  beat ${frame.beat}  bar ${frame.bar}\n` +
        `eyes ${levels(frame.eyes.map(eye => eye.level))}  floor ${levels(frame.floor.map(item => item.level))}\n` +
        `flash ${frame.flash.toFixed(2)}  haze ${frame.haze.toFixed(2)}  mouth ${frame.mouth.toFixed(2)}  latency ${Math.round((window.DemeritAudio?.latency?.() || 0) * 1000)}ms`;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();
