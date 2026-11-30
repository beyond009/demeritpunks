const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture() {
  const images = [], layers = [];
  function element() {
    return { style: {}, children: [], setAttribute() {}, append(child) { this.children.push(child); } };
  }
  class Image {
    constructor() { Object.assign(this, element()); images.push(this); }
  }
  const window = {};
  const stage = { style: {}, parentNode: { insertBefore(layer) { layers.push(layer); } } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../inc/beam-sprites.js'), 'utf8'), {
    window, document: { createElement: element }, Image,
  });
  const renderer = window.DemeritBeamSprites.create(stage);
  return { renderer, stage, images, layer: layers[0] };
}

test('SVG stays available until both cached beam images load; failed loading keeps the fallback', () => {
  const f = fixture();
  f.images[0].onload();
  assert.notEqual(f.stage.style.visibility, 'hidden');
  f.images[1].onload();
  assert.equal(f.stage.style.visibility, 'hidden');
  assert.equal(f.layer.style.visibility, 'visible');
  assert.equal(f.images[0].src, f.images[1].src, 'both heads share the same cached artwork');
  const failed = fixture();
  failed.images[1].onload();
  assert.notEqual(failed.stage.style.visibility, 'hidden');
  assert.notEqual(failed.layer.style.visibility, 'visible');
});

test('cached heads preserve independent scored angles, brightness and viewport origins through resize', () => {
  const f = fixture();
  f.renderer.resize(1024, [[100, 200], [180, 210]]);
  f.renderer.render([120, 145], [.3, .9], '.88');
  f.images.forEach(image => image.onload());
  assert.equal(f.layer.style.opacity, '.88');
  assert.equal(f.layer.children[0].style.transform, 'translate3d(100px,200px,0) rotate(120deg)');
  assert.equal(f.layer.children[1].style.opacity, '0.900');
  f.renderer.resize(512, [[50, 100], [90, 105]]);
  assert.equal(f.images[0].style.width, '544px');
  assert.equal(f.images[0].style.top, '-64px');
  assert.equal(f.layer.children[1].style.transform, 'translate3d(90px,105px,0) rotate(145deg)');
  f.renderer.render([150, 130], [.8, .34], '1');
  assert.equal(f.layer.children[0].style.opacity, '0.800');
  assert.equal(f.layer.children[1].style.opacity, '0.340');
  assert.equal(f.layer.style.opacity, '1');
});
