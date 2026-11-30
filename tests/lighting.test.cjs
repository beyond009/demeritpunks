const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const director = require('../inc/light-director.js');
const score = require('../inc/light-score.js');

const root = path.resolve(__dirname, '..');
const context = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, 'inc/catalog.js'), 'utf8'), context);
const tracks = context.window.DemeritCatalog.flatMap(album => album.tracks);
const load = track => JSON.parse(fs.readFileSync(path.join(root, track.cues), 'utf8'));

function sweep(show, step = 1 / 50) {
  const frames = [];
  for (let time = 0; time <= show.duration; time += step) frames.push([time, director.frame(show, time)]);
  return frames;
}

for (const track of tracks) test(`${track.title}: director frames are bounded, safe and contrasted`, () => {
  const cues = load(track);
  const show = director.prepare(cues);
  assert.ok(show, 'every catalog score compiles into a show');
  assert.equal(director.prepare(cues), show, 'compiled once per cue object');

  // Photosensitivity: never more than three flashes in any one second.
  for (let index = 1; index < show.flashes.length; index++) {
    assert.ok(show.flashes[index].time - show.flashes[index - 1].time >= director.FLASH_GAP - 1e-9);
  }
  for (let index = 3; index < show.flashes.length; index++) {
    assert.ok(show.flashes[index].time - show.flashes[index - 3].time > 1);
  }

  const eyeLevels = [];
  for (const [, frame] of sweep(show)) {
    for (const fixture of [...frame.eyes, ...frame.floor]) {
      assert.ok(fixture.level >= 0 && fixture.level <= 1);
      assert.ok(fixture.color.every(channel => channel >= 0 && channel <= 1));
      assert.ok(fixture.width > 0);
    }
    for (const eye of frame.eyes) assert.ok(Number.isFinite(eye.angle));
    for (const fixture of frame.floor) assert.ok(Math.abs(fixture.offset) <= 60);
    for (const value of [frame.flash, frame.haze, frame.wash, frame.flare, frame.mouth]) assert.ok(value >= 0 && value <= 1);
    assert.ok(frame.flash <= .45, 'a flash never washes the whole page to white');
    assert.ok(frame.logo.bright > 0 && frame.logo.bright <= 1.05);
    assert.ok(!('punch' in frame.logo), 'the skull is lit, never scaled');
    eyeLevels.push(frame.eyes[0].level);
  }
  // Contrast: real darkness and real peaks, unlike the old 0.25–0.6 band.
  const share = predicate => eyeLevels.filter(predicate).length / eyeLevels.length;
  assert.ok(share(level => level < .2) > .15, 'the stage regularly goes dark');
  assert.ok(share(level => level > .8) > .02, 'drum hits reach full brightness');
});

test('the director is stateless: seeking in any order reproduces the same frame', () => {
  const show = director.prepare(load(tracks[0]));
  const at = director.frame(show, 61.234);
  director.frame(show, 200); director.frame(show, 3); director.frame(show, 61.1);
  assert.deepEqual(director.frame(show, 61.234), at);
  assert.deepEqual(director.frame(show, -5), director.frame(show, 0));
  assert.deepEqual(director.frame(show, 1e6), director.frame(show, show.duration));
});

test('every entrance is preceded by a blackout and lands with an impact flash and smoke burst', () => {
  const show = director.prepare(load(tracks[0]));
  assert.ok(show.blackouts.length > 0);
  for (const blackout of show.blackouts) {
    const inside = director.frame(show, blackout.end - .02);
    assert.ok(inside.eyes.every(eye => eye.level < .1), 'the stage is dark just before the hit');
    assert.ok(show.flashes.some(flash => Math.abs(flash.time - blackout.end) < .4));
    const after = director.frame(show, blackout.end + .03);
    assert.ok(after.mouth > 0, 'the skull exhales on the entrance');
  }
});

