// Finding a town (the search box) and what every map says about it (the card).
//
// Its numbers come from data/places.json (see build/places.py), which has them
// for nearly 32,000 towns, so a card doesn't need all eight maps downloaded.

const el = (tag, className, text) => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

// Letters without their accents, so "sao paulo" finds São Paulo.
const PLAIN = {ł: 'l', ø: 'o', đ: 'd', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe'};
const fold = (s) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f'’ʻ‘`.]/g, '')
    .replace(/[łøđıßæœ]/g, (c) => PLAIN[c])
    .replace(/[-,]/g, ' ');

// How many of the sorted numbers are under v.
function countBelow(sorted, v) {
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid] < v) low = mid + 1;
    else high = mid;
  }
  return low;
}

// rows are [map's key, its name on the card, value => text]. onMap(key) is
// called for a click on a row, onPick(place) for a town chosen in the search
// box, and onChange(place or null) when the card opens on a town or closes.
export function createPlaces({rows, onMap, onPick, onChange}) {
  let loading = null; // {list, sorted}, once
  function load() {
    loading ??= fetch(new URL('data/places.json', import.meta.url))
      .then((r) => {
        if (!r.ok) throw new Error(`places.json: ${r.status}`);
        return r.json();
      })
      .then(({maps, countries, places}) => {
        const list = places.map(([name, country, state, lat, lon, ...v]) => ({
          ...{name, state, country: countries[country], lat, lon},
          values: Object.fromEntries(maps.map((key, i) => [key, v[i]])),
          key: fold(`${name} ${state} ${countries[country]}`),
        }));
        const sorted = {};
        for (const key of maps)
          sorted[key] = Float64Array.from(
            list.map((p) => p.values[key]).filter((v) => v !== null),
          ).sort();
        return {list, sorted};
      });
    loading.catch(() => (loading = null)); // so it can be retried
    return loading;
  }
  const find = async (lat, lon) =>
    (await load()).list.find((p) => p.lat === lat && p.lon === lon);
  const where = ({state, country}) =>
    state ? `${state}, ${country}` : country;

  // --- the card ---
  const card = el('section', 'place');
  card.hidden = true;
  const title = el('h2');
  const under = el('p');
  const close = el('button', 'close', '×');
  close.setAttribute('aria-label', 'Close');
  close.onclick = () => shut();
  const table = el('div', 'rows');
  const foot = el('p', 'foot');
  card.append(close, title, under, table, foot);
  const lines = new Map(
    rows.map(([key, name]) => {
      const b = el('button');
      const value = el('b');
      const bar = el('i');
      const dot = el('u');
      const share = el('span');
      bar.append(dot);
      b.append(el('em', '', name), value, bar, share);
      b.onclick = () => (onMap(key), b.blur());
      table.append(b);
      return [key, {b, value, bar, dot, share}];
    }),
  );

  let place = null;
  async function open(next) {
    const {list, sorted} = await load();
    place = next;
    title.textContent = place.name;
    under.textContent = where(place);
    for (const [key, name, text] of rows) {
      const {b, value, bar, dot, share} = lines.get(key);
      const v = place.values[key];
      value.textContent = v === null ? 'No data' : text(v);
      bar.style.visibility = v === null ? 'hidden' : '';
      share.textContent = '';
      b.title = `Show the ${name.toLowerCase()} map`;
      if (v === null) continue;
      const below = countBelow(sorted[key], v) / sorted[key].length;
      const percent = Math.min(Math.round(below * 100), 99);
      dot.style.left = `${below * 100}%`;
      share.textContent = `${percent}%`;
      share.setAttribute('aria-label', `higher than ${percent}% of towns`);
    }
    foot.textContent = `Bars show the share of ${list.length.toLocaleString('en-US')} towns and cities that are lower.`;
    card.hidden = false;
    document.body.classList.add('placed');
    onChange(place);
  }
  function shut() {
    if (!place) return;
    place = null;
    card.hidden = true;
    document.body.classList.remove('placed');
    onChange(null);
  }

  // --- the search box ---
  const box = el('div', 'search');
  box.hidden = true;
  const input = el('input');
  Object.assign(input, {
    ...{type: 'text', placeholder: 'Find a city or town'},
    ...{autocomplete: 'off', spellcheck: false},
  });
  input.setAttribute('aria-label', 'Find a city or town');
  const results = el('div', 'results');
  box.append(input, results);
  let found = [];
  let at = 0; // the result Enter picks
  function show(message) {
    results.replaceChildren(
      ...(message ? [el('p', '', message)] : []),
      ...found.map((p, i) => {
        const b = el('button', i === at ? 'active' : '');
        b.append(p.name, el('small', '', where(p)));
        // Before the box loses focus and closes.
        b.onpointerdown = (e) => (e.preventDefault(), choose(p));
        return b;
      }),
    );
  }
  async function search() {
    const query = fold(input.value).trim().replace(/\s+/g, ' ');
    found = [];
    at = 0;
    if (!query) return show();
    let list;
    try {
      if (!loading) show('Loading…');
      ({list} = await load());
    } catch (error) {
      console.error(error);
      return show('The list of places didn’t load. Try again.');
    }
    if (query !== fold(input.value).trim().replace(/\s+/g, ' ')) return;
    // Every word starts one of the name's, state's or country's, the first of
    // them the name's. Names starting with the whole of it come first, then
    // the biggest towns (the list's own order).
    const words = query.split(' ').map((w) => ` ${w}`);
    const [best, rest] = [[], []];
    for (const p of list) {
      const key = ` ${p.key}`;
      if (!words.every((w) => key.includes(w))) continue;
      if (key.startsWith(` ${query}`)) best.push(p);
      else if (fold(` ${p.name}`).includes(words[0])) rest.push(p);
      if (best.length === 7) break;
    }
    found = [...best, ...rest].slice(0, 7);
    show(found.length ? '' : 'No town of 15,000 or more by that name');
  }
  function choose(p) {
    if (!p) return;
    endSearch();
    onPick(p);
  }
  function startSearch() {
    box.hidden = false;
    input.value = '';
    found = [];
    show();
    input.focus();
    load().catch(console.error); // ready by the time there's a word to find
  }
  function endSearch() {
    box.hidden = true;
    input.blur();
  }
  input.oninput = search;
  input.onblur = endSearch;
  input.onkeydown = (e) => {
    e.stopPropagation(); // the map's own keys
    if (e.key === 'Escape') endSearch();
    if (e.key === 'Enter') choose(found[at]);
    const step = {ArrowDown: 1, ArrowUp: -1}[e.key];
    if (step && found.length) {
      e.preventDefault();
      at = (at + step + found.length) % found.length;
      show();
    }
  };
  document.body.append(card, box);

  return {
    ...{card, open, find, startSearch, close: shut},
    get place() {
      return place;
    },
    // Marks the row of the map on screen.
    mark(key) {
      for (const [k, {b}] of lines) b.classList.toggle('active', k === key);
    },
  };
}
