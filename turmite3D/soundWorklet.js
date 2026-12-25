// Plays a queue of values at `rate` values a second. Each output sample is the average of the
// values that fall inside it, so any rate works: slower than the speaker holds each value, faster
// blends them.
class Steps extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = []; // Float32Arrays
    this.at = 0; // place in the first of them
    this.queued = 0;
    this.rate = 44100;
    this.value = 0;
    this.used = 1; // how much of the current value has been played
    this.playing = false;
    this.fade = 0;
    this.port.onmessage = ({data}) => {
      if (data.rate) {
        this.rate = data.rate;
        this.queue = [];
        this.at = this.queued = 0;
        this.playing = false;
      } else {
        this.queue.push(data.values);
        this.queued += data.values.length;
      }
    };
  }

  next() {
    const value = this.queue[0][this.at++];
    this.queued--;
    if (this.at === this.queue[0].length) {
      this.queue.shift();
      this.at = 0;
    }
    return value;
  }

  process(inputs, [[out]]) {
    // Values arrive once a frame, so keep about a tenth of a second in hand.
    if (!this.playing && this.queued >= Math.max(1, this.rate * 0.08))
      this.playing = true;
    while (this.queued > Math.max(2, this.rate * 0.4)) this.next();
    const each = this.rate / sampleRate;
    for (let i = 0; i < out.length; i++) {
      let left = this.playing ? each : 0;
      let sum = 0;
      while (left > 0) {
        if (this.used >= 1) {
          if (!this.queued) {
            this.playing = false;
            sum += this.value * left;
            break;
          }
          this.value = this.next();
          this.used = 0;
        }
        const take = Math.min(left, 1 - this.used);
        sum += this.value * take;
        this.used += take;
        left -= take;
      }
      if (this.playing) this.last = sum / each;
      this.fade += ((this.playing ? 1 : 0) - this.fade) * 0.004;
      out[i] = (this.last ?? 0) * this.fade;
    }
    return true;
  }
}
registerProcessor('steps', Steps);
