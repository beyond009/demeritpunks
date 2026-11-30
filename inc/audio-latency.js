/* Output latency probe for light sync (Bluetooth headphones can lag 200ms).
   The <audio> element is never routed through Web Audio: if the context were
   suspended (iOS lock screen, calls, backgrounding) the music would go silent.
   A separate context is resumed briefly, measured, then suspended again. */
(() => {
  let context = null, latency = 0, probing = false, failed = false;

  function measure() {
    const value = (context.outputLatency || 0) + (context.baseLatency || 0);
    if (Number.isFinite(value)) latency = Math.max(0, Math.min(.5, value));
  }

  async function start() {
    if (failed || probing) return;
    try {
      if (!context) {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) { failed = true; return; }
        context = new AudioContext({ latencyHint: 'playback' });
      }
      probing = true;
      await context.resume();
      // outputLatency settles once the device has started rendering.
      await new Promise(resolve => setTimeout(resolve, 250));
      measure();
      await context.suspend();
    } catch {
      failed = !context;
    } finally {
      probing = false;
    }
  }

  // searchlights.js reads sample(): it only needs the output delay now. With
  // ready: false it keeps the baked score's own levels (no live rms gain).
  const sample = () => ({ ready: false, hit: 0, hits: 0, latency });
  const api = { start, sample, latency: () => latency };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.DemeritAudio = api;
})();
