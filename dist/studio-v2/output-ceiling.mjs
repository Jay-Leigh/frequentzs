const loaded = new WeakMap();

export function prepareOutputCeiling(context) {
  if (!context.audioWorklet || typeof AudioWorkletNode !== 'function') return Promise.resolve(false);
  let pending = loaded.get(context);
  if (!pending) {
    pending = context.audioWorklet.addModule(new URL('./ceiling-worklet.js', import.meta.url))
      .then(() => true, () => {
        loaded.delete(context);
        return false;
      });
    loaded.set(context, pending);
  }
  return pending;
}

export function connectOutputCeiling(context, master, nodes, ready) {
  if (ready) {
    const limiter = new AudioWorkletNode(context, 'frequentzs-shared-ceiling', {
      outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit'
    });
    master.connect(limiter).connect(context.destination);
    nodes.push(limiter);
    return limiter;
  }
  // An older browser still gets a bounded output. The compressor controls both
  // channels and the shaper catches peaks during its finite attack.
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -12;
  compressor.knee.value = 0;
  compressor.ratio.value = 20;
  compressor.attack.value = 0.001;
  compressor.release.value = 0.085;
  const ceiling = context.createWaveShaper();
  ceiling.curve = Float32Array.from({ length: 2049 }, (_, index) => {
    const value = index / 1024 - 1;
    return Math.max(-0.25118864, Math.min(0.25118864, value));
  });
  master.connect(compressor).connect(ceiling).connect(context.destination);
  nodes.push(compressor, ceiling);
  return ceiling;
}
