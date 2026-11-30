/* Rasterize the blurred artwork once per image size. Animate composited HTML
   layers instead of re-filtering eight viewport-sized SVG paths every frame. */
(() => {
  function create(stage) {
    if (typeof Image === 'undefined') return null;
    const layer = document.createElement('div');
    layer.className = 'beam-sprites';
    layer.setAttribute('aria-hidden', 'true');
    const sprites = [0, 1].map(() => {
      const sprite = document.createElement('div');
      sprite.className = 'beam-sprite';
      const image = new Image();
      image.alt = '';
      image.draggable = false;
      sprite.append(image);
      layer.append(sprite);
      return { sprite, image, ready: false };
    });
    let origins = [[0, 0], [0, 0]], angles = [145, 145], levels = [1, 1], opacity = '1';
    let ready = false;
    function render(nextAngles, nextLevels, nextOpacity) {
      angles = nextAngles; levels = nextLevels; opacity = nextOpacity;
      if (!ready) return;
      if (layer.style.opacity !== (opacity || '1')) layer.style.opacity = opacity || '1';
      sprites.forEach(({ sprite }, index) => {
        const [x, y] = origins[index];
        const transform = `translate3d(${x}px,${y}px,0) rotate(${angles[index]}deg)`;
        const level = levels[index].toFixed(3);
        if (sprite.style.transform !== transform) sprite.style.transform = transform;
        if (sprite.style.opacity !== level) sprite.style.opacity = level;
      });
    }
    function resize(reach, nextOrigins) {
      origins = nextOrigins;
      const scale = reach / 1024;
      for (const { image } of sprites) {
        image.style.width = `${1088 * scale}px`;
        image.style.height = `${256 * scale}px`;
        image.style.left = `${-32 * scale}px`;
        image.style.top = `${-128 * scale}px`;
      }
      render(angles, levels, opacity);
    }
    // The original SVG remains visible until both replacements have decoded.
    for (const entry of sprites) {
      entry.image.onload = () => {
        entry.ready = true;
        if (sprites.every(item => item.ready)) {
          ready = true;
          render(angles, levels, opacity);
          stage.style.visibility = 'hidden';
          layer.style.visibility = 'visible';
        }
      };
      entry.image.src = '/inc/beam-texture.svg?v=1';
    }
    stage.parentNode.insertBefore(layer, stage);
    return { resize, render };
  }
  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.DemeritBeamSprites = api;
})();