test('songs get different shows: phrase tiers are ranked inside each song', () => {
  const signatures = new Set();
  for (const track of tracks) {
    const show = director.prepare(load(track));
    const looks = new Set(show.phrases.map(phrase => phrase.look));
    assert.ok(looks.has('dark'), `${track.title} has a dark intro/outro`);
    assert.ok(looks.size >= 3, `${track.title} uses at least three looks`);
    assert.ok(show.phrases.some(phrase => phrase.tier === 2), `${track.title} has a peak`);
    signatures.add(show.phrases.map(phrase => phrase.look[0]).join(''));
  }
  assert.equal(signatures.size, tracks.length, 'no two songs share the same light sequence');
});

test('head sides follow the analysis: −1 both heads, 0 left, 1 right', () => {
  const cues = { duration: 10, beats: [0, .5, 1, 1.5, 2, 2.5, 3, 3.5, 4], downbeats: [0, 2, 4],
    phrases: [{ start: 0, end: 10, kind: 'groove', energy: .5 }],
    accents: [{ time: 2, type: 'kick', strength: 1, side: -1 }],
    details: [{ time: 3, type: 'backbeat', strength: 1, side: 1 }] };
  const show = director.prepare(cues);
  const both = director.frame(show, 2.02);
  assert.ok(both.eyes[0].level > .8 && both.eyes[1].level > .8);
  const right = director.frame(show, 3.015);
  assert.ok(right.eyes[1].level > right.eyes[0].level + .2);
});

test('missing or malformed cues fall back to the idle look', () => {
  assert.equal(director.prepare(null), null);
  assert.equal(director.prepare({ duration: 10, beats: [1] }), null);
  const frame = director.frame(null, 3);
  assert.equal(frame.look, 'idle');
  assert.equal(frame.flash, 0);
});

test('classic A/B reader: baked v3 channels decode once and malformed scores fall back', () => {
  let decodes = 0;
  const sandbox = { window: {}, Uint8Array, WeakMap,
    atob: value => { decodes++; return Buffer.from(value, 'base64').toString('binary'); } };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'inc/light-score.js'), 'utf8'), sandbox);
  const encode = values => Buffer.from(values).toString('base64');
  const cues = { version: 3, duration: 2, fps: 50, encoding: 'u8-base64', channels: {
    left: encode(Array.from({ length: 101 }, (_, index) => 90 + index)), right: encode(Array(101).fill(10)),
    haze: encode(Array(101).fill(166)), angleLeft: encode(Array(101).fill(0)), angleRight: encode(Array(101).fill(255)) } };
  for (let index = 0; index < 50; index++) sandbox.window.DemeritScore.read(cues, index / 25);
  assert.equal(decodes, 5);
  const at = sandbox.window.DemeritScore.read(cues, .37);
  assert.ok(Math.abs(at.levels[0] - 108.5 / 255) < 1e-10);
  assert.deepEqual(Array.from(at.angles), [115, 150]);
  const broken = { ...cues, channels: { ...cues.channels, haze: encode([1, 2]) } };
  assert.equal(sandbox.window.DemeritScore.read(broken, 1).version, 0);
  assert.equal(score.read(null, 1).version, 0);
});

test('latency probe never routes the audio element through Web Audio', async () => {
  const calls = [];
  class AudioContext {
    outputLatency = .18; baseLatency = .01;
    createMediaElementSource() { calls.push('route'); }
    resume() { calls.push('resume'); return Promise.resolve(); }
    suspend() { calls.push('suspend'); return Promise.resolve(); }
  }
  const sandbox = { window: { AudioContext }, setTimeout: fn => fn(), Promise };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'inc/audio-latency.js'), 'utf8'), sandbox);
  const api = sandbox.window.DemeritAudio;
  assert.equal(api.latency(), 0);
  await api.start();
  assert.ok(Math.abs(api.latency() - .19) < 1e-9);
  assert.deepEqual(calls, ['resume', 'suspend'], 'measured, then the context sleeps again');
  const silent = { window: {}, setTimeout, Promise };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'inc/audio-latency.js'), 'utf8'), silent);
  await silent.window.DemeritAudio.start();
  assert.equal(silent.window.DemeritAudio.latency(), 0);
});

test('shaders never call pow(): a negative base is undefined on real GPUs', () => {
  for (const file of ['inc/stage-lights.js', 'inc/atmosphere.js']) {
    assert.ok(!/\bpow\s*\(/.test(fs.readFileSync(path.join(root, file), 'utf8')), file);
  }
});
