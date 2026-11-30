/* Runs the smoke fluid solver off the main thread. Each step message carries
   the elapsed time and the latest mouth emission; the reply transfers the
   packed density texture back to the renderer. */
importScripts('/inc/smoke-physics.js');
const engine = self.DemeritSmokePhysics.create();
self.onmessage = ({ data }) => {
  if (data.type === 'resize') engine.resize(data.width, data.height);
  else if (data.type === 'step') {
    if (data.emission) engine.setEmission(data.emission);
    engine.step(data.dt);
    const field = engine.field;
    const pixels = field.pixels.slice();
    self.postMessage({ width: field.width, height: field.height, pixels, mass: field.mass, peak: field.peak }, [pixels.buffer]);
  }
};
