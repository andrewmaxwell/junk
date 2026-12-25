// Plays the ants' reads as sound: each step is one value, the state of the cell the ant read, sent
// to the speaker at the speed the simulation runs. Chaos is as patternless as white noise, so it
// hisses. A highway repeats every so many steps, and anything that repeats fast enough is a tone.
export class Sound {
  // Resolves once it can play. Must be called from a click or tap, or browsers keep it silent.
  static async open() {
    const context = new AudioContext();
    context.resume();
    await context.audioWorklet.addModule(
      new URL('./soundWorklet.js', import.meta.url),
    );
    return new Sound(context);
  }

  constructor(context) {
    this.context = context;
    this.node = new AudioWorkletNode(context, 'steps', {
      numberOfInputs: 0,
      outputChannelCount: [1],
    });
    // Soften it: no rumble, and take the edge off the hiss.
    const low = new BiquadFilterNode(context, {
      type: 'highpass',
      frequency: 30,
    });
    const high = new BiquadFilterNode(context, {
      type: 'lowpass',
      frequency: 3500,
      Q: 0.5,
    });
    this.gain = new GainNode(context, {gain: 0.16});
    this.node.connect(low).connect(high).connect(this.gain);
    this.gain.connect(context.destination);
  }

  // Steps per second.
  set rate(value) {
    this.node.port.postMessage({rate: value});
  }

  // The newest `n` steps in the logs. While the ants are still mirror images of each other they
  // all read the same, so one speaks for them; after that this is all of them at once.
  play(turmite, n, symmetric) {
    const {logged, logSize, states} = turmite;
    n = Math.min(n, logged, logSize);
    if (n <= 0) return;
    const ants = symmetric ? turmite.ants.slice(0, 1) : turmite.ants;
    const values = new Float32Array(n);
    const scale = 2 / ((states - 1) * ants.length);
    for (const {log} of ants)
      for (let i = 0; i < n; i++)
        values[i] += log[(logged - n + i) & (logSize - 1)] * scale;
    this.node.port.postMessage({values}, [values.buffer]);
  }

  close() {
    this.context.close();
  }
}
