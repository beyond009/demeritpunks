/* Reader for the old baked v3 light channels. Only the ?debug A/B toggle loads
   it, to compare the light director against the previous choreography. */
(() => {
  const decoded = new WeakMap();
  const channelNames = ['left', 'right', 'haze', 'angleLeft', 'angleRight'];

  function sample(values, position) {
    const at = Math.max(0, Math.min(values.length - 1, position));
    const index = Math.floor(at);
    return (values[index] + ((values[index + 1] ?? values[index]) - values[index]) * (at - index)) / 255;
  }

  function channels(cues) {
    if (decoded.has(cues)) return decoded.get(cues);
    let result = null;
    try {
      if (cues.encoding !== 'u8-base64' || !(cues.duration > 0) || !(cues.fps > 0)) throw new Error('Invalid score');
      const length = Math.ceil(cues.duration * cues.fps) + 1;
      result = {};
      for (const name of channelNames) {
        const binary = atob(cues.channels[name]);
        if (binary.length !== length) throw new Error('Incomplete channel');
        result[name] = Uint8Array.from(binary, character => character.charCodeAt(0));
      }
    } catch {
      result = null;
    }
    decoded.set(cues, result);
    return result;
  }

  function read(cues, time) {
    const data = cues?.version === 3 && channels(cues);
    if (!data) return { version: 0 };
    const position = Math.min(cues.duration, Math.max(0, Number.isFinite(time) ? time : 0)) * cues.fps;
    return {
      version: 3,
      levels: [sample(data.left, position), sample(data.right, position)],
      haze: sample(data.haze, position),
      angles: [115 + 35 * sample(data.angleLeft, position), 115 + 35 * sample(data.angleRight, position)],
    };
  }

  const api = { read };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.DemeritScore = api;
})();
