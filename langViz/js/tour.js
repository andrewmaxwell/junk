// A short guided tour for someone who has never seen a language model. Each step
// puts the app in a state, says one thing about it and gives the visitor one
// thing to try. It takes over the footer. Every number it quotes comes from the
// run on screen, so it stays true after a retrain (the wording may not).
const PASS = 'And it came to';
const BABYLON = 'the king of Babylon, Nebuchadnezzar the king of';
const ALL_ATTENTION = ['a0', 'a1', 'a2', 'a3'];

// `run(text, {at, off, random})` starts the app on a text and returns the step.
// `chance(p)` formats a probability. `leave(finished)` hands the app back.
export function makeTour({run, chance, idOf, leave}) {
  const $ = (id) => document.getElementById(id);
  const quote = (word) => `“${word}”`;
  const oddsOf = (snap, word) =>
    chance(snap.activations.checkpoints.at(-1).probs[idOf(word)]);
  const best = (snap) => snap.topOutputs[0];

  // Buttons that each show a text and, once tried, what the model says next.
  function compare(texts, before, after) {
    return {
      enter: (s) => {
        s.results = [];
        s.choose(0);
      },
      choices: (s) =>
        texts.map((text, i) => ({
          label: text,
          note: s.results[i],
          on: s.current === i,
        })),
      choose: (s, i) => {
        const {token, prob} = best(run(texts[i]));
        s.current = i;
        s.results[i] = `${token} ${chance(prob)}`;
        s.done = texts.every((_, j) => s.results[j]);
      },
      text: (s) => (s.done ? after : before),
    };
  }

  const guesses = ['the', 'pass', 'him', 'meet'];
  const steps = [
    {
      title: 'What comes next?',
      enter: () => run(PASS, {at: 'start'}),
      choices: (s) => guesses.map((label, i) => ({label, on: s.guess === i})),
      choose: (s, i) => {
        s.guess = i;
        s.done = false;
        s.snap = run(PASS, {at: 'play'});
      },
      arrive: (s) => (s.done = s.guess != null),
      text: (s) => {
        if (s.guess == null)
          return 'A language model does one thing: it guesses the next word. This tiny one has only ever read the King James Bible. What would you guess?';
        if (!s.done)
          return 'The sentence runs through the network one step at a time. The river shows which words it is leaning toward at each step, with gray for all the rest.';
        const word = guesses[s.guess];
        const verdict =
          word === 'pass'
            ? `You agree with the model. It gave “pass” ${oddsOf(s.snap, 'pass')}.`
            : `The model gave “pass” ${oddsOf(s.snap, 'pass')}. It gave your ${quote(word)} ${oddsOf(s.snap, word)}.`;
        return `${verdict} In its Bible, “And it came to” appears 352 times, and “pass” follows every time.`;
      },
    },
    {
      title: 'How much of the text does it need?',
      ...compare(
        ['to', 'came to', 'it came to', PASS],
        'Try these in order. Each one lets the model see one more word.',
        'With only “to”, almost anything could follow. Each earlier word narrows it down until it is nearly certain. So it has to use the whole text, not just the last word.',
      ),
    },
    {
      title: 'How does it use the earlier words?',
      repeat: true,
      enter: () => run(PASS, {at: 'play'}),
      choices: (s) => [
        {label: s.muted ? 'Turn attention back on' : 'Turn attention off'},
      ],
      choose: (s) => {
        s.muted = !s.muted;
        s.done = true;
        s.snap = run(PASS, {
          at: s.muted ? 'end' : 'play',
          off: s.muted ? ALL_ATTENTION : [],
        });
      },
      text: (s) =>
        s.muted
          ? `Now it says ${quote(best(s.snap).token)} (${chance(best(s.snap).prob)}), just as it did when “to” was all it could see. Without attention, each word is on its own.`
          : 'With attention, the gold curves. In each block, four “heads” look back over the text and draw from the words they find useful. Thicker means more. Nowhere else do the words share information.',
    },
    {
      title: 'Where do its guesses come from?',
      ...compare(
        ['the king of', BABYLON],
        'Two places. Training left patterns in its 1.2 million numbers, like which places have kings. The text you give it then shifts the odds. Try both.',
        'From training, it already leaned toward Babylon. Mentioning Babylon and its king in the text raised the odds much further.',
      ),
    },
    {
      title: 'Why doesn’t it always say the same thing?',
      enter: (s) => {
        s.drawn = new Map();
        s.count = 0;
        run('And Jesus');
      },
      choices: (s) => [
        {
          label: 'Draw a word',
          note: [...s.drawn]
            .sort((a, b) => b[1] - a[1])
            .map(([word, n]) => (n > 1 ? `${word} ×${n}` : word))
            .join(' · '),
        },
      ],
      // Counted as the word lands in the text, or at once if hurried along.
      arrive: (s) => {
        if (!s.pending) return;
        s.drawn.set(s.pending, (s.drawn.get(s.pending) || 0) + 1);
        s.pending = null;
        s.count++;
        // the lesson needs two different words, however many draws that takes
        s.done = s.count >= 3 && s.drawn.size > 1;
      },
      choose(s) {
        this.arrive(s);
        s.pending = run('And Jesus', {at: 'draw', random: true}).token;
      },
      text: (s) =>
        s.done
          ? 'Same text, same odds, different words. That is why a chatbot can answer the same question two ways.'
          : 'The model doesn’t choose a word. It gives every word a chance, and the next one is drawn at random from the likely ones. Draw a few.',
    },
    {
      title: 'What if you surprise it?',
      enter: (s) => {
        s.done = true;
        s.lord = oddsOf(run('Thus saith the'), 'LORD');
        s.dog = oddsOf(run('Thus saith the'), 'dog');
        run('Thus saith the dog');
      },
      choices: () => [],
      text: (s) =>
        `Red marks words it didn’t expect. After “Thus saith the”, it gave “LORD” ${s.lord} and “dog” ${s.dog}. It has read one book, and no dog speaks in it. Chatbots work the same basic way, with thousands of times more numbers, far more reading, and extra training to be helpful.`,
    },
  ];

  let at = -1, // -1 while the tour is closed
    state,
    busy = false; // a step is still starting its run
  const step = () => steps[at];

  function render() {
    const last = at === steps.length - 1;
    $('tourCount').textContent = `${at + 1} of ${steps.length}`;
    $('tourTitle').textContent = step().title;
    const text = step().text(state);
    if ($('tourText').textContent !== text) $('tourText').textContent = text;
    const focused = [...$('tourChoices').children].indexOf(
      document.activeElement,
    );
    $('tourChoices').replaceChildren(
      ...step()
        .choices(state)
        .map(({label, note, on}, i) => {
          const b = document.createElement('button');
          b.append(label);
          if (note)
            b.append(
              Object.assign(document.createElement('span'), {
                textContent: note,
              }),
            );
          if (on != null) b.setAttribute('aria-pressed', on);
          b.onclick = () => {
            state.choose(i);
            render();
          };
          return b;
        }),
    );
    if (focused >= 0) $('tourChoices').children[focused]?.focus();
    $('tourBack').hidden = at === 0;
    $('tourSkip').hidden = last;
    $('tourNext').textContent = last ? 'Try your own text' : 'Next →';
    $('tourNext').classList.toggle('ready', !!state.done);
  }

  function go(i) {
    at = i;
    const current = step();
    const act = (what, ...args) => {
      busy = true;
      current[what](state, ...args);
      busy = false;
      // with reduced motion the word has landed already
      if (!document.body.classList.contains('pending')) current.arrive?.(state);
    };
    state = {choose: (j) => act('choose', j)};
    act('enter');
    render();
  }
  function close(finished = false) {
    if (at < 0) return;
    at = -1;
    $('tour').hidden = true;
    document.body.classList.remove('touring');
    leave(finished);
  }
  $('tourBack').onclick = () => go(at - 1);
  $('tourSkip').onclick = () => close();
  $('tourNext').onclick = () =>
    at === steps.length - 1 ? close(true) : go(at + 1);

  return {
    open() {
      $('tour').hidden = false;
      document.body.classList.add('touring');
      go(0);
    },
    close,
    // The word on screen has just joined the text.
    arrived() {
      if (at < 0 || busy || !step().arrive) return;
      step().arrive(state);
      render();
    },
    get active() {
      return at >= 0;
    },
    get repeats() {
      return at >= 0 && !!step().repeat && !state.muted;
    },
  };
}
