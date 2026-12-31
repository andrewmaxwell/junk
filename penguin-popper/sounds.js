// The original sound effects. As with Java's AudioClip, each file has one voice: playing it again
// cuts off the last time, so a bomb popping thirty penguins isn't thirty times as loud.
const FILES = {
  swoosh: ['swoosh'],
  explode: ['explode'],
  pop: ['pop1', 'pop2', 'pop3'],
};

export class Sounds {
  constructor() {
    this.on = true;
    this.context = new AudioContext();
    this.buffers = {};
    this.voices = {};
    for (const file of Object.values(FILES).flat()) this.load(file);
  }

  // If a sound won't load, the game just plays without it.
  async load(file) {
    try {
      const response = await fetch(
        new URL(`sounds/${file}.wav`, import.meta.url),
      );
      this.buffers[file] = await this.context.decodeAudioData(
        await response.arrayBuffer(),
      );
    } catch (error) {
      console.warn(`Couldn't load the ${file} sound`, error);
    }
  }

  // Browsers keep pages silent until a click or key press, so call this from one.
  unlock() {
    if (this.context.state !== 'running') this.context.resume();
  }

  play(name) {
    const choices = FILES[name];
    const file = choices[Math.floor(Math.random() * choices.length)];
    if (!this.on || !this.buffers[file]) return;
    this.voices[file]?.stop();
    const voice = new AudioBufferSourceNode(this.context, {
      buffer: this.buffers[file],
    });
    voice.connect(this.context.destination);
    voice.start();
    this.voices[file] = voice;
  }
}
