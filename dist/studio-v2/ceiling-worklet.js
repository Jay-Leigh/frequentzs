class SharedCeiling extends AudioWorkletProcessor {
  constructor() {
    super();
    this.gain = 1;
    this.release = Math.exp(-1 / (0.085 * sampleRate));
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    const peakLimit = 0.25118864;
    for (let index = 0; index < output[0].length; index++) {
      const left = input[0]?.[index] ?? 0;
      const right = input[1]?.[index] ?? left;
      const peak = Math.max(Math.abs(left), Math.abs(right));
      const target = peak > peakLimit ? peakLimit / peak : 1;
      this.gain = Math.min(target, 1 - (1 - this.gain) * this.release);
      output[0][index] = left * this.gain;
      output[1][index] = right * this.gain;
    }
    return true;
  }
}

registerProcessor('frequentzs-shared-ceiling', SharedCeiling);
