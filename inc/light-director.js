/* Light director: turns the offline music analysis (beats, bars, drum hits,
   phrases) into one stage frame. It is pure: frame(show, t) depends only on the
   song and the time, so seeking is exact and a moment always looks the same.

   Fixtures: two eye beams, four floor beams (two per bottom corner), eye
   glows/flare, a whole-stage flash, fog wash, logo brightness/punch and a
   mouth smoke burst. Flashes are capped at three per second (WCAG 2.3.1). */
(() => {
  const COLORS = {
    amber: [1, .58, .18], red: [1, .12, .05], white: [1, .93, .82], ice: [.5, .72, 1],
  };
  const FLASH_GAP = .34;
  const POSES = {
    parallel: [145, 145], mirror: [35, 35], v: [150, 30], cross: [62, 118], up: [232, 308],
  };

  const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
  const mix = (a, b, t) => a + (b - a) * t;
  const mixColor = (a, b, t) => a.map((value, index) => mix(value, b[index], clamp(t)));
  const easeOut = x => 1 - (1 - clamp(x)) ** 3;
  const finite = value => Number.isFinite(value);

  // Linear attack, exponential release. Zero before the event.
  function envelope(age, attack, decay) {
    if (!(age >= 0)) return 0;
    if (age < attack) return age / attack;
    return Math.exp(-(age - attack) / decay);
  }

  // First index whose time is greater than t.
  function upper(list, t, key) {
    let low = 0, high = list.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if ((key ? list[mid][key] : list[mid]) <= t) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  function seedOf(cues) {
    let hash = 2166136261;
    const text = `${Math.round((cues.duration || 0) * 1000)}:${cues.beats?.length || 0}`;
    for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
    return hash >>> 0;
  }

  const cache = new WeakMap();
  function prepare(cues) {
    if (!cues || typeof cues !== 'object') return null;
    if (cache.has(cues)) return cache.get(cues);
    let show = null;
    try { show = build(cues); } catch { show = null; }
    cache.set(cues, show);
    return show;
  }

  function build(cues) {
    const duration = cues.duration;
    const times = list => (Array.isArray(list) ? list : []).filter(finite).sort((a, b) => a - b);
    const events = list => (Array.isArray(list) ? list : [])
      .filter(event => event && finite(event.time))
      // side: −1 both heads, 0 left, 1 right (as written by analyze_music.py)
      .map(event => ({ time: event.time, type: event.type, side: [0, 1].includes(event.side) ? event.side : -1,
        strength: clamp(finite(event.strength) ? event.strength : .5) }))
      .sort((a, b) => a.time - b.time);
    const beats = times(cues.beats);
    if (!(duration > 0) || beats.length < 4) return null;
    const downbeats = times(cues.downbeats).length >= 2 ? times(cues.downbeats) : beats.filter((_, index) => index % 4 === 0);
    const accents = events(cues.accents);
    const details = events(cues.details);
    const crashes = details.filter(event => event.type === 'cymbal');
    const sparkles = details.filter(event => event.type === 'cymbal-texture');
    const answers = details.filter(event => event.type === 'backbeat' && event.side >= 0);
    const fills = [...accents.filter(event => event.type === 'fill'), ...details.filter(event => event.type === 'fill')]
      .sort((a, b) => a.time - b.time);
    const seed = seedOf(cues);

    // Phrase tiers come from each phrase's rank inside its own song, so every
    // song has its own verses and peaks instead of one global threshold.
    const raw = (Array.isArray(cues.phrases) ? cues.phrases : [])
      .filter(phrase => phrase && finite(phrase.start) && finite(phrase.end) && phrase.end > phrase.start)
      .sort((a, b) => a.start - b.start);
    const energyOf = phrase => finite(phrase.context?.energy) ? phrase.context.energy : finite(phrase.energy) ? phrase.energy : 0;
    const ranked = raw.filter(phrase => phrase.kind !== 'quiet').map(energyOf).sort((a, b) => a - b);
    const rank = energy => ranked.length < 2 ? .5 : upper(ranked, energy - 1e-9) / (ranked.length - 1);
    const secondary = ['red', 'ice', 'red', 'white'][seed % 4];
    const phrases = [];
    let run = 0;
    raw.forEach((phrase, index) => {
      const quiet = phrase.kind === 'quiet';
      const position = rank(energyOf(phrase));
      const tier = quiet ? -1 : phrase.kind === 'dense' || position >= .67 ? 2 : position >= .3 ? 1 : 0;
      const previous = phrases.at(-1);
      run = previous && previous.tier === tier ? run + 1 : 0;
      let look = 'dark';
      if (phrase.kind === 'fill') look = 'chase';
      else if (tier === 0) look = 'pulse';
      else if (tier === 1) look = 'scan';
      else if (tier === 2) look = ((run >> 1) + seed) % 2 ? 'swing' : 'fan';
      phrases.push({ start: phrase.start, end: phrase.end, kind: phrase.kind, tier, look,
        variant: (index + seed) % 2, entrance: finite(phrase.entrance) ? phrase.entrance : null,
        energy: energyOf(phrase), secondary });
    });

    const beatAt = t => {
      const index = clamp(upper(beats, t), 1, beats.length - 1);
      return clamp(beats[index] - beats[index - 1], .2, 1.2);
    };

    // Moments: blackout → flash. Entrances, chorus starts and real impacts.
    const flashes = [], blackouts = [], bursts = [];
    phrases.forEach((phrase, index) => {
      const previous = phrases[index - 1];
      const at = phrase.entrance ?? phrase.start;
      const entering = phrase.tier >= 0 && (!previous || previous.tier < 0 || phrase.entrance !== null);
      const lifting = phrase.tier === 2 && previous && previous.tier >= 0 && previous.tier < 2;
      if (!entering && !lifting) return;
      const hold = entering ? clamp(beatAt(at), .2, .5) : clamp(beatAt(at) * .5, .12, .3);
      if (at - hold > 0) blackouts.push({ start: at - hold, end: at });
      flashes.push({ time: at, strength: entering ? 1 : .8, type: entering ? 'impact' : 'lift' });
      bursts.push(at);
    });
    for (const accent of accents) if (accent.type === 'impact') flashes.push({ time: accent.time, strength: 1, type: 'impact' });
    for (const crash of crashes) {
      const phrase = phrases[upper(phrases, crash.time, 'start') - 1];
      if (phrase && phrase.tier >= 1 && crash.strength >= .45) flashes.push({ time: crash.time, strength: .4 + crash.strength * .3, type: 'crash' });
    }
    for (const fill of fills) {
      const phrase = phrases[upper(phrases, fill.time, 'start') - 1];
      if (phrase?.look === 'chase') flashes.push({ time: fill.time, strength: .35, type: 'fill' });
    }
    flashes.sort((a, b) => a.time - b.time);
    const safe = [];
    for (const flash of flashes) {
      const last = safe.at(-1);
      if (!last || flash.time - last.time >= FLASH_GAP) safe.push(flash);
      else if (flash.strength > last.strength && (safe.length < 2 || flash.time - safe.at(-2).time >= FLASH_GAP)) safe[safe.length - 1] = flash;
    }

    return { duration, beats, downbeats, accents, answers, crashes, sparkles, fills, phrases, seed,
      flashes: safe, blackouts, bursts: [...new Set(bursts)].sort((a, b) => a - b).map(time => ({ time })) };
  }

  // Sum of recent events within a window, each through an envelope.
  function recent(list, t, window, weigh) {
    let total = 0;
    for (let index = upper(list, t, 'time') - 1; index >= 0; index--) {
      const age = t - list[index].time;
      if (age > window) break;
      total += weigh(list[index], age, index);
    }
    return total;
  }

  function idle(seconds, paused) {
    const breath = .88 + Math.sin(seconds / 1.8) * .1;
    const level = paused ? .3 : breath * .72;
    const beam = angle => ({ angle, level, color: COLORS.amber, width: 1 });
    return {
      look: paused ? 'paused' : 'idle', tier: -1, scene: 'idle',
      eyes: [beam(145), beam(145)],
      floor: [0, 1, 2, 3].map(() => ({ offset: 0, level: 0, color: COLORS.amber, width: 1 })),
      glow: [level, level], flare: 0, flash: 0, flashColor: COLORS.white,
      wash: 0, washColor: COLORS.amber, haze: paused ? .32 : breath * .7,
      logo: { bright: .62, punch: 1 }, mouth: 0, beat: 0, bar: 0,
    };
  }

  function frame(show, time, options = {}) {
    if (!show) return idle(time, false);
    const t = clamp(finite(time) ? time : 0, 0, show.duration);
    const { beats, downbeats, phrases } = show;
    const phrase = phrases[upper(phrases, t, 'start') - 1];
    const current = phrase && t <= phrase.end ? phrase
      : { look: 'dark', tier: -1, kind: 'quiet', variant: 0, secondary: phrases[0]?.secondary || 'red' };

    const beatIndex = upper(beats, t) - 1;
    const beatStart = beatIndex >= 0 ? beats[beatIndex] : 0;
    const beatLength = clamp((beats[beatIndex + 1] ?? beatStart + .5) - beatStart, .2, 1.2);
    const beatPhase = beatIndex >= 0 ? clamp((t - beatStart) / beatLength) : 0;
    const barIndex = upper(downbeats, t) - 1;
    const barStart = barIndex >= 0 ? downbeats[barIndex] : 0;
    const barLength = clamp((downbeats[barIndex + 1] ?? barStart + beatLength * 4) - barStart, .4, 5);
    const barPhase = barIndex >= 0 ? clamp((t - barStart) / barLength) : 0;
    const sinceBeat = t - beatStart, sinceBar = t - barStart;

    // Drum hits per side. side −1 left, 1 right, 0 both.
    const decay = current.tier >= 2 ? .16 : .2;
    const hits = [0, 0];
    let punch = 0;
    recent(show.accents, t, .9, (accent, age) => {
      const value = envelope(age, .012, accent.type === 'impact' ? .32 : decay) * (.55 + .45 * accent.strength);
      if (accent.side !== 1) hits[0] = Math.max(hits[0], value);
      if (accent.side !== 0) hits[1] = Math.max(hits[1], value);
      if (accent.type === 'impact' || accent.type === 'kick') punch = Math.max(punch, value * (accent.type === 'impact' ? 1 : .35));
      return 0;
    });
    // Snare answers on 2/4 light one head at a time, a step below the main hits.
    recent(show.answers, t, .5, (answer, age) => {
      hits[answer.side] = Math.max(hits[answer.side], envelope(age, .01, .09) * (.4 + .3 * answer.strength));
      return 0;
    });
    const hit = Math.max(hits[0], hits[1]);
    const sparkle = Math.min(1, recent(show.sparkles, t, .5, (event, age) => envelope(age, .008, .09) * event.strength));
    const crash = Math.min(1, recent(show.crashes, t, 1.6, (event, age) => envelope(age, .01, .45) * event.strength));
    const flash = options.flashes === false ? 0
      : Math.min(1, recent(show.flashes, t, 1, (event, age) => envelope(age, .008, event.type === 'impact' ? .16 : .1) * event.strength));

    const secondary = COLORS[current.secondary] || COLORS.red;
    const hot = (base, amount) => mixColor(base, COLORS.white, amount);
    const beam = (angle, level, color, width = 1) => ({ angle, level: clamp(level), color, width });
    const floorBeam = (offset, level, color, width = 1) => ({ offset, level: clamp(level), color, width });
    const pose = (name, mirrored) => {
      const [left, right] = POSES[name];
      return mirrored ? [180 - right, 180 - left] : [left, right];
    };
    const snap = (from, to, age, length = .14) => from.map((value, index) => mix(value, to[index], easeOut(age / length)));

    let eyes, floor, haze, wash = crash * .35, washColor = mixColor(COLORS.amber, COLORS.white, .4);
    let bright = .55 + .3 * hit, flare = hit * .6;
    const look = current.look;

    if (look === 'dark') {
      const sway = Math.sin(t * Math.PI * 2 / 14);
      const level = .13 + .05 * Math.sin(t * Math.PI * 2 / 7);
      const color = mixColor(COLORS.amber, COLORS.ice, .55);
      eyes = [beam(145 + 10 * sway, level + hits[0] * .3, color, 1.15), beam(145 + 10 * Math.sin(t * Math.PI * 2 / 14 + 1.2), level + hits[1] * .3, color, 1.15)];
      floor = [0, 1, 2, 3].map(() => floorBeam(0, 0, color));
      haze = .2 + hit * .15; bright = .42 + hit * .15; flare = 0;
    } else if (look === 'pulse') {
      const base = pose(current.variant ? 'mirror' : 'parallel');
      const sway = Math.sin((barIndex + barPhase) * Math.PI / 2) * 7;
      eyes = [0, 1].map(side => beam(base[side] + sway, .1 + .9 * hits[side], hot(COLORS.amber, hits[side] * .45)));
      floor = [0, 1, 2, 3].map(index => floorBeam(index % 2 ? 14 : -8, .08 + sparkle * .25, secondary, 1.3));
      haze = .32 + hit * .3;
    } else if (look === 'scan') {
      const base = pose('v', current.variant);
      const sway = Math.sin((barIndex + barPhase) * Math.PI / 2) * 14;
      eyes = [beam(base[0] - sway, .12 + .88 * hits[0], hot(COLORS.amber, hits[0] * .5)),
        beam(base[1] + sway, .12 + .88 * hits[1], hot(COLORS.amber, hits[1] * .5))];
      const sweep = Math.sin(((barIndex + barPhase) / 2) * Math.PI * 2) * 22;
      floor = [0, 1, 2, 3].map(index => floorBeam((index % 2 ? 12 : -12) + (index < 2 ? sweep : -sweep),
        .26 + .4 * hit + sparkle * .25, hot(secondary, sparkle * .3), 2.1));
      haze = .45 + hit * .3;
    } else if (look === 'fan') {
      const poses = [pose('v', current.variant), pose('up', current.variant)];
      const from = poses[(barIndex + 1) % 2], to = poses[barIndex % 2];
      const angles = snap(from, to, sinceBar);
      eyes = [0, 1].map(side => beam(angles[side], .2 + .8 * hits[side], hot(COLORS.amber, hits[side] * .7), .9));
      const open = beatIndex % 2 ? easeOut(sinceBeat / .1) : 1 - easeOut(sinceBeat / .1);
      floor = [0, 1, 2, 3].map(index => floorBeam((index % 2 ? 1 : -1) * (5 + 26 * open),
        .32 + .55 * hit, hot(COLORS.red, hit * .35), 1.35));
      haze = .62 + hit * .35; bright = .6 + .35 * hit; flare = hit;
    } else if (look === 'swing') {
      const phase = (barIndex + barPhase) * Math.PI;
      const center = pose('v', current.variant);
      eyes = [beam(center[0] + 32 * Math.sin(phase), .2 + .8 * hits[0], hot(COLORS.amber, hits[0] * .7), .9),
        beam(center[1] - 32 * Math.sin(phase), .2 + .8 * hits[1], hot(COLORS.amber, hits[1] * .7), .9)];
      floor = [0, 1, 2, 3].map(index => floorBeam(34 * Math.sin(phase + (index % 2) * .5) + (index % 2 ? 6 : -6),
        .32 + .55 * hit, hot(secondary, hit * .35), 1.45));
      haze = .62 + hit * .35; bright = .6 + .35 * hit; flare = hit;
    } else {
      // chase: each fill hit lights the next fixture in turn
      const index = upper(show.fills, t, 'time') - 1;
      const last = show.fills[index];
      const age = last ? t - last.time : Infinity;
      const active = index >= 0 ? index % 6 : -1;
      const level = slot => slot === active ? envelope(age, .008, .14) : .04;
      eyes = [beam(110, level(0), COLORS.white, .7), beam(70, level(1), COLORS.white, .7)];
      floor = [0, 1, 2, 3].map(slot => floorBeam(slot % 2 ? 4 : -4, level(slot + 2), COLORS.white, .9));
      haze = .4 + envelope(age, .008, .14) * .4; flare = envelope(age, .008, .14);
    }

    // Contrast: dark just before an entrance, then the hit.
    const blackout = show.blackouts.find(window => t >= window.start && t < window.end);
    if (blackout) {
      const depth = easeOut((t - blackout.start) / .06);
      const keep = 1 - depth * .96;
      eyes.forEach(item => { item.level *= keep; });
      floor.forEach(item => { item.level *= keep; });
      haze *= 1 - depth * .75; bright = mix(bright, .3, depth); wash = 0; flare = 0;
    }
    if (options.floor === false) floor.forEach(item => { item.level = 0; });

    const impact = Math.min(1, recent(show.flashes, t, 1, (event, age) => event.type === 'impact' ? envelope(age, .01, .3) : 0));
    const mouth = Math.min(1, recent(show.bursts, t, 4, (event, age) => envelope(age, .12, 1.3)));
    const intensity = finite(options.intensity) ? options.intensity : 1;
    if (intensity !== 1) {
      eyes.forEach(item => { item.level = clamp(item.level * intensity); });
      floor.forEach(item => { item.level = clamp(item.level * intensity); });
    }
    return {
      look, tier: current.tier, scene: current.kind,
      eyes, floor,
      glow: eyes.map(item => clamp(item.level * 1.1)), flare: clamp(flare),
      flash: clamp(flash * .42), flashColor: COLORS.white,
      wash: clamp(wash + flash * .5), washColor,
      haze: clamp(haze + flash * .3),
      logo: { bright: clamp(bright + flash * .25, 0, 1.05), punch: 1 + .035 * Math.max(impact, punch * (current.tier >= 2 ? 1 : .4)) },
      mouth, beat: beatIndex, bar: barIndex, beatPhase, barPhase,
    };
  }

  const api = { prepare, frame, idle, envelope, COLORS, FLASH_GAP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.DemeritDirector = api;
})();
