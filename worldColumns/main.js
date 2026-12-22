// The world as a field of columns, path traced: night lights (the default,
// glowing under a moon), the share of the year's hours you could have left
// the windows open (ERA5-Land, about 9 km, hourly, reduced by build/fetch.py
// and resampled onto an Equal Earth grid by build/export.py), and elevation,
// population, travel time, rain and household size (build/layers.py, on the
// same projection, most of them twice as fine). The tracer is the Comfort
// spike map's, and the picture sharpens as samples add up. The caption, labels and legend are
// drawn on a 2D canvas over it; "save PNG" saves the map alone.
//
// Switching maps morphs one into the other, the open-window and rain maps play
// through their months, and the earthquakes through fifty years. The numbers become columns in columnsWorker.js, off the
// main thread.
//
// Columns are sized to look a few pixels wide where they stand: a finer grid
// near the camera inside a coarser one for the rest of the view. How many
// pixels follows how fast this device draws (see the level of detail below).
//
// Rendering pauses while the window isn't focused, since it keeps the GPU
// busy; ?noPause turns that off. ?map=<name> opens another map.
import {createHdr} from './hdr.js';
import {createPlaces} from './places.js';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import {createPathTracer} from './pathtracer.js';
import {TOURS} from './tours.js';
import {NO_VALUE, heightOf as columnHeight, shapeOf} from './columns.js';

const [meta, layers] = await Promise.all(
  ['data/meta.json', 'data/layers.json'].map((url) =>
    fetch(url).then((r) => r.json()),
  ),
);
const {width: nx, height: ny, projection} = meta;
const WORLD = 100; // map width in scene units
const CELL = WORLD / nx;
const KM_PER_UNIT = (2 * projection.xMax * 6371) / WORLD;

const FONT = 'Jost';

const query = new URLSearchParams(location.search);
// ?glide: a slow loop over Europe at night with nothing else on screen, for
// the homepage's hover clip (see recordPreviews.js).
const GLIDE = query.has('glide');
const NO_PAUSE = query.has('noPause') || GLIDE;
// No morphs, for the glide and for people who ask for less motion.
const STILL = GLIDE || matchMedia('(prefers-reduced-motion: reduce)').matches;

const MONTHS =
  'January February March April May June July August September October November December'.split(
    ' ',
  );
const monthName = (period) => MONTHS[Number(period) - 1];
// US units, or metric ones: a choice in Settings, kept for the next visit.
let metric = false;
try {
  metric = localStorage.worldColumnsMetric === '1';
} catch {
  // storage is blocked
}
const units = (us, si) => (metric ? si : us);
// An earthquake's depth, from units of 3 km.
const depthText = (depth) => {
  const km = depth * 3;
  return units(
    `${Math.round(km / 1.609)} mi`,
    `${km < 100 ? Math.round(km) : Math.round(km / 10) * 10} km`,
  );
};
const celsius = (f) => Math.round(((f - 32) * 5) / 9);
function formatDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${MONTHS[m - 1].slice(0, 3)} ${d}, ${y}`;
}
const round2 = new Intl.NumberFormat('en-US', {maximumSignificantDigits: 2});
const compact = new Intl.NumberFormat('en-US', {
  maximumSignificantDigits: 2,
  notation: 'compact',
});

// Each map: where its numbers come from, how they become columns, and the
// words around it. settings are the column shape, kept per map. ranges are
// the floor slider's [min, max, step] and the top's [min, step]; the top's max
// (and default) is the map's highest value.
const hours = (minutes) =>
  minutes < 60
    ? `${Math.round(minutes)} min`
    : minutes < 48 * 60
      ? `${round2.format(minutes / 60)} h`
      : `${round2.format(minutes / 1440)} days`;
const MAPS = {
  lights: {
    button: 'Night lights',
    kicker: () => 'THE EARTH FROM SPACE AFTER DARK, 2023',
    subtitle: () =>
      'How much light each place sent up on cloud-free nights through the year, measured by satellite; height on a log scale',
    legend: 'HEIGHT · LIGHT AT NIGHT, nW/cm²·sr, LOG SCALE',
    unit: 'nW/cm²·sr ×10',
    format: (v) => round2.format(v / 10),
    readout: ' nW/cm²·sr', // after the value, on hover
    source: [
      'Night lights: Black Marble VNP46A4 (NASA), VIIRS day-night band, 2023, 500 m.',
      'In Equal Earth projection.',
    ],
    ramp: ['#14172a', '#3a2c3e', '#9a6026', '#f2b445', '#fff5d6'],
    log: true, // a city centre can be 1,000 times a village
    // Zoomed out, a column is its cells' root mean square: a plain average
    // shrinks a city to a stub among its dark neighbours, and the brightest
    // cell makes every block with a lit village tall.
    power: 2,
    peak: 3, // city labels quote the brightest cell nearby
    night: true,
    ranges: {low: [0, 100, 1], high: [100, 10]},
    settings: {low: 3, gamma: 1.5, height: 1.8},
  },
  windows: {
    button: 'Open windows',
    monthly: true,
    kicker: (period) =>
      period === 'all'
        ? 'A YEAR OF OPEN-WINDOW WEATHER AROUND THE WORLD'
        : `OPEN-WINDOW WEATHER IN ${monthName(period).toUpperCase()} AROUND THE WORLD`,
    subtitle(period) {
      const {lowF, nightLowF, highF, dewF, rainMm, windMph} = meta.test;
      const when =
        period === 'all'
          ? `${formatDate(meta.start)} – ${formatDate(meta.end)}`
          : monthName(period);
      const [low, high, night, dew] = [lowF, highF, nightLowF, dewF].map((f) =>
        units(f, celsius(f)),
      );
      const degree = units('°F', '°C');
      const wind = units(
        `${windMph} mph`,
        `${Math.round(windMph * 1.609)} km/h`,
      );
      return `Share of all hours ${low}–${high}${degree} (${night}${degree} at night), dew point under ${dew}${degree}, under ${rainMm} mm of rain, wind under ${wind} and no dust or smoke  ·  ${when}`;
    },
    legend: 'HEIGHT · HOURS WITH THE WINDOWS OPEN',
    unit: '% open',
    format: (v) => `${Math.round(v)}%`,
    readout: ' of hours open', // after the value, on hover
    cardUnit: '', // or, on a place's card, this
    source: [
      'Weather: ERA5-Land reanalysis, 0.1°, hourly. Dust and smoke: CAMS PM10 and PM2.5 over AQI 100.',
      'All 24 hours of the day, in Equal Earth projection.',
    ],
    ramp: ['#f3e2c4', '#f0b56a', '#e8763a', '#cf3f22', '#9a1b14'],
    ranges: {low: [0, 90, 1], high: [10, 1]},
    light: {sunElevation: 17, shallow: '#cfe0da', deep: '#6d9fae'},
    settings: {low: 0, gamma: 1.6, height: 2},
  },
  elevation: {
    button: 'Elevation',
    kicker: () => 'THE LAND, STRETCHED UPWARD',
    subtitle() {
      const {low, high, gamma, height} = params;
      const times = (height * KM_PER_UNIT) / ((high - low) / 1000);
      const scale =
        gamma === 1 && low === 0
          ? `exaggerated about ${round2.format(times)} times`
          : 'exaggerated';
      return `The highest ground in each column, above sea level and ${scale}`;
    },
    legend: 'HEIGHT · ELEVATION',
    unit: 'm',
    format: (m) =>
      units(
        `${(Math.round((m * 3.28084) / 10) * 10).toLocaleString('en-US')} ft`,
        `${Math.round(m).toLocaleString('en-US')} m`,
      ),
    readout: '', // after the value, on hover
    source: [
      'Elevation: ETOPO 2022 (NOAA), 60″ grid, highest point per 5 km cell.',
      'In Equal Earth projection.',
    ],
    ramp: ['#8fb07a', '#d6cf9a', '#c09062', '#8c6b58', '#f7f4ef'],
    ranges: {low: [0, 3000, 50], high: [500, 50]},
    // Low and raking, to bring out the relief.
    light: {sunElevation: 10, sunIntensity: 5.6, halo: '#b3cbd8'},
    settings: {low: 0, gamma: 1, height: 2},
  },
  population: {
    button: 'Population',
    kicker: () => `PEOPLE PER SQUARE ${units('MILE', 'KILOMETER')} IN 2025`,
    subtitle: () => 'Everyone on Earth, counted on a 1 km grid',
    get legend() {
      return `HEIGHT · PEOPLE PER SQUARE ${units('MILE', 'KM')}, LOG SCALE`;
    },
    unit: 'people per ½ km²', // halved to fit 16 bits; the densest is 108,000/km²
    format: (v) => compact.format(v * 2 * units(2.58999, 1)),
    readout: () => ` people per sq ${units('mi', 'km')}`, // after the value, on hover
    get cardUnit() {
      return ` per sq ${units('mi', 'km')}`;
    },
    source: [
      'Population: GHS-POP R2023A (EU Joint Research Centre), 2025 estimate, 30″ grid.',
      'In Equal Earth projection.',
    ],
    // On a straight scale all but the biggest cities were flat and pale. The
    // log scale shows where anyone lives at all, and leaves the rest bare.
    ramp: ['#e8dcc4', '#efa765', '#d9506a', '#7d2a8a', '#26104f'],
    log: true,
    colorCurve: 1.1,
    ranges: {low: [0, 500, 5], high: [50, 50]},
    power: 2, // zoomed out, root mean square, as for night lights
    peak: 3, // city labels quote the densest cell nearby
    light: {
      sun: '#ffdfc0',
      shallow: '#c3d3dc',
      deep: '#58758f',
      halo: '#b4c4d4',
    },
    settings: {low: 2, gamma: 3.2, height: 2.4},
  },
  travel: {
    button: 'Travel time',
    kicker: () => 'TRAVEL TIME TO THE NEAREST CITY, 2015',
    subtitle: () =>
      'The fastest way by road, rail, river or on foot to a city of at least 50,000 people',
    legend: 'HEIGHT · TIME TO THE NEAREST CITY',
    unit: 'min',
    format: hours,
    readout: ' to a city of 50,000', // after the value, on hover
    cardUnit: '',
    source: [
      'Travel time: Nelson 2019 on the Weiss et al. 2018 friction surface, 30″ grid.',
      'In Equal Earth projection.',
    ],
    ramp: ['#e6efe9', '#9cc7b4', '#4f9a8a', '#22646b', '#123a4a'],
    labels: false, // every city is 0 minutes from itself
    ranges: {low: [0, 600, 5], high: [60, 30]},
    light: {
      sun: '#ffd6a8',
      shallow: '#cdd8dc',
      deep: '#6a8396',
      halo: '#c0c6d0',
    },
    settings: {low: 0, gamma: 0.45, height: 3},
  },
  rain: {
    button: 'Rain',
    monthly: true,
    kicker: (period) =>
      (period === 'all'
        ? 'Rain and snow in an average year, 1981 – 2010'
        : `Rain and snow in an average ${monthName(period)}, 1981 – 2010`
      ).toUpperCase(),
    subtitle: (period) =>
      period === 'all'
        ? 'Everything that falls in a year, snow counted as its water'
        : 'Everything that falls in the month, snow counted as its water',
    get legend() {
      return `HEIGHT · ${units('INCHES', 'MILLIMETERS')} OF RAIN AND SNOW`;
    },
    unit: 'mm',
    format: (mm) =>
      units(
        mm > 0 && mm < 2.54 ? '< 0.1 in' : `${round2.format(mm / 25.4)} in`,
        `${round2.format(mm)} mm`,
      ),
    readout: ' of rain and snow', // after the value, on hover
    cardUnit: '/yr',
    // Few if any places average more than about 12 m a year (Mawsynram, India).
    // The data passes that almost only on a stretch of Colombia's coast, up to
    // 21 m: very wet in fact, but not known to be that wet. So the top stops
    // there and those columns say so.
    top: 12000,
    doubt: ' · probably too high',
    source: [
      'Rain: CHELSA V2.1 (Karger et al. 2017), 1 km, average of 1981–2010. It reads',
      'too dry on some of the wettest coasts and islands. In Equal Earth projection.',
    ],
    ramp: ['#e8eef4', '#a9c6e0', '#5b93c7', '#2a5f9e', '#0f2f63'],
    ranges: {low: [0, 1000, 10], high: [500, 50]},
    light: {
      base: '#d9d2c4',
      // Overcast: soft light, thicker air and a slate sea.
      ...{
        sunElevation: 30,
        sunRadius: 8,
        sunIntensity: 2.2,
        skyIntensity: 1.25,
      },
      ...{
        sun: '#fff0e0',
        zenith: '#a3b4c6',
        horizon: '#dde2e6',
        sunGlowAmount: 0.3,
      },
      ...{shallow: '#bccbce', deep: '#5d7683'},
    },
    settings: {low: 0, gamma: 0.65, height: 3},
    // A month's columns have their own scale, the same for all twelve.
    monthSettings: {low: 0, high: 1500, gamma: 0.8, height: 4},
  },
  household: {
    button: 'Household size',
    kicker: () => 'HOW MANY PEOPLE SHARE A HOME',
    subtitle: () =>
      "People in the average household within 15 km, from each country's finest recent census or survey",
    legend: 'HEIGHT · PEOPLE PER HOUSEHOLD',
    // The colors have their own fixed range (`colors`), so the legend's bar
    // is theirs; this line gives the heights'.
    colorLegend: 'COLOR · PEOPLE PER HOUSEHOLD',
    heightNote: () =>
      `Height: ${(params.low / 100).toFixed(0)} to ${(params.high / 100).toFixed(0)} people`,
    unit: 'people ×100',
    format: (v) => (v / 100).toFixed(1),
    readout: ' people per household', // after the value, on hover
    cardUnit: ' people',
    // Land with no value: no one lives there (under 1 person per km²), or
    // no census or survey covers it.
    empty: {0: 'No one lives here', 1: 'No data'},
    source: [
      'Households: CORESIDENCE (Galeano et al. 2024) and UN DESA 2026; US ACS 2020–2024, Canada 2021,',
      'Mexico 2020, China 2020 and India 2011 censuses. Where 1+ person per km² lives (GHS-POP). Hover for each source.',
    ],
    // Small households cool, big ones warm, with the neutral middle at about
    // 2.8, so a city's small homes stand apart from its suburbs' families.
    // On a log scale from 1 (living alone) to 8 (the tallest are 12.9, in
    // the Gambia): going from 2 to 3 people is as big a step as from 4 to 6.
    // On the old straight scale to 12.9, most of the US (2.1 to 3.1) was one
    // shade and nearly one height. Color follows the value straight (no lean
    // toward the top), and the relief is low, since color tells it better.
    ramp: ['#24577a', '#7fb3c2', '#f1e9d6', '#e48a4e', '#7a1f33'],
    colorCurve: 1,
    centered: true, // fitted, the middle color is the view's median
    weighted: true, // averaged by households (see blocks)
    log: true,
    // Colors run 1.5 to 6 on the same log scale, a narrower range than the
    // heights', so the US's 2.1 to 3.1 spans a quarter of the ramp instead of
    // a sixth, with the neutral middle at 3. Fixed, so a place keeps its
    // color as you zoom (fitting them to the view made them shift).
    colors: {low: 150, high: 600},
    ticks: [200, 300, 400],
    ranges: {low: [0, 500, 10], high: [300, 10]},
    light: {
      // Whiter light and a greyer sea, so neither passes for the data's blue.
      ...{
        sunElevation: 18,
        sun: '#ffe6cc',
        shallow: '#d5dbd8',
        deep: '#8597a0',
      },
    },
    settings: {low: 100, high: 800, gamma: 1, height: 0.8},
  },
  quakes: {
    button: 'Earthquakes',
    // Plays through the years, adding each one's: periods are 'all' and years.
    yearly: true,
    kicker(period) {
      const {first, last} = layers.layers.quakes;
      return period === 'all'
        ? `HALF A CENTURY OF EARTHQUAKES, ${first} – ${last}`
        : `EARTHQUAKES ${+period === first ? 'IN' : `FROM ${first} THROUGH`} ${period}`;
    },
    subtitle: () =>
      `Every earthquake of magnitude 4.5 or more, in ${units('6-mile', '10 km')} squares, colored by how deep it was`,
    legend: 'HEIGHT · EARTHQUAKES',
    colorLegend: 'COLOR · DEPTH OF THE EARTHQUAKES',
    heightNote: () =>
      `Height: up to ${params.high} earthquakes in a ${units('6-mile', '10 km')} square, log scale`,
    unit: 'earthquakes',
    format: String,
    readout: (n) => (n === 1 ? ' earthquake' : ' earthquakes'),
    // Colors go by the blue channel: the median depth, in units of 3 km.
    colorFormat: depthText,
    detail: (depth, n) =>
      `${n > 1 ? 'typically ' : ''}${depthText(depth)} down`,
    colors: {low: 0, high: 214.5}, // to 400 miles
    colorCurve: 1.6,
    get ticks() {
      return units([10.73, 26.82], [10, 26.67]); // 20 and 50 miles, or 30 and 80 km
    },
    empty: {0: 'None this strong in 50 years'},
    blankColor: '#07060e',
    source: [
      'Earthquakes: US Geological Survey, ANSS Comprehensive Catalog (ComCat).',
      'Sea floor: ETOPO 2022 (NOAA). In Equal Earth projection.',
    ],
    ramp: ['#ffd27a', '#ff8a2b', '#f0365a', '#9a3cf0', '#3f7bff'],
    log: true,
    sparse: true, // shows each block's busiest cell, at sea too
    peak: 4, // labels stand on the busiest cell within about 25 miles
    labelValues: false, // a region's name beside one square's count misleads
    night: true,
    // Fainter columns than the city lights, over a sea floor bright enough to
    // show the ridges and trenches they follow.
    light: {
      ...{
        glow: 4.5,
        bloom: 0.03,
        peakFrom: 1.5, // mostly a year's new ones, as they flare
        skyIntensity: 0.6,
        sunIntensity: 0.5,
      },
      ...{relief: 1, shallow: '#4d6288', deep: '#26355e'},
    },
    places: {
      Tonga: [-20.5, -174],
      Japan: [38.2, 142.6],
      Sumatra: [3.3, 96],
      Chile: [-36, -73],
      'Mid-Atlantic Ridge': [0.9, -28],
      'Hindu Kush': [36.5, 70.8],
      Vanuatu: [-17.5, 168],
      'Aleutian Islands': [51.5, -175],
      Kamchatka: [53, 160],
      Mexico: [16, -98],
      Taiwan: [24, 122],
      Nepal: [27.8, 86],
      'Banda Sea': [-7, 129],
      'South Sandwich Islands': [-56.5, -26],
      Iceland: [64.6, -17.5],
      Türkiye: [37.6, 37],
      'New Zealand': [-37.5, 178],
      Italy: [42.7, 13.2],
      Peru: [-15.5, -74.5],
      California: [35.8, -117.6],
      'Carlsberg Ridge': [4, 62.5],
    },
    ranges: {low: [0, 50, 1], high: [5, 5]},
    settings: {low: 0, gamma: 1.3, height: 3},
  },
};
// Each map's top is its highest value, so no column is cut off flat (unless
// the map sets a lower `top`, past which its data isn't to be believed); the
// top slider can't go past the highest value.
for (const [key, map] of Object.entries(MAPS)) {
  map.max = key === 'windows' ? 100 : layers.layers[key].max;
  map.settings.high ??= map.top ?? map.max;
  map.monthMax = layers.layers[key]?.monthMax ?? map.max;
  const [min, step] = map.ranges.high;
  map.ranges.high = [min, map.max, step];
}
// A map's settings, and its highest value, for the year or for a month.
const settingsOf = (map, period) =>
  period === 'all' ? map.settings : (map.monthSettings ?? map.settings);
const maxOf = (map, period) => (period === 'all' ? map.max : map.monthMax);
for (const map of Object.values(MAPS)) {
  map.rampColors = map.ramp.map((hex) => new THREE.Color(hex));
}

const DEFAULT_MAP = 'lights';
const startMap = MAPS[query.get('map')] ? query.get('map') : DEFAULT_MAP;
// What a map can show one of: months, or the years up to each. A map with
// neither keeps the month for the next one that has them.
const {first: FIRST_YEAR, last: LAST_YEAR} = layers.layers.quakes;
const YEARS = Array.from({length: LAST_YEAR - FIRST_YEAR + 1}, (_, i) =>
  String(FIRST_YEAR + i),
);
const periodsOf = (map) => (map.yearly ? ['all', ...YEARS] : meta.periods);
// The month or year a link asked for (?month=7, ?year=2004), or all of it.
function linkedPeriod() {
  const map = MAPS[startMap];
  const asked = map.yearly
    ? query.get('year')
    : map.monthly && (query.get('month') || '').padStart(2, '0');
  return periodsOf(map).includes(asked) ? asked : 'all';
}
const startPeriod = linkedPeriod();
const params = {
  map: startMap,
  period: startPeriod,
  labels: true,
  fit: false, // floor and top at the view's 5th and 99.5th percentiles
  ...settingsOf(MAPS[startMap], startPeriod), // low, high, gamma (>1 keeps the merely-okay low), height
  bounces: 3,
  maxSamples: 2048,
  denoise: true,
  pixelRatio: Math.min(devicePixelRatio, 2),
  peak: 4, // about what a MacBook's screen can do at full brightness
};
const current = () => MAPS[params.map];

// Where the labels point: mild highlands and coasts, and the hot, cold and
// muggy places that make the contrast. Names on the left sit out over the
// water.
const LEFT = new Set([
  'San Francisco',
  'Lima',
  'Lisbon',
  'Cape Town',
  'Los Angeles',
  'São Paulo',
  'Lagos',
]);
// In order of priority: where labels would overlap, the later one is left
// out, so zooming in shows more of them.
const PLACES = {
  'St. Louis': [38.63, -90.2],
  London: [51.51, -0.13],
  Tokyo: [35.68, 139.69],
  'New York': [40.71, -74.01],
  'San Francisco': [37.77, -122.42],
  'Mexico City': [19.43, -99.13],
  'São Paulo': [-23.55, -46.63],
  Lagos: [6.52, 3.38],
  Cairo: [30.04, 31.24],
  Moscow: [55.76, 37.62],
  Delhi: [28.61, 77.21],
  Beijing: [39.9, 116.4],
  Sydney: [-33.87, 151.21],
  'Cape Town': [-33.92, 18.42],
  Nairobi: [-1.29, 36.82],
  Dubai: [25.2, 55.27],
  Singapore: [1.35, 103.82],
  Lima: [-12.05, -77.04],
  Bogotá: [4.71, -74.07],
  Lisbon: [38.72, -9.14],
  Kunming: [25.04, 102.71],
  Chicago: [41.88, -87.63],
  'Los Angeles': [34.05, -118.24],
  Paris: [48.86, 2.35],
  Mumbai: [19.08, 72.88],
  Shanghai: [31.23, 121.47],
  Jakarta: [-6.21, 106.85],
  'Buenos Aires': [-34.6, -58.38],
  Reykjavík: [64.15, -21.94],
  Anchorage: [61.22, -149.9],
};

// Equal Earth (Šavrič, Patterson and Jenny 2018), as in build/export.py,
// giving grid cells (x right, y down) for a place.
const [A1, A2, A3, A4] = [1.340264, -0.081106, 0.000893, 0.003796];
function toGrid(lat, lon) {
  const t = Math.asin((Math.sqrt(3) / 2) * Math.sin((lat * Math.PI) / 180));
  const x =
    (2 * Math.sqrt(3) * ((lon * Math.PI) / 180) * Math.cos(t)) /
    (3 * (9 * A4 * t ** 8 + 7 * A3 * t ** 6 + 3 * A2 * t ** 2 + A1));
  const y = A4 * t ** 9 + A3 * t ** 7 + A2 * t ** 3 + A1 * t;
  return [
    (x + projection.xMax) / projection.cell,
    (projection.yMax - y) / projection.cell,
  ];
}

// --- scene -----------------------------------------------------------------

// preserveDrawingBuffer keeps the picture readable after it's drawn, for
// "save PNG"; without it the browser may have cleared it by then.
const renderer = new THREE.WebGLRenderer({
  antialias: false,
  preserveDrawingBuffer: true,
});
renderer.setPixelRatio(params.pixelRatio);
document.body.append(renderer.domElement);
const tracer = createPathTracer(renderer);

const overlay = document.createElement('canvas');
overlay.className = 'overlay';
document.body.append(overlay);
const ctx = overlay.getContext('2d');

const camera = new THREE.PerspectiveCamera(20, 1, 1, 2000);
const controls = new OrbitControls(camera, renderer.domElement);
// No damping: its glide after a drag keeps nudging the camera, and every
// nudge restarts the render.
controls.maxPolarAngle = Math.PI * 0.47;
// As in Google Maps: dragging slides the map, and turns it with ctrl, shift or
// cmd held (OrbitControls' own rule) or with the right button. Scrolling and
// two fingers are under gestures, below.
controls.enableZoom = false;
controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
controls.touches.ONE = THREE.TOUCH.PAN;
controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
// Only a real drag, pinch or scroll leaves the home view: a tap or click
// that doesn't move the camera keeps the caption.
let dragging = false;
controls.addEventListener('change', () => {
  moving();
  if (dragging) setMoved(true);
});
controls.addEventListener('start', () => {
  dragging = true;
  stopFlight();
});
controls.addEventListener('end', () => ((dragging = false), refine()));

// While the camera moves, trace a quick preview (a fraction of the pixels,
// one bounce) so dragging and zooming keep up; full quality resumes once it
// has been still for a moment, drawn a band of rows at a time so the GPU is
// never more than a few milliseconds from the next frame.
const PREVIEW_SCALE = 0.3;
const PREVIEW_CLAMP = 1.5; // no fireflies from the glow while moving
tracer.previewScale = PREVIEW_SCALE;
tracer.previewClamp = PREVIEW_CLAMP;
tracer.denoise = params.denoise;
let lastMove = -Infinity;
function moving() {
  lastMove = performance.now();
  tracer.reset();
}

// Low views over big grids are the slowest, so while previews can't keep up
// they get smaller, until columns are built for a new view.
let frameMs = 0; // lately, while moving
let scaledAt = 0;
function keepUp(dt) {
  // From a good frame's time, so one slow frame alone doesn't count.
  frameMs = (frameMs || 17) * 0.8 + dt * 200;
  const {previewScale: scale} = tracer;
  const now = performance.now();
  if (frameMs > 34 && scale >= 0.2) tracer.scalePreview(scale * 0.8);
  // The years play for long enough to win it back.
  else if (
    yearsPlay() &&
    scale < YEAR_SCALE &&
    frameMs < 20 &&
    now > scaledAt + 1000
  )
    tracer.scalePreview(Math.min(scale * 1.25, YEAR_SCALE));
  else return;
  scaledAt = now;
  frameMs = 0;
}

// WASD or the arrow keys slide the view across the map, faster when it's
// farther away; with shift, the arrows turn and tilt it.
const held = new Set();
let turning = false; // shift is down with them
const PAN_KEYS = {
  w: [0, 1],
  arrowup: [0, 1],
  s: [0, -1],
  arrowdown: [0, -1],
  a: [-1, 0],
  arrowleft: [-1, 0],
  d: [1, 0],
  arrowright: [1, 0],
};
let lastFrame = performance.now();
function pan(dt) {
  if (!held.size) return;
  let [right, ahead] = [0, 0];
  for (const key of held) {
    right += PAN_KEYS[key][0];
    ahead += PAN_KEYS[key][1];
  }
  if (turning) {
    pivot = controls.target.clone();
    swing(right * dt, ahead * dt * 0.6);
    controls.update();
    moving();
    return;
  }
  const forward = controls.target.clone().sub(camera.position).setY(0);
  if (forward.lengthSq() < 1e-9) forward.set(0, 0, -1);
  forward.normalize();
  const side = new THREE.Vector3(-forward.z, 0, forward.x);
  const speed = camera.position.distanceTo(controls.target) * 0.2 * dt;
  const step = forward
    .multiplyScalar(ahead * speed)
    .addScaledVector(side, right * speed);
  slide(step);
}
// Moves the view, keeping the point the camera looks at over the map.
function slide(step) {
  const to = controls.target.clone().add(step);
  // Turning about a spot can leave it off the map; it just can't go farther.
  for (const [axis, half] of [
    ['x', WORLD / 2],
    ['z', (ny * CELL) / 2],
  ]) {
    const edge = Math.max(half, Math.abs(controls.target[axis]));
    to[axis] = THREE.MathUtils.clamp(to[axis], -edge, edge);
  }
  step.subVectors(to, controls.target);
  controls.target.add(step);
  camera.position.add(step);
  controls.update();
  moving();
}

// A low, three-quarter view from the south, framed to the window. On a tall,
// narrow screen (a phone) it looks from the west instead, so the map's long
// side runs up the screen (the Americas near, Asia far, north to the left)
// and the world fills the screen rather than a strip across its middle.
function home() {
  const aspect = innerWidth / innerHeight;
  const half = THREE.MathUtils.degToRad(camera.fov / 2);
  if (isTall()) return homeTall(aspect);
  const fitWidth = (WORLD * 0.51) / (Math.tan(half) * aspect);
  const fitHeight = (ny * CELL * 0.57) / Math.tan(half);
  const distance = Math.max(fitWidth, fitHeight);
  const tilt = THREE.MathUtils.degToRad(42); // from straight down
  const target = new THREE.Vector3(0, 0, -2.5);
  const position = new THREE.Vector3(
    target.x,
    Math.cos(tilt) * distance,
    target.z + Math.sin(tilt) * distance,
  );
  return {target, position};
}
const isTall = () => innerHeight > innerWidth * 1.15;
// The phone view, pulled back just far enough that the map's corners land
// inside the screen, leaving room for the caption above and legend below.
function homeTall(aspect) {
  const tilt = THREE.MathUtils.degToRad(40); // from straight down
  const target = new THREE.Vector3(2, 0, 0);
  const offset = new THREE.Vector3(-Math.sin(tilt), Math.cos(tilt), 0);
  const hx = WORLD / 2;
  const hz = (ny * CELL) / 2;
  const corners = [];
  for (const x of [-hx, hx])
    for (const z of [-hz, hz]) corners.push(new THREE.Vector3(x, 0, z));
  const probe = camera.clone();
  probe.aspect = aspect;
  probe.updateProjectionMatrix();
  const fits = (distance) => {
    probe.position.copy(target).addScaledVector(offset, distance);
    probe.lookAt(target);
    probe.updateMatrixWorld();
    return corners.every((p) => {
      const q = p.clone().project(probe);
      return Math.abs(q.x) <= 1 && Math.abs(q.y) <= 0.8;
    });
  };
  let [near, far] = [10, 2000];
  for (let i = 0; i < 30; i++) {
    const mid = (near + far) / 2;
    if (fits(mid)) far = mid;
    else near = mid;
  }
  return {target, position: target.clone().addScaledVector(offset, far)};
}

// Camera moves: instant, or an eased flight that the render loop runs. It
// turns around the point it looks at, and rises on the way when that point
// goes far, like a plane. `then` runs on arrival.
let flight = null;
let zoom = null; // see zoomBy
let trip = 0; // counts flights, so one still being prepared can be called off
const poseOf = ({target, position}) => {
  const offset = position.clone().sub(target);
  const distance = offset.length();
  return {
    target,
    distance,
    tilt: Math.acos(offset.y / distance),
    bearing: Math.atan2(-offset.x, offset.z),
  };
};
function viewFrom({target, distance, tilt, bearing}) {
  const offset = new THREE.Vector3(
    -Math.sin(tilt) * Math.sin(bearing),
    Math.cos(tilt),
    Math.sin(tilt) * Math.cos(bearing),
  );
  return {
    target,
    position: target.clone().addScaledVector(offset, distance),
  };
}
const viewHere = () => ({
  target: controls.target.clone(),
  position: camera.position.clone(),
});
function moveTo(view, seconds = 0, then = null) {
  const from = poseOf(viewHere());
  const to = poseOf(view);
  const turn = to.bearing - from.bearing;
  to.bearing -= Math.round(turn / (2 * Math.PI)) * 2 * Math.PI; // the short way
  const far = from.target.distanceTo(to.target) * 1.1;
  const rise = Math.max(0, far - Math.max(from.distance, to.distance));
  flight = {from, to, rise, view, start: null, ms: seconds * 1000, then};
  if (!seconds) fly(performance.now());
}
function fly(now) {
  if (!flight) return;
  flight.start ??= now;
  const {from, to, rise, view, ms, then} = flight;
  const k = ms ? Math.min((now - flight.start) / ms, 1) : 1;
  // Away briskly, since a slow start looks like nothing happened, then a
  // long settle.
  const e = k * k * (6 - 8 * k + 3 * k * k);
  const at =
    k === 1
      ? view
      : viewFrom({
          target: from.target.clone().lerp(to.target, e),
          distance:
            from.distance * (to.distance / from.distance) ** e +
            rise * Math.sin(Math.PI * e),
          tilt: from.tilt + (to.tilt - from.tilt) * e,
          bearing: from.bearing + (to.bearing - from.bearing) * e,
        });
  controls.target.copy(at.target);
  camera.position.copy(at.position);
  controls.update();
  moving();
  if (k === 1) {
    flight = null;
    then?.();
    refine();
  }
}
// Whoever takes the controls stops the flight where it is.
function stopFlight() {
  trip++;
  zoom = null;
  flight = null;
  document.body.classList.remove('intro');
}
// Flies somewhere at once, building columns for the whole way there meanwhile:
// they grow in as the flight gets going.
function travel(view, seconds, then = null) {
  stopFlight();
  moveTo(view, STILL ? 0 : seconds, then);
  build('scene', Math.max(seconds * 700, 400), view);
}
function resetView(seconds = 0) {
  endTour();
  setMoved(false);
  if (seconds) travel(home(), seconds);
  else moveTo(home());
}

// The light a map stands in: the sun (or moon), the sky and the sea.
// DAY is a clear late afternoon; each map's `light` changes what suits it, and
// NIGHT (the night lights map) is a faint moon under a deep blue sky, with
// columns that glow by their own color, lighting what's around them. ink and
// halo are the page's text and what it's outlined in, near the sea's color.
const DAY = {
  night: 0,
  // Degrees above the horizon, clockwise from north, and across; the real sun
  // is 0.27, and bigger gives softer shadows.
  sunElevation: 13,
  sunAzimuth: 300,
  sunRadius: 4,
  sunIntensity: 5,
  skyIntensity: 0.85,
  exposure: 0.95,
  sun: '#ffd09a',
  zenith: '#6d9be0',
  horizon: '#c6dcf0',
  sunGlow: '#ffb375', // the sky's color toward the sun
  sunGlowAmount: 0.8,
  stars: 0,
  shallow: '#c4ded8',
  deep: '#4f83a0',
  relief: 0.6,
  waterF0: 0.03,
  waterRough: 0.1,
  glint: 0.04, // of the sun on the sea, as a share of what's real
  base: '#b8a588', // dark enough that the low sun doesn't bleach the sides
  glow: 0,
  glowAlbedo: '#a4aac4',
  bloom: 0,
  peakFrom: 2, // where light goes past white on an HDR screen: glints only
  ink: '#2b2723',
  halo: '#cddbe2',
};
const NIGHT = {
  ...DAY,
  night: 1,
  // A high moon behind the map, so the sea in view mirrors it in a broad
  // glint, as oceans do in photos from orbit.
  sunElevation: 28,
  sunAzimuth: 0,
  sunRadius: 5.72,
  sunIntensity: 0.2,
  skyIntensity: 0.34,
  exposure: 1.14,
  sun: '#b9c9ff',
  zenith: '#0a1230',
  horizon: '#1b2850',
  sunGlowAmount: 0,
  stars: 5,
  // The land is an ordinary pale surface: it's dark because little light
  // reaches it, so the cities' glow lights it up as it would.
  shallow: '#42557a',
  deep: '#1d2744',
  waterF0: 0.06,
  waterRough: 0.06,
  glint: 0.2,
  base: '#000000', // sides glow from the top down
  glow: 10,
  bloom: 0.05, // a soft halo around the brightest light
  peakFrom: 0.35, // the cities, but not the land they light
  ink: '#e9e4d8',
  halo: '#020313',
};
const lightOf = (map) => ({...(map.night ? NIGHT : DAY), ...map.light});
// The settings panel's own, which start as the map's.
const LIGHT_SETTINGS = [
  'sunElevation',
  'sunAzimuth',
  'sunRadius',
  'sunIntensity',
  'skyIntensity',
  'exposure',
];
const resetLight = () => {
  const light = lightOf(current());
  for (const key of LIGHT_SETTINGS) params[key] = light[key];
};
resetLight();
const {lerp} = THREE.MathUtils;
const color = (hex) => new THREE.Color(hex); // hex is sRGB; this is linear
const COLORS = [
  ...['sun', 'zenith', 'horizon', 'sunGlow'],
  ...['shallow', 'deep', 'base', 'glowAlbedo'],
];
// The current map's light, with its colors read and the panel's settings.
function lightNow() {
  const light = {...lightOf(current())};
  for (const key of LIGHT_SETTINGS) light[key] = params[key];
  for (const key of COLORS) light[key] = color(light[key]);
  return light;
}
// One light on its way to another. Text takes the colors of whichever is
// nearer to the eye: the ground looks pale long before halfway to day.
function mixLight(from, to, k) {
  const mixed = {};
  for (const key in to) {
    const [a, b] = [from[key], to[key]];
    if (COLORS.includes(key)) mixed[key] = a.clone().lerp(b, k);
    else if (typeof b === 'number') mixed[key] = lerp(a, b, k);
  }
  // The short way round from the sun's place to the moon's.
  const turn = ((to.sunAzimuth - from.sunAzimuth + 540) % 360) - 180;
  mixed.sunAzimuth = from.sunAzimuth + turn * k;
  // Its glint would sweep across the sea on the way, so it goes and comes back.
  if (from.night !== to.night)
    mixed.glint *= Math.max(0, 1 - 5 * Math.min(k, 1 - k));
  const near =
    from.night === to.night ? k > 0.5 : mixed.night > 0.8 === !!to.night;
  mixed.ink = (near ? to : from).ink;
  mixed.halo = (near ? to : from).halo;
  return mixed;
}
let lit = lightNow(); // the light as it is, partway through a morph or not
const exposure = () => lit.exposure;

function light() {
  const {night} = lit;
  document.body.classList.toggle('dark', isDark());
  document.documentElement.style.setProperty('--ink', lit.ink);
  document.documentElement.style.setProperty('--halo', lit.halo);
  const u = tracer.uniforms;
  const el = THREE.MathUtils.degToRad(lit.sunElevation);
  const az = THREE.MathUtils.degToRad(lit.sunAzimuth);
  u.uSunDir.value.set(
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
    -Math.cos(az) * Math.cos(el),
  );
  u.uSunCos.value = Math.cos(THREE.MathUtils.degToRad(lit.sunRadius));
  const {skyIntensity: sky} = lit;
  const set = (uniform, {r, g, b}, scale = 1) =>
    uniform.value.set(r * scale, g * scale, b * scale);
  set(u.uSun, lit.sun, lit.sunIntensity);
  set(u.uSkyZenith, lit.zenith, sky);
  set(u.uSkyHorizon, lit.horizon, sky);
  set(u.uSunGlow, lit.sunGlow, sky);
  u.uSunGlowAmount.value = lit.sunGlowAmount;
  set(u.uGlowAlbedo, lit.glowAlbedo);
  u.uBase.value = lit.base;
  u.uShallow.value = lit.shallow;
  u.uDeep.value = lit.deep;
  u.uRelief.value = lit.relief;
  u.uStars.value = lit.stars * night ** 4;
  // The glow comes on last and goes off first: it grows with the square of a
  // column's color, so the pale colors of a day map would blaze.
  u.uGlow.value = lit.glow * night ** 3;
  u.uGlowMix.value = night ** 3;
  u.uWaterF0.value = lit.waterF0;
  u.uWaterRough.value = lit.waterRough;
  u.uGlint.value = lit.glint;
  tracer.bloom = lit.bloom;
  tracer.peakFrom = lit.peakFrom;
  u.uBounces.value = params.bounces;
  // At night, previews skip bounces: aiming at the glow already lights
  // everything, and bounces cost half the time and sparkle.
  if (!GLIDE) tracer.previewBounces = night > 0.5 ? 0 : 1;
}
function setLighting() {
  lit = lightNow();
  tracer.forgetHistory();
  light();
  tracer.reset();
}

// The map's ramp, from the shortest column's color to the tallest's.
function ramp(t, out) {
  const colors = current().rampColors;
  const x = Math.min(Math.max(t, 0), 1) * (colors.length - 1);
  const i = Math.min(Math.floor(x), colors.length - 2);
  return out.copy(colors[i]).lerp(colors[i + 1], x - i);
}

// --- data ------------------------------------------------------------------

// The maps live in a worker, which decodes them and builds their columns
// (see columnsWorker.js). ask() sends it a request and resolves to the answer.
const worker = new Worker(new URL('columnsWorker.js', import.meta.url), {
  type: 'module',
});
const waiting = new Map();
let asked = 0;
function ask(type, request) {
  return new Promise((resolve, reject) => {
    waiting.set(++asked, {resolve, reject});
    worker.postMessage({id: asked, type, ...request});
  });
}
worker.onmessage = ({data: {id, result, error}}) => {
  const {resolve, reject} = waiting.get(id);
  waiting.delete(id);
  if (error) reject(new Error(error));
  else resolve(result);
};
worker.onerror = (e) => console.error('columnsWorker.js:', e.message);

// A map's file, as the worker loads it, and the size of its grid.
function fileOf(key, period) {
  if (key === 'windows')
    return {
      name: period,
      width: nx,
      height: ny,
      noData: meta.encoding.noData,
    };
  const layer = layers.layers[key];
  const {sources, tintUnit} = layer;
  const month = MAPS[key].monthly && period !== 'all';
  const year = MAPS[key].yearly && period !== 'all';
  const dated = {name: `${key}-dated`, of: key, counts: layer.counts};
  return {
    ...(year && {dated: {...dated, index: period - layer.first}}),
    name: month || year ? `${key}-${period}` : key,
    width: month ? layer.monthWidth : layer.width,
    height: month ? layer.monthHeight : layer.height,
    ...{sources: !!sources, tinted: !!tintUnit},
  };
}

// How the current map's numbers become columns.
const BLANK = new THREE.Color('#d9d4cc');
function columnSpec() {
  const map = current();
  const {low, high, gamma, height, fit} = params;
  const {log, power, sparse, colors, colorCurve, centered} = map;
  return {
    ...{low, high, gamma, height, fit},
    ...{log, power, sparse, colors, colorCurve, centered, glows: map.night},
    blank: map.empty ? Math.max(...Object.keys(map.empty).map(Number)) + 1 : 0,
    ramp: map.rampColors.map((c) => c.toArray()),
    blankColor: (map.blankColor ? color(map.blankColor) : BLANK).toArray(),
  };
}
const heightOf = (t) => columnHeight(t, params);

// The part of the map the camera sees, in scene units [x0, z0, x1, z1], with
// a margin for columns leaning in from outside it; the whole map whenever the
// view reaches the horizon.
const raycaster = new THREE.Raycaster();
function viewRegion(camera) {
  const half = [WORLD / 2, (ny * CELL) / 2];
  const whole = [-half[0], -half[1], half[0], half[1]];
  const xs = [];
  const zs = [];
  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
    [0, 1],
  ]) {
    raycaster.setFromCamera(new THREE.Vector2(sx, sy), camera);
    const {origin: o, direction: d} = raycaster.ray;
    if (d.y > -0.05) return whole;
    const t = o.y / -d.y;
    xs.push(o.x + d.x * t);
    zs.push(o.z + d.z * t);
  }
  const span = Math.max(...xs) - Math.min(...xs);
  const margin = span * 0.15 + heightOf(1) * 2;
  const seen = [
    Math.max(Math.min(...xs) - margin, whole[0]),
    Math.max(Math.min(...zs) - margin, whole[1]),
    Math.min(Math.max(...xs) + margin, whole[2]),
    Math.min(Math.max(...zs) + margin, whole[3]),
  ];
  // Turned to face nothing but open sea: keep the whole map ready.
  return seen[0] < seen[2] && seen[1] < seen[3] ? seen : whole;
}

// --- level of detail -------------------------------------------------------

// Columns aim to look `pixels` device pixels across where they stand (but
// never finer than the data), so those near the camera are finer than those
// far off. A view gets two grids: a detail grid out to the distance halfway
// (in ratio) between the nearest and farthest ground in view, and a main grid
// for everything, each sized for the near end of its range. `pixels` is set
// by hand (column size in Settings › Quality); the grids only get coarser
// than it asks when a grid would need more than MAX_CELLS.
const lod = {pixels: 1};
const MAX_CELLS = 6e6; // per grid, for the textures' memory

// What the camera sees, for planning: the ground reached by rays through a
// grid of points on the screen, clamped to the map (with the map's far
// corners when the view reaches its edge or the horizon), with distances.
function viewNow(camera) {
  camera.updateMatrixWorld();
  const half = [WORLD / 2, (ny * CELL) / 2];
  const points = [];
  let horizon = false;
  const N = 12;
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      raycaster.setFromCamera(
        new THREE.Vector2((i / N) * 2 - 1, (j / N) * 2 - 1),
        camera,
      );
      const {origin: o, direction: d} = raycaster.ray;
      if (d.y > -1e-4) {
        horizon = true;
        continue;
      }
      const t = o.y / -d.y;
      const x = o.x + d.x * t;
      const z = o.z + d.z * t;
      if (Math.abs(x) > half[0] || Math.abs(z) > half[1]) horizon = true;
      points.push(
        new THREE.Vector3(
          THREE.MathUtils.clamp(x, -half[0], half[0]),
          0,
          THREE.MathUtils.clamp(z, -half[1], half[1]),
        ),
      );
    }
  }
  if (horizon) {
    for (const sx of [-1, 1])
      for (const sz of [-1, 1])
        points.push(new THREE.Vector3(sx * half[0], 0, sz * half[1]));
  }
  const dist = points.map((p) => p.distanceTo(camera.position));
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  return {
    points,
    dist,
    region: viewRegion(camera),
    pixelAngle:
      (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / size.y,
  };
}

// The grids a view wants for columns `pixels` wide, in the map's cells: the
// main grid's block size and window, and the detail grid's (or none).
function plan(map, view, pixels) {
  const {width: W, height: H, cell} = map;
  const left = -WORLD / 2;
  const top = (-H * cell) / 2;
  const {points, dist} = view;
  const near = Math.max(Math.min(...dist), 1e-3);
  const far = Math.max(...dist, near);
  const split = Math.sqrt(near * far);
  const blockAt = (d) => (pixels * d * view.pixelAngle) / cell;

  // The main grid: everything in view.
  const [x0, z0, x1, z1] = view.region;
  const fine = Math.max(1, Math.round(blockAt(near)));
  let block = fine * Math.max(1, Math.round(blockAt(split) / fine));
  const span = (lo, hi, size, n) => {
    const end = Math.min(Math.floor(n / (size / cell)), Math.ceil(hi / size));
    return [Math.max(0, Math.min(Math.floor(lo / size), end - 1)), end];
  };
  let gx, gy;
  for (;;) {
    const size = block * cell;
    gx = span(x0 - left, x1 - left, size, W);
    gy = span(z0 - top, z1 - top, size, H);
    if ((gx[1] - gx[0]) * (gy[1] - gy[0]) <= MAX_CELLS) break;
    block += fine;
  }
  const main = {block, x: gx[0], y: gy[0], w: gx[1] - gx[0], h: gy[1] - gy[0]};

  // The detail grid: the ground nearer than the split, with a margin for
  // columns leaning in, in whole main-grid cells.
  let detail = null;
  const close = points.filter((p, i) => dist[i] <= split);
  if (block > fine && close.length) {
    const xs = close.map((p) => p.x);
    const zs = close.map((p) => p.z);
    const margin = (Math.max(...xs) - Math.min(...xs)) * 0.15 + heightOf(1) * 2;
    const size = block * cell;
    const [dx0, dx1] = span(
      Math.min(...xs) - margin - left,
      Math.max(...xs) + margin - left,
      size,
      W,
    );
    const [dy0, dy1] = span(
      Math.min(...zs) - margin - top,
      Math.max(...zs) + margin - top,
      size,
      H,
    );
    const x = Math.max(dx0, main.x);
    const y = Math.max(dy0, main.y);
    const w = Math.min(dx1, main.x + main.w) - x;
    const h = Math.min(dy1, main.y + main.h) - y;
    // The finest block that divides the main one and fits.
    for (let b = fine; b < block && w > 0 && h > 0; b++) {
      if (block % b) continue;
      const scale = block / b;
      if (w * h * scale * scale > MAX_CELLS) continue;
      detail = {block: b, scale, x, y, w, h};
      break;
    }
  }
  return {main, detail};
}

// The grids for a flight to a view: the whole map in coarse columns, so
// there's land to cross, with the view's own part of it finer.
function flightPlan(map, view, pixels) {
  const {width: W, height: H} = map;
  const {main, detail} = plan(map, view, pixels);
  const covered = main.w * main.h * main.block ** 2;
  if (covered > 0.9 * W * H) return {main, detail};
  for (let b = (detail ?? main).block; ; b++) {
    let block = b * 2;
    while ((W / block) * (H / block) > 1.2e6) block += b;
    const to = (v) => Math.ceil(v / block);
    const x = Math.floor((main.x * main.block) / block);
    const y = Math.floor((main.y * main.block) / block);
    const [w, h] = [Math.floor(W / block), Math.floor(H / block)];
    const dw = Math.min(to((main.x + main.w) * main.block), w) - x;
    const dh = Math.min(to((main.y + main.h) * main.block), h) - y;
    const scale = block / b;
    if (dw * dh * scale ** 2 > 2.5e6) continue;
    return {
      main: {block, x: 0, y: 0, w, h},
      detail: {block: b, scale, x, y, w: dw, h: dh},
    };
  }
}

// Whether grids built for plan `have` serve plan `want` as well or better:
// they cover its windows in columns at least as fine.
function serves(have, want) {
  const covers = (a, b) =>
    a.x * a.block <= b.x * b.block &&
    a.y * a.block <= b.y * b.block &&
    (a.x + a.w) * a.block >= (b.x + b.w) * b.block &&
    (a.y + a.h) * a.block >= (b.y + b.h) * b.block;
  if (have.main.block > want.main.block || !covers(have.main, want.main))
    return false;
  if (!want.detail) return true;
  const fineHave = have.detail ?? have.main;
  return (
    fineHave.block <= want.detail.block &&
    (covers(fineHave, want.detail) ||
      (have.main.block <= want.detail.block && covers(have.main, want.detail)))
  );
}

let labels = [];
let fitMid = null; // the view's median, when a centered map is fitted
let colorRange = null; // then its colors' floor and top
let grid = null; // the columns as built, for clicks and for knowing what's covered
let building = 0;
let changing = false; // a new map or column shape is being built
let viewWaits = false; // the camera settled meanwhile: look again afterwards

// Builds the columns for the view. `why` is 'scene' (a new map, column shape
// or column size: always rebuild, and morph into it over `ms`) or 'view' (the
// camera settled: keep the columns there if they cover the view at least as
// finely).
// With `going`, a view the camera is about to fly to, it builds for the
// flight. Resolves to whether the columns are ready (rather than left to a
// newer build).
async function build(why = 'scene', ms = 400, going = null) {
  if (why === 'view' && (changing || morph || flight)) {
    viewWaits = true;
    return false;
  }
  const ticket = ++building;
  const {place} = places;
  const key = params.map;
  const map = current();
  const file = fileOf(key, params.period);
  const {width: W, height: H} = file;
  const cell = WORLD / W;
  const eye = camera.clone();
  if (going) {
    eye.position.copy(going.position);
    eye.lookAt(going.target);
  }
  const want = (going ? flightPlan : plan)(
    {width: W, height: H, cell},
    viewNow(eye),
    yearsPlay() ? Math.max(lod.pixels, YEAR_PIXELS) : lod.pixels,
  );
  // Fitted to the view, the floor and top follow every move.
  if (
    why === 'view' &&
    !params.fit &&
    grid?.place === place &&
    grid.file.name === file.name &&
    serves(grid, want)
  )
    return true;
  if (why === 'scene') changing = true;
  const {main, detail} = want;
  const size = main.block * cell;
  const left = -WORLD / 2;
  const top = (-H * cell) / 2;
  const scale = W / nx; // this map's cells per open-window cell
  // A tour stop's own places come first.
  const pins = {
    ...touring?.stop.pins,
    ...(place && {[place.name]: [place.lat, place.lon]}),
  };
  const exact = !!touring?.stop.exact; // quoting its pins' own cells
  // Playing the years, each one's largest quake stands out by itself.
  const largest = largestOf(params.period);
  if (largest)
    pins[`${largest.magnitude.toFixed(1)} · ${largest.place}`] = largest.at;
  const all = {...(largest ? {} : (map.places ?? PLACES)), ...pins};
  const names = [...new Set([...Object.keys(pins), ...Object.keys(all)])];
  let built;
  try {
    built = await ask('build', {
      file,
      // A map averaged by households needs how many people each cell holds:
      // the population map, on the same grid.
      weights: map.weighted && fileOf('population', 'all'),
      spec: columnSpec(),
      ...{cell, main, detail},
      places: names.map((name) => {
        const [x, y] = toGrid(...all[name]).map((v) => Math.floor(v * scale));
        // 3 cells are about 15 km.
        return {x, y, peak: exact && pins[name] ? 0 : (map.peak ?? 0)};
      }),
      reach: 3 * scale,
    });
  } catch (error) {
    if (ticket === building) changing = false;
    console.error(error);
    return false;
  }
  if (ticket !== building) return false; // a newer build started meanwhile
  ({fitMid, colorRange} = built);
  if (params.fit) {
    [params.low, params.high] = [built.low, built.high];
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
  }

  // The window, north up, so row 0 is its far edge.
  const origin = new THREE.Vector3(
    left + main.x * size,
    0,
    top + main.y * size,
  );
  const fine = detail && {
    ...built.fine,
    x: detail.x - main.x,
    y: detail.y - main.y,
    scale: detail.scale,
    size: detail.block * cell,
  };
  const scene = await tracer.prepare({
    ...{main: built.main, detail: fine, cell: size, origin},
  });
  if (ticket !== building) {
    scene.dispose();
    return false;
  }
  changing = false;
  const morphs = why === 'scene' && !STILL;
  // Labels start from where they are now.
  const before = new Map(labels.map((l) => [l.name, labelNow(l)]));
  const seen = new Map(labels.map((l) => [l.name, l.shown]));
  const sameMap = grid?.key === key;
  tracer.setColumns(scene, morphs);
  const {data} = built.main;
  grid = {key, place, file, cell, main, detail, size, origin, data, fine};

  // Each label points at the middle of its place's column top and quotes the
  // cell's own value, not the block average. Places outside the window get
  // none.
  labels = names.flatMap((name, i) => {
    const {x: gx, y: gy, value} = built.places[i];
    const [x, z] = [left + (gx + 0.5) * cell, top + (gy + 0.5) * cell];
    const column = columnAt(x, z);
    if (!column) return [];
    const tip = new THREE.Vector3(column.x, column.height, column.z);
    const from = before.get(name) ?? {tip: tip.clone().setY(0), value};
    return [
      {
        ...{name, value, tip},
        from: sameMap ? from : {...from, value},
        shown: seen.get(name) ?? 0,
        pinned: name in pins,
      },
    ];
  });
  coverCheck = true;
  if (!GLIDE && !yearsPlay() && tracer.previewScale !== PREVIEW_SCALE)
    tracer.scalePreview(PREVIEW_SCALE);

  if (morphs) morph = {ms, start: null, k: 0, from: lit, to: lightNow()};
  else if (morph || !sameMap) {
    morph = null;
    setLighting();
  }
  if (!morph && viewWaits) {
    viewWaits = false;
    refine();
  }
  return true;
}

// --- morphing --------------------------------------------------------------

// A change of columns under way: the tracer mixes the old into the new, and
// the light moves from the old map's to the new one's.
let morph = null; // {ms, start, k (0-1, eased), from and to (lights)}
function morphStep(now) {
  if (!morph) return;
  // Started by the first frame that shows it, so none of it is missed.
  morph.start ??= now;
  const t = Math.min((now - morph.start) / morph.ms, 1);
  morph.k = t * t * (3 - 2 * t);
  lit = mixLight(morph.from, morph.to, morph.k);
  light();
  tracer.morph(morph.k);
  // Leaving the night, nothing aims at the fading glow (day columns come
  // without the means to), so bounces that find it by chance would sparkle.
  tracer.previewClamp =
    morph.to.night < morph.from.night && t < 1 ? 0.1 : PREVIEW_CLAMP;
  if (t < 1) return;
  morph = null;
  if (viewWaits) {
    viewWaits = false;
    refine();
  }
}
// A label's place and value, partway through a morph.
function labelNow({tip, value, from}) {
  if (!morph) return {tip, value};
  const counts = from.value !== NO_VALUE && value !== NO_VALUE;
  return {
    tip: from.tip.clone().lerp(tip, morph.k),
    value: counts ? lerp(from.value, value, morph.k) : value,
  };
}

// The column standing at a point of the ground (x, z), from whichever grid
// has it: the middle of its top, or null outside the grids.
function columnAt(x, z) {
  const {origin, size, main, data, fine} = grid;
  let bx = Math.floor((x - origin.x) / size);
  let by = Math.floor((z - origin.z) / size);
  if (bx < 0 || by < 0 || bx >= main.w || by >= main.h) return null;
  if (
    fine &&
    bx >= fine.x &&
    by >= fine.y &&
    bx < fine.x + fine.width / fine.scale &&
    by < fine.y + fine.height / fine.scale
  ) {
    const fx = Math.floor((x - origin.x - fine.x * size) / fine.size);
    const fy = Math.floor((z - origin.z - fine.y * size) / fine.size);
    return {
      x: origin.x + fine.x * size + (fx + 0.5) * fine.size,
      z: origin.z + fine.y * size + (fy + 0.5) * fine.size,
      height: fine.data[(fy * fine.width + fx) * 4 + 3] * fine.size,
      size: fine.size,
    };
  }
  return {
    x: origin.x + (bx + 0.5) * size,
    z: origin.z + (by + 0.5) * size,
    height: data[(by * main.w + bx) * 4 + 3] * size,
    size,
  };
}

// Whether columns stand between the camera and a label's place, looking
// from the place toward the camera until above the tallest column.
function isCovered({tip}) {
  const toward = camera.position.clone().sub(tip).normalize();
  const step = (grid.fine?.size ?? grid.size) * 0.75;
  const top = heightOf(1);
  const p = tip.clone();
  // A slightly taller neighbour is no matter, the less so the farther off.
  p.y += camera.position.distanceTo(tip) * 0.002;
  for (let i = 0; i < 500 && p.y < top; i++) {
    p.addScaledVector(toward, step);
    const column = columnAt(p.x, p.z);
    if (column && column.height > p.y) return true;
  }
  return false;
}
// Labels fade out behind columns and back in. Looked up again as the camera
// moves, a few times a second.
let coverCheck = true;
let coverAt = 0;
function fadeLabels(now, dt) {
  if (now - lastMove < 200 || morph) coverCheck = true;
  if (coverCheck && now - coverAt > 120) {
    coverAt = now;
    coverCheck = false;
    for (const label of labels)
      label.covered = !label.pinned && isCovered(label);
  }
  for (const label of labels) {
    const to = label.covered ? 0 : 1;
    label.shown = lerp(to, label.shown, Math.exp(-dt * 10));
  }
}

// After the camera settles, rebuild if the view needs other columns, and
// keep the view in the URL so a link reopens it.
let refineTimer = 0;
function refine() {
  clearTimeout(refineTimer);
  refineTimer = setTimeout(() => {
    build('view');
    saveView();
  }, 150);
}
const round = (v) => +v.toFixed(3);
function saveView() {
  const url = new URL(location.href);
  if (moved) {
    const {target: t} = controls;
    const p = camera.position;
    url.searchParams.set(
      'view',
      [t.x, t.y, t.z, p.x, p.y, p.z].map(round).join(','),
    );
  } else url.searchParams.delete('view');
  history.replaceState(null, '', url);
}
// The map and month in the URL.
function saveMap() {
  const url = new URL(location.href);
  const {map, period} = params;
  if (map === DEFAULT_MAP) url.searchParams.delete('map');
  else url.searchParams.set('map', map);
  if (MAPS[map].monthly && period !== 'all')
    url.searchParams.set('month', Number(period));
  else url.searchParams.delete('month');
  if (MAPS[map].yearly && period !== 'all')
    url.searchParams.set('year', period);
  else url.searchParams.delete('year');
  history.replaceState(null, '', url);
}
// The view a link asked for (target, then camera position), or null.
function linkedView() {
  const v = (query.get('view') || '').split(',').map(Number);
  if (v.length !== 6 || v.some((n) => !Number.isFinite(n))) return null;
  return {
    target: new THREE.Vector3(v[0], v[1], v[2]),
    position: new THREE.Vector3(v[3], v[4], v[5]),
  };
}

// Where a ray from the camera through a point on screen first meets a
// column (or the ground), marching down from the tallest column's height.
function pick(clientX, clientY) {
  const ndc = new THREE.Vector2(
    (clientX / innerWidth) * 2 - 1,
    -(clientY / innerHeight) * 2 + 1,
  );
  raycaster.setFromCamera(ndc, camera);
  const {origin: o, direction: d} = raycaster.ray;
  if (d.y >= 0) return null;
  const top = heightOf(1);
  const t0 = Math.max(0, (o.y - top) / -d.y);
  const t1 = o.y / -d.y;
  const p = new THREE.Vector3();
  const step = (grid.fine?.size ?? grid.size) * 0.25;
  for (let t = t0; t <= t1; t += step) {
    p.copy(d).multiplyScalar(t).add(o);
    const column = columnAt(p.x, p.z);
    if (column && p.y <= column.height) return p;
  }
  return p.copy(d).multiplyScalar(t1).add(o); // the ground, out at sea
}

// --- hover readout ---------------------------------------------------------

// Equal Earth backwards: latitude and longitude, in degrees, of a point in
// the open-window grid's cells (Newton's method for the latitude).
function toLatLon(gx, gy) {
  const x = gx * projection.cell - projection.xMax;
  const y = projection.yMax - gy * projection.cell;
  let t = y / A1;
  for (let i = 0; i < 8; i++) {
    const f = A1 * t + A2 * t ** 3 + A3 * t ** 7 + A4 * t ** 9 - y;
    t -= f / (A1 + 3 * A2 * t ** 2 + 7 * A3 * t ** 6 + 9 * A4 * t ** 8);
  }
  const lat = Math.asin(Math.sin(t) / (Math.sqrt(3) / 2));
  const lon =
    (3 * x * (9 * A4 * t ** 8 + 7 * A3 * t ** 6 + 3 * A2 * t ** 2 + A1)) /
    (2 * Math.sqrt(3) * Math.cos(t));
  return [(lat * 180) / Math.PI, (lon * 180) / Math.PI];
}

// Cities of 100,000 or more (GeoNames, via build/cities.py), loaded on the
// first hover: [name, country, lat, lon].
let cities = null;
// (Or, with `biggest`, the biggest that close; they're listed largest first.)
function nearestCity(lat, lon, withinKm = 150, biggest = false) {
  if (!cities) return null;
  const rad = Math.PI / 180;
  let best = null;
  let bestKm = withinKm;
  for (const city of cities) {
    const dLat = (city[2] - lat) * rad;
    const dLon = (city[3] - lon) * rad;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat * rad) * Math.cos(city[2] * rad) * Math.sin(dLon / 2) ** 2;
    const km = 12742 * Math.asin(Math.sqrt(a));
    if (km < bestKm) {
      if (biggest) return city;
      [best, bestKm] = [city, km];
    }
  }
  return best;
}
const degrees = (v, pos, neg) =>
  `${Math.abs(v).toFixed(1)}°${v >= 0 ? pos : neg}`;

// A small label by the mouse: the nearest city (or the coordinates) and the
// value of the cell under it. Hidden over the sea and while dragging.
// What a cell without a number says, in the map's own words, or null for a
// real value.
const emptyText = (v) =>
  v === 0 && inYear()
    ? `None this strong by ${params.period}`
    : (current().empty?.[v] ?? null);
const readout = document.createElement('div');
readout.className = 'readout';
readout.hidden = true;
document.body.append(readout);
let hover = null;
let hoverFrame = 0;
async function showReadout() {
  hoverFrame = 0;
  const at = hover;
  // Not while the columns are changing: they don't stand for anything yet.
  if (!at || !grid || changing || morph) return (readout.hidden = true);
  const hit = pick(at.x, at.y);
  const {file: src, cell} = grid;
  const cx = hit && Math.floor((hit.x + WORLD / 2) / cell);
  const cy = hit && Math.floor((hit.z + (src.height * cell) / 2) / cell);
  const inside = hit && cx >= 0 && cy >= 0 && cx < src.width && cy < src.height;
  const {value, source, below, news} = inside
    ? await ask('valueAt', {file: src, x: cx, y: cy})
    : {value: NO_VALUE};
  // The pointer or the map moved on while the worker looked it up.
  if (hover !== at || grid.file !== src || changing || morph) return;
  if (value === NO_VALUE) return (readout.hidden = true);
  const [lat, lon] = toLatLon(
    (hit.x + WORLD / 2) / CELL,
    (hit.z + (ny * CELL) / 2) / CELL,
  );
  const city = nearestCity(lat, lon);
  const place = city
    ? `${city[0]}, ${city[1]}`
    : `${degrees(lat, 'N', 'S')} ${degrees(lon, 'E', 'W')}`;
  const map = current();
  readout.replaceChildren(place, document.createElement('br'));
  const b = document.createElement('b');
  b.textContent =
    emptyText(value) ??
    map.format(value) +
      (typeof map.readout === 'string' ? map.readout : map.readout(value));
  if (map.top && params.period === 'all' && value > map.top)
    b.textContent += map.doubt;
  readout.append(b);
  // Where it stands among the households in view.
  if (map.weighted && !emptyText(value) && below !== null) {
    const rank = document.createElement('small');
    rank.textContent =
      below >= 0.5
        ? `bigger than ${Math.round(below * 100)}% of the homes in view`
        : `smaller than ${Math.round((1 - below) * 100)}% of the homes in view`;
    readout.append(document.createElement('br'), rank);
  }
  if (map.detail ? !emptyText(value) : source) {
    const note = document.createElement('small');
    // The depth is typical of all the years, so it isn't quoted for one.
    note.textContent = inYear()
      ? `${news || 'none'} in ${params.period}`
      : map.detail
        ? map.detail(source, value)
        : layers.layers[grid.key].sources[source];
    readout.append(document.createElement('br'), note);
  }
  // Beside the pointer, kept on screen: to the left of it near the right
  // edge, above it near the bottom (a finger covers what's below).
  readout.hidden = false;
  const {offsetWidth: rw, offsetHeight: rh} = readout;
  const gap = hover.touch ? 24 : 14;
  const x =
    hover.x + gap + rw > innerWidth - 8 ? hover.x - gap - rw : hover.x + gap;
  const y =
    hover.touch || hover.y + gap + rh > innerHeight - 8
      ? hover.y - gap - rh
      : hover.y + gap;
  readout.style.transform = `translate(${Math.max(8, x)}px, ${Math.max(8, y)}px)`;
}
let citiesLoad = null;
function loadCities() {
  citiesLoad ??= fetch('data/cities.json')
    .then((r) => r.json())
    .then((list) => {
      cities = list;
      if (hover) showReadout();
    });
  return citiesLoad;
}
renderer.domElement.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse' || e.buttons) {
    if (e.pointerType === 'mouse') readout.hidden = true;
    return;
  }
  loadCities();
  hover = {x: e.clientX, y: e.clientY};
  hoverFrame ||= requestAnimationFrame(showReadout);
});
// On a touch screen a tap shows the readout, until the next touch. A touch
// that turns into a drag or pinch, or lasts long, isn't a tap.
let touchStart = null;
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse') return;
  touchStart = e.isPrimary
    ? {x: e.clientX, y: e.clientY, t: performance.now()}
    : null;
});
renderer.domElement.addEventListener('pointerup', (e) => {
  const tap =
    touchStart &&
    e.isPrimary &&
    Math.hypot(e.clientX - touchStart.x, e.clientY - touchStart.y) < 10 &&
    performance.now() - touchStart.t < 400;
  touchStart = null;
  if (!tap) return;
  loadCities();
  hover = {x: e.clientX, y: e.clientY, touch: true};
  showReadout();
});
// A finger leaves the canvas as it lifts, so only the mouse leaving hides it.
for (const type of ['pointerleave', 'pointerdown', 'wheel']) {
  renderer.domElement.addEventListener(type, (e) => {
    if (type === 'pointerleave' && e.pointerType !== 'mouse') return;
    hover = null;
    readout.hidden = true;
  });
}

// --- gestures --------------------------------------------------------------

// OrbitControls pans at one speed for the whole screen. Here the spot that was
// grabbed, at the height it was grabbed, stays under the pointer instead.
let grabHeight = 0;
renderer.domElement.addEventListener(
  'pointerdown',
  (e) => {
    if (!e.isPrimary) return;
    const hit = grid && pick(e.clientX, e.clientY);
    grabHeight = Math.min(hit?.y ?? 0, camera.position.y / 2);
  },
  {capture: true},
);
function grabbed({x, y}) {
  camera.updateMatrixWorld();
  raycaster.setFromCamera(
    new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2),
    camera,
  );
  const {origin, direction} = raycaster.ray;
  // Near the horizon a pixel spans half the world, so don't look that far.
  const drop = Math.max(-direction.y, 0.06);
  return direction
    .clone()
    .multiplyScalar((origin.y - grabHeight) / drop)
    .add(origin)
    .setY(0);
}
controls._pan = () =>
  slide(grabbed(controls._panStart).sub(grabbed(controls._panEnd)));

// OrbitControls turns about the middle of the view. Here the camera swings
// around the spot where the gesture began, which stays put on screen.
let pivot = null;
controls.addEventListener('start', () => (pivot = null));
const findPivot = () =>
  spotAt(controls._rotateStart.x, controls._rotateStart.y);
// The spot on the map under a point on screen.
function spotAt(x, y) {
  camera.updateMatrixWorld();
  const hit = grid && pick(x, y);
  // Not the sky, nor open sea far off toward the horizon.
  const near =
    hit &&
    (Math.max(Math.abs(hit.x), Math.abs(hit.z)) < WORLD ||
      hit.distanceTo(camera.position) < controls.getDistance() * 2);
  return near ? hit : controls.target.clone();
}
const UP = new THREE.Vector3(0, 1, 0);
const LOWEST = 0.09; // radians the camera stays above the pivot
function swing(turn, tip) {
  pivot ??= findPivot();
  const {position} = camera;
  const ahead = controls.target.clone().sub(position).normalize();
  const flat = ahead.clone().setY(0).normalize();
  const right = new THREE.Vector3().crossVectors(flat, UP);
  const arm = position.clone().sub(pivot);
  // Tip no further than straight down, the lowest view, or the pivot's level.
  const polar = Math.acos(-ahead.y);
  const above = Math.atan2(arm.y, -arm.dot(flat));
  const most = Math.min(controls.maxPolarAngle - polar, above - LOWEST);
  tip = THREE.MathUtils.clamp(
    tip,
    Math.min(0.01 - polar, 0),
    Math.max(most, 0),
  );
  for (const v of [arm, ahead])
    v.applyAxisAngle(right, tip).applyAxisAngle(UP, turn);
  position.copy(pivot).add(arm);
  // Look at a point as far off as the pivot, so zooming keeps its pace.
  controls.target.copy(position).addScaledVector(ahead, -arm.dot(ahead));
  camera.lookAt(controls.target);
}
controls._rotateLeft = (angle) => swing(-angle, 0);
controls._rotateUp = (angle) => swing(0, -angle);

// Zooming keeps the spot under the pointer where it is. Each step is eased
// over a few frames, so a mouse wheel's notches run together. `amount` is the
// log of how much closer to get.
const NEAREST = 3;
function zoomBy(amount, x, y, rate = 20) {
  if (!grid) return;
  const same = zoom && Math.hypot(x - zoom.x, y - zoom.y) < 3;
  const left = same ? zoom.left : 0;
  if (!same) {
    stopFlight();
    zoom = {x, y, at: spotAt(x, y)};
  }
  zoom.left = left + amount;
  zoom.rate = rate;
  setMoved(true);
}
const zoomCenter = (amount) =>
  zoomBy(amount, innerWidth / 2, innerHeight / 2, 8);
function zoomStep(dt) {
  if (!zoom) return;
  let step = zoom.left * (1 - Math.exp(-dt * zoom.rate));
  if (STILL || Math.abs(zoom.left) < 0.004) step = zoom.left;
  zoomAbout(zoom.at, step);
  zoom.left -= step;
  if (zoom.left) return;
  zoom = null;
  refine();
}
function zoomAbout(at, amount) {
  const {position} = camera;
  const ahead = controls.target.clone().sub(position).normalize();
  const farthest = homeDistance() * 1.25;
  const scale = THREE.MathUtils.clamp(
    Math.exp(-amount),
    Math.min(NEAREST / position.distanceTo(at), 1),
    Math.max(farthest / controls.getDistance(), 1),
  );
  position.sub(at).multiplyScalar(scale).add(at);
  // Look at the ground ahead, and keep that on the map.
  const {target} = controls;
  target.copy(position).addScaledVector(ahead, -position.y / ahead.y);
  const on = target.clone();
  on.x = THREE.MathUtils.clamp(on.x, -WORLD / 2, WORLD / 2);
  on.z = THREE.MathUtils.clamp(on.z, (-ny * CELL) / 2, (ny * CELL) / 2);
  position.add(on).sub(target);
  target.copy(on);
  controls.update();
  moving();
}
const homeDistance = () => {
  const {target, position} = home();
  return position.distanceTo(target);
};

// A trackpad pinch arrives as a wheel with ctrl held. The rates are Google
// Maps', measured by sending it wheel events: a pinch of 100 zooms 4 times, a
// scroll of 100 zooms 1.4 times, and one big notch of a mouse wheel 1.24.
renderer.domElement.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    hover = null;
    readout.hidden = true;
    const by = -e.deltaY * (e.deltaMode ? 16 : 1);
    const amount = e.ctrlKey
      ? by * 0.0139
      : THREE.MathUtils.clamp(by, -62, 62) * 0.0035;
    if (amount) zoomBy(amount, e.clientX, e.clientY);
  },
  {capture: true, passive: false},
);
// Safari on a Mac reports a pinch its own way.
if (!navigator.maxTouchPoints) {
  let scale = 1;
  renderer.domElement.addEventListener('gesturestart', (e) => {
    e.preventDefault();
    scale = 1;
  });
  renderer.domElement.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    zoomBy(1.39 * Math.log(e.scale / scale), e.clientX, e.clientY);
    ({scale} = e);
  });
}
// A double click (or tap) zooms in on that spot; with the right button, out.
renderer.domElement.addEventListener('dblclick', (e) =>
  zoomBy(Math.LN2, e.clientX, e.clientY, 8),
);
renderer.domElement.addEventListener('auxclick', (e) => {
  if (e.button === 2 && e.detail === 2)
    zoomBy(-Math.LN2, e.clientX, e.clientY, 8);
});

// Two fingers on a touch screen hold the map: spreading them zooms, moving
// them slides it and twisting turns it. Side by side and moving up or down
// together, they tilt it instead.
let hands = null; // {first, last (the fingers), mode, turned}
const TWIST = 0.2; // radians of twist before it counts
function fingers() {
  const [a, b] = controls._pointers.map((id) => controls._pointerPositions[id]);
  return {
    ...{a: a.clone(), b: b.clone()},
    middle: a.clone().add(b).multiplyScalar(0.5),
    apart: Math.max(a.distanceTo(b), 1),
    angle: Math.atan2(b.y - a.y, b.x - a.x),
  };
}
controls._handleTouchStartDollyPan = () => {
  const first = fingers();
  hands = {first, last: first, mode: null, turned: 0};
};
controls._handleTouchMoveDollyPan = () => {
  const {first, last} = hands;
  const now = fingers();
  if (!hands.mode) {
    // Wait until both have moved, or one alone a good way.
    const da = now.a.clone().sub(first.a);
    const db = now.b.clone().sub(first.b);
    const [less, more] = [da.length(), db.length()].sort((x, y) => x - y);
    if (less < 4 && more < 16) return;
    const upright = (d) => Math.abs(d.y) > Math.abs(d.x);
    const together = da.y * db.y > 0 && upright(da) && upright(db);
    const beside = !upright(first.b.clone().sub(first.a));
    hands.mode = together && beside ? 'tilt' : 'hold';
    hands.last = now;
    return;
  }
  hands.last = now;
  if (hands.mode === 'tilt') {
    pivot = controls.target.clone();
    swing(0, (-Math.PI * (now.middle.y - last.middle.y)) / innerHeight);
    return;
  }
  zoomAbout(
    spotAt(last.middle.x, last.middle.y),
    Math.log(now.apart / last.apart),
  );
  const twist = Math.atan2(
    Math.sin(now.angle - last.angle),
    Math.cos(now.angle - last.angle),
  );
  hands.turned += twist;
  if (hands.turning || Math.abs(hands.turned) > TWIST) {
    hands.turning = true;
    pivot = spotAt(last.middle.x, last.middle.y);
    swing(twist, 0);
  }
  slide(grabbed(last.middle).sub(grabbed(now.middle)));
};

// --- overlay ---------------------------------------------------------------

// Splits text into lines no wider than maxWidth in the context's font.
function wrap(c, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && c.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  return [...lines, line];
}

const isDark = () => lit.ink === NIGHT.ink;
// Type over the map: dark on light looks thinner than light on dark, so by day
// it's a step heavier.
const type = (weight, size) =>
  `${weight + (isDark() ? 0 : 100)} ${size}px ${FONT}`;
// Text with an outline, so it stays readable over columns: the ground's color
// at night, and by day a paler one, which land and sea both stand apart from.
function halo(c, u, text, x, y) {
  c.save();
  c.lineWidth = 4 * u;
  c.strokeStyle = isDark()
    ? lit.halo
    : `color-mix(in srgb, ${lit.halo} 30%, white)`;
  c.lineJoin = 'round';
  c.globalAlpha *= 0.9;
  c.strokeText(text, x, y);
  c.restore();
  c.fillText(text, x, y);
}

// Narrower or shorter than this (in CSS pixels, as in index.html's media
// query), the page is laid out for a phone: the caption goes under the tabs
// with the sources, and the legend sits above the buttons at the bottom.
const isPhone = () => innerWidth <= 600 || innerHeight <= 500;
const TOUCH_HINT = 'Drag to move · pinch to zoom · two fingers turn and tilt';
const projected = new THREE.Vector3();
const legendTint = new THREE.Color();
function drawOverlay(c, w, h) {
  const map = current();
  const dpr = w / innerWidth;
  const narrow = isPhone();
  // One unit of type scale, in device pixels: it grows with the window but
  // never drops below a CSS pixel, so text stays readable on a phone.
  const u =
    dpr * Math.max(Math.min(innerWidth, innerHeight * 1.6) / 1000, 0.95);
  c.clearRect(0, 0, w, h);
  if (GLIDE) return;
  c.fillStyle = lit.ink;
  c.textBaseline = 'alphabetic';

  // Caption, top left: what the map shows, in small type, since the tabs
  // name it. It hides once the camera leaves the home view, so the map has
  // the screen.
  const pad = narrow ? 14 * dpr : 36 * u;
  const top = narrow ? tabs.getBoundingClientRect().bottom * dpr + 6 * u : pad;
  // A phone has room for the caption or the year.
  const full = !moved && !places.place && !(narrow && inYear());
  let captionBottom = 0;
  if (full) {
    c.font = type(400, 9.5 * u);
    c.letterSpacing = `${2.4 * u}px`;
    const width = narrow ? w - 2 * pad - 4 * u : 470 * u;
    let y = top + 12 * u;
    for (const line of wrap(c, map.kicker(params.period), width)) {
      halo(c, u, line, pad + 2 * u, y);
      y += 14 * u;
    }
    c.letterSpacing = '0px';
    c.font = type(300, 11.5 * u);
    c.globalAlpha = 0.85;
    y += 3 * u;
    for (const line of wrap(c, map.subtitle(params.period), width)) {
      halo(c, u, line, pad + 2 * u, y);
      y += 15 * u;
    }
    if (narrow) {
      c.font = type(300, 10 * u);
      c.globalAlpha = 0.8;
      y += 3 * u;
      for (const line of wrap(c, map.source.join(' '), width)) {
        halo(c, u, line, pad + 2 * u, y);
        y += 13 * u;
      }
      c.font = type(400, 10 * u);
      c.globalAlpha = 0.85;
      y += 4 * u;
      halo(c, u, TOUCH_HINT, pad + 2 * u, y);
    }
    captionBottom = y;
    c.globalAlpha = 1;
  }

  // The year, large, while the years play: under the caption, or in its
  // place away from the home view.
  if (inYear() && !(places.place && !narrow)) {
    const count = layers.layers.quakes.counts[params.period - FIRST_YEAR];
    let y = (full ? captionBottom : top) + 42 * u;
    c.font = type(200, 46 * u);
    halo(c, u, params.period, pad + u, y);
    c.font = type(300, 11.5 * u);
    c.globalAlpha = 0.85;
    y += 17 * u;
    halo(c, u, `${count.toLocaleString()} earthquakes`, pad + 2 * u, y);
    c.font = type(300, 10 * u);
    y += 14 * u;
    halo(
      c,
      u,
      'Later years also caught more of the small ones',
      pad + 2 * u,
      y,
    );
    c.globalAlpha = 1;
    captionBottom = y + 6 * u;
  }

  // Legend, bottom left: the ramp with the floor and top it stands for. On a
  // phone it sits above the reset and settings buttons.
  let bottom = h - pad;
  // Above a tour's card, or a place's on a phone, where they'd meet.
  const sheet = touring ? card : places.place && narrow ? places.card : null;
  const cardTop = sheet ? sheet.getBoundingClientRect().top : Infinity;
  if (sheet && innerWidth < 1450) bottom = cardTop * dpr - 10 * u;
  else if (narrow) {
    const guiTop = gui._closed
      ? gui.domElement.getBoundingClientRect().top
      : innerHeight - 50;
    bottom = Math.min(guiTop, help.getBoundingClientRect().top) * dpr - 8 * u;
  }
  const lx = pad + 3 * u;
  const ly = bottom - 20 * u;
  const lw = 200 * u;
  const lh = 5 * u;
  // The bar runs from floor to top as the columns' heights do, colored as
  // the columns are (their color leans toward the top of the ramp).
  const range = colorRange ?? params;
  const format = (colorRange && map.colorFormat) || map.format;
  const shape = (v) => shapeOf(v, range, map.log);
  const gradient = c.createLinearGradient(lx, 0, lx + lw, 0);
  for (let i = 0; i <= 32; i++) {
    ramp((i / 32) ** (map.colorCurve ?? params.gamma * 0.6), legendTint);
    gradient.addColorStop(i / 32, `#${legendTint.getHexString()}`);
  }
  c.fillStyle = gradient;
  c.fillRect(lx, ly, lw, lh);
  c.fillStyle = lit.ink;
  c.font = type(300, 11 * u);
  // In-between values, for maps that name some, under a small tick each;
  // the ends then say "≤" and "+" to leave them room.
  const ticks = fitMid === null ? (map.ticks ?? []) : [fitMid];
  c.textAlign = 'center';
  for (const v of ticks) {
    const t = shape(v);
    if (t <= 0.15 || t >= 0.85) continue;
    c.fillRect(lx + t * lw - 0.5 * u, ly + lh, u, 3 * u);
    halo(c, u, format(v), lx + t * lw, ly + lh + 15 * u);
  }
  const [less, more] = ticks.length ? ['≤ ', '+'] : ['', ' or more'];
  c.textAlign = 'left';
  halo(
    c,
    u,
    range.low > 0
      ? ticks.length
        ? less + format(range.low)
        : `${format(range.low)} or less`
      : format(range.low),
    lx,
    ly + lh + 15 * u,
  );
  c.textAlign = 'right';
  halo(
    c,
    u,
    `${format(range.high)}${colorRange || range.high < maxOf(map, params.period) ? more : ''}`,
    lx + lw,
    ly + lh + 15 * u,
  );
  c.textAlign = 'left';
  c.font = type(400, 10 * u);
  c.letterSpacing = `${2 * u}px`;
  halo(c, u, colorRange ? map.colorLegend : map.legend, lx, ly - 9 * u);
  if (colorRange) {
    // The heights, which keep the map's own scale.
    c.letterSpacing = '0px';
    c.font = type(300, 10 * u);
    c.globalAlpha = 0.85;
    halo(c, u, map.heightNote(), lx, ly - 25 * u);
    c.globalAlpha = 1;
  }
  c.letterSpacing = '0px';

  // Source, bottom right, at the home view.
  if (full && !narrow) {
    c.textAlign = 'right';
    c.globalAlpha = 0.8;
    c.font = type(300, 10 * u);
    halo(c, u, map.source[0], w - pad, h - pad - 13 * u);
    halo(c, u, map.source[1], w - pad, h - pad);
    c.globalAlpha = 1;
    c.textAlign = 'left';
  }

  // (Until a new map's columns are ready, the labels are the last map's.)
  if (!params.labels || map.labels === false || grid?.key !== params.map)
    return;
  // City labels: a dot on the column's top and a fine leader to the name,
  // skipping any whose name would overlap one already drawn or a button.
  const bar = tabs.getBoundingClientRect();
  const rail = compass.getBoundingClientRect();
  const about = places.card.getBoundingClientRect(); // empty when closed
  const taken = [
    [about.left, about.top, about.right, about.bottom].map((v) => v * dpr),
    [bar.left, bar.top, bar.right, bar.bottom].map((v) => v * dpr),
    [rail.left, rail.top, rail.right, rail.bottom].map((v) => v * dpr),
  ];
  c.font = type(300, 12 * u);
  for (const label of labels) {
    const {name} = label;
    if (label.covered && label.shown < 0.05) continue;
    const {tip, value} = labelNow(label);
    projected.copy(tip).project(camera);
    if (projected.z > 1 || Math.abs(projected.x) > 1.2) continue;
    const x = (projected.x * 0.5 + 0.5) * w;
    const y = (-projected.y * 0.5 + 0.5) * h;
    // Leaders on the left run straight out over the water (when north is
    // up); the rest rise. A label that would run off the screen tries the
    // other side, and is left out if it doesn't fit there either.
    const shown =
      value === NO_VALUE || emptyText(value) ? '–' : map.format(value);
    const text = map.labelValues === false ? name : `${name}  ${shown}`;
    const tw = c.measureText(text).width;
    const layout = (side) => {
      const top = side < 0 ? y : y - 30 * u;
      const tx = x + side * (side < 0 ? 34 : 11) * u;
      const box = [
        Math.min(x, side < 0 ? tx - tw : tx) - 4 * u,
        top - 10 * u,
        Math.max(x, side < 0 ? tx : tx + tw) + 4 * u,
        Math.max(y, top + 8 * u) + 3 * u,
      ];
      return {side, top, tx, box};
    };
    const preferred = LEFT.has(name) && !isTall() ? -1 : 1;
    const onScreen = ({box}) =>
      box[0] >= 0 &&
      box[2] <= w &&
      box[1] >= captionBottom &&
      box[3] <= Math.min(ly - 20 * u, cardTop * dpr - 6 * u);
    const isFree = ({box}) =>
      !taken.some(
        (b) => box[0] < b[2] && b[0] < box[2] && box[1] < b[3] && b[1] < box[3],
      );
    const fit = [layout(preferred), layout(-preferred)].find(
      (l) => onScreen(l) && isFree(l),
    );
    if (!fit) continue;
    const {side, top, tx, box} = fit;
    taken.push(box);
    c.globalAlpha = label.shown;
    c.strokeStyle = lit.ink;
    c.lineWidth = Math.max(0.75, 0.8 * u);
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x, top);
    c.lineTo(x + side * (side < 0 ? 30 : 8) * u, top);
    c.stroke();
    c.beginPath();
    c.arc(x, y, 2.2 * u, 0, Math.PI * 2);
    c.fill();
    c.textAlign = side < 0 ? 'right' : 'left';
    halo(c, u, text, tx, top + 4 * u);
    c.textAlign = 'left';
  }
  c.globalAlpha = 1;
}

// --- places ----------------------------------------------------------------

// Clicking the map (or finding a town by name) opens a card with every map's
// number for it; see places.js.
const places = createPlaces({
  rows: Object.entries(MAPS).map(([key, map]) => [
    ...[key, map.button],
    key === 'quakes'
      ? (n) => `${n} within ${units('60 mi', '97 km')}`
      : (v) => map.format(v) + (map.cardUnit ?? map.readout),
  ]),
  onMap: (key) => switchMap(key),
  onPick(place) {
    endTour();
    showPlace(place);
    setMoved(true);
    const {target, distance, bearing} = poseOf(viewHere());
    const view = stopView({
      ...{at: [place.lat, place.lon], tilt: 52, distance: 12},
      bearing: THREE.MathUtils.radToDeg(bearing),
    });
    const far = target.distanceTo(view.target) + Math.abs(distance - 12) / 4;
    travel(view, Math.min(1.6 + far * 0.03, 4));
  },
  onChange(place) {
    const url = new URL(location.href);
    if (place) url.searchParams.set('place', `${place.lat},${place.lon}`);
    else url.searchParams.delete('place');
    history.replaceState(null, '', url);
    build('view'); // for its label
  },
});
const showPlace = (place) => places.open(place).catch(console.error);

// The town a click or tap means: the biggest within about 20 pixels, so a city
// wins over its suburbs from afar, or the nearest.
async function clickPlace(x, y) {
  if (!grid || changing || morph || touring) return;
  const hit = pick(x, y);
  const onLand = hit && columnAt(hit.x, hit.z)?.height > 0;
  await loadCities();
  const spot =
    onLand &&
    toLatLon((hit.x + WORLD / 2) / CELL, (hit.z + (ny * CELL) / 2) / CELL);
  const pixel =
    (2 *
      hit?.distanceTo(camera.position) *
      Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) /
    innerHeight;
  const city =
    spot &&
    (nearestCity(...spot, 20 * pixel * KM_PER_UNIT, true) ??
      nearestCity(...spot));
  const place = city && (await places.find(city[2], city[3]));
  if (place) showPlace(place);
  else places.close();
}
// A double click zooms instead, so a click waits to see if it's one.
let clicked = 0;
let pressed = null;
renderer.domElement.addEventListener('pointerdown', (e) => {
  pressed = e.isPrimary && !e.button && {x: e.clientX, y: e.clientY};
});
renderer.domElement.addEventListener('click', (e) => {
  clearTimeout(clicked);
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.detail > 1 || !pressed) return;
  if (Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > 5) return;
  const {clientX, clientY} = e;
  clicked = setTimeout(
    () => clickPlace(clientX, clientY).catch(console.error),
    250,
  );
});

// --- map buttons -----------------------------------------------------------

// The maps as a row of tabs, top right; number keys switch too. At the
// bottom, a line on how to move, which becomes a reset button (or Escape)
// once the camera has moved.
const nav = document.createElement('nav');
nav.className = 'maps';
const buttons = Object.entries(MAPS).map(([key, map], i) => {
  const b = document.createElement('button');
  b.textContent = map.button;
  b.title = `Key ${i + 1}`;
  b.onclick = () => (switchMap(key), b.blur());
  nav.append(b);
  return [key, b];
});
const help = document.createElement('div');
help.className = 'help';
const hint = document.createElement('span');
hint.textContent =
  'Drag to move · scroll or pinch to zoom · ctrl-drag to turn and tilt · click a city for its numbers';
const resetButton = document.createElement('button');
resetButton.innerHTML = 'Reset<span> view</span>'; // just Reset on a phone
resetButton.onclick = () => (
  places.close(),
  resetView(1.2),
  resetButton.blur()
);
const tourButton = document.createElement('button');
tourButton.textContent = '▶ Tour';
tourButton.onclick = () => (startTour(), tourButton.blur());
const searchButton = document.createElement('button');
searchButton.className = 'find';
searchButton.textContent = 'Find a city';
searchButton.title = 'Key /';
searchButton.onclick = () => places.startSearch();
help.append(tourButton, searchButton, hint, resetButton);

// As on Google Maps, at the right: a compass whose needle keeps to north (click
// to face it), a switch between straight down and tilted, and zoom.
const compass = document.createElement('div');
compass.className = 'compass';
const compassButton = (html, label, onclick) => {
  const b = document.createElement('button');
  b.innerHTML = html;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.onclick = () => (onclick(), b.blur());
  compass.append(b);
  return b;
};
const lookFrom = (change) => {
  stopFlight();
  setMoved(true);
  moveTo(viewFrom({...poseOf(viewHere()), ...change}), STILL ? 0 : 0.6);
};
const isFlat = () => controls.getPolarAngle() < 0.1;
// Only on a phone, where there's no room for the button at the bottom.
compassButton(
  '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="8.5" cy="8.5" r="5.5"/><path d="m13 13 5 5"/></svg>',
  'Find a city',
  () => places.startSearch(),
).className = 'find';
compassButton(
  '<svg viewBox="0 0 20 20" width="20" height="20"><path d="M10 1 13 10H7z" fill="#e2513f"/><path d="M10 19 7 10h6z" fill="currentColor" opacity=".55"/></svg>',
  'Face north',
  () => lookFrom({bearing: 0}),
);
const needle = compass.querySelector('button:not(.find) svg');
const tiltButton = compassButton('', 'Tilt the map or look straight down', () =>
  lookFrom({tilt: isFlat() ? 0.95 : 0.02}),
);
compassButton('+', 'Zoom in', () => zoomCenter(Math.LN2)).className = 'zoom';
compassButton('−', 'Zoom out', () => zoomCenter(-Math.LN2)).className = 'zoom';
document.body.append(compass);
function drawCompass() {
  needle.style.transform = `rotate(${controls.getAzimuthalAngle()}rad)`;
  const text = isFlat() ? '3D' : '2D';
  if (tiltButton.textContent !== text) tiltButton.textContent = text;
}

// The open-window and rain maps' months, under the tabs: a play button that runs
// through them, the whole year, and each month (also the space bar, and the
// comma and period keys to step). The play button moves to whichever strip is
// up.
const months = document.createElement('nav');
months.className = 'months';
const playButton = document.createElement('button');
playButton.className = 'play';
playButton.onclick = () => (setPlaying(!playing), playButton.blur());
months.append(playButton);
const monthButtons = meta.periods.map((period) => {
  const b = document.createElement('button');
  const name = period === 'all' ? 'Year' : monthName(period).slice(0, 3);
  // On a phone only the first letter shows (all of "Year").
  b.append(period === 'all' ? name : name[0]);
  if (period !== 'all') {
    const rest = document.createElement('span');
    rest.textContent = name.slice(1);
    b.append(rest);
    b.setAttribute('aria-label', monthName(period));
  }
  b.onclick = () => (setPlaying(false), setPeriod(period), b.blur());
  months.append(b);
  return [period, b];
});
const tabs = document.createElement('div');
tabs.className = 'tabs';
// The earthquake map's years, in the same place: play, all of them, and a
// slider to drag through them.
const years = document.createElement('nav');
years.className = 'months years';
const allYears = document.createElement('button');
allYears.textContent = 'All years';
allYears.onclick = () => (setPlaying(false), setPeriod('all'), allYears.blur());
const timeline = new GUI({container: years, title: ''});
const shownYear = {year: LAST_YEAR};
let wantedYear = null; // where the slider is, if the map isn't there yet
const yearSlider = timeline
  .add(shownYear, 'year', FIRST_YEAR, LAST_YEAR, 1)
  .onChange((year) => (setPlaying(false), (wantedYear = String(year))));
years.prepend(allYears);
tabs.append(nav, months, years);
document.body.append(tabs, help);

let playing = false;
let nextMonthAt = 0;
const MONTH_MS = 900; // a morph from one month to the next
const HOLD_MS = 250; // and a beat on each
const YEAR_MS = 450; // years go by faster, without a beat
// Nothing else moves while the years play, so they're drawn sharper than other
// motion, but in wider columns (in pixels): morphing every column each frame is
// what takes the time.
const YEAR_SCALE = 0.5;
const YEAR_PIXELS = 2;
const yearsPlay = () => playing && !!current().yearly;
// Whether the map stands at one year, and that year's largest quake.
function inYear() {
  return !!current().yearly && params.period !== 'all';
}
function largestOf(period) {
  if (!inYear()) return null;
  return layers.layers.quakes.largest[period - FIRST_YEAR];
}
function setPlaying(on) {
  const before = yearsPlay();
  playing = on;
  if (yearsPlay() !== before)
    tracer.scalePreview(before ? PREVIEW_SCALE : YEAR_SCALE);
  if (before && !on) refine(); // back to the finest columns
  nextMonthAt = 0;
  playButton.textContent = on ? '❚❚' : '▶';
  const does = on ? 'Pause' : `Play the ${current().yearly ? 'years' : 'year'}`;
  playButton.title = `${does} (space)`;
  playButton.setAttribute('aria-label', does);
  // Fetch every month up front, so none is waited for on the way (the years
  // are all in one file).
  if (on)
    for (const period of current().yearly ? YEARS.slice(0, 1) : meta.periods)
      ask('preload', {file: fileOf(params.map, period)}).catch(console.error);
}
// The panel's changes stay with the map they were made on.
function keepSettings() {
  const {low, high, gamma, height, fit} = params;
  Object.assign(settingsOf(current(), params.period), {
    ...{low, high, gamma, height, fit},
  });
}
function setPeriod(period, ms = current().yearly ? YEAR_MS : MONTH_MS) {
  if (period === params.period) return;
  keepSettings();
  params.period = period;
  Object.assign(params, settingsOf(current(), period));
  fitControllers();
  hover = null;
  readout.hidden = true;
  saveMap();
  showActive();
  build('scene', ms, flight?.view);
}
// The month (or year) `step` after this one, round and round; from all of
// them, the first or last.
function stepPeriod(step) {
  const [, ...list] = periodsOf(current());
  const n = list.indexOf(params.period);
  const from = n < 0 && step < 0 ? 0 : n; // -1 is all of them
  setPeriod(list[(from + step + list.length) % list.length]);
}
function playStep(now) {
  if (changing || morph) return void (nextMonthAt = 0);
  if (wantedYear) {
    const year = wantedYear;
    wantedYear = null;
    if (current().yearly) setPeriod(year, 200);
    return;
  }
  if (!playing) return;
  if (current().yearly) {
    // The years play once, up to the one a tour stops at or to all of them.
    if (params.period === touring?.stop.until) setPlaying(false);
    else if (params.period === YEARS.at(-1)) {
      setPlaying(false);
      setPeriod('all', 1100);
    } else stepPeriod(1);
    return;
  }
  nextMonthAt ||= now + HOLD_MS;
  if (now >= nextMonthAt) stepPeriod(1);
}

let moved = false;
function setMoved(on) {
  moved = on;
  document.body.classList.toggle('moved', on);
  resetButton.hidden = !on;
  hint.hidden = on;
}

// --- tours -----------------------------------------------------------------

// A tour flies between a few places on the map, saying something about each
// (see tours.js), in a card at the bottom. The right and left arrow keys step
// through it; dragging the map doesn't end it.
let touring = null; // {stops, i, stop, map and period (where it started)}
const card = document.createElement('div');
card.className = 'tour';
card.hidden = true;
const cardText = document.createElement('p');
cardText.setAttribute('aria-live', 'polite');
const cardButton = (text, label, onclick) => {
  const b = document.createElement('button');
  b.textContent = text;
  b.setAttribute('aria-label', label);
  b.onclick = () => (onclick(), b.blur());
  return b;
};
const backButton = cardButton('←', 'Previous stop', () => tourStep(-1));
const nextButton = cardButton('Next →', 'Next stop', () => tourStep(1));
const cardCount = document.createElement('span');
const cardRow = document.createElement('div');
cardRow.append(
  cardButton('End tour', 'End the tour here', () => endTour()),
  cardCount,
  backButton,
  nextButton,
);
card.append(cardText, cardRow);
document.body.append(card);

function startTour() {
  places.close();
  const {map, period} = params;
  touring = {stops: TOURS[map], i: -1, stop: {}, map, period};
  document.body.classList.add('touring');
  tourStep(1);
}
function endTour() {
  if (!touring) return;
  touring = null;
  setPlaying(false);
  card.hidden = true;
  document.body.classList.remove('touring');
}
// The stop's words, in the units chosen.
function sayStop() {
  cardText.textContent = touring.stop.text.replace(
    /{(.*?)\|(.*?)}/g,
    (_, us, si) => units(us, si),
  );
}
function tourStep(step) {
  const {stops, map, period: startPeriod} = touring;
  const i = touring.i + step;
  if (i < 0) return;
  if (i >= stops.length) {
    // Back to the map it started on, from above.
    endTour();
    if (params.map !== map || params.period !== startPeriod)
      chooseMap(map, startPeriod);
    resetView(2);
    return;
  }
  const stop = stops[i];
  Object.assign(touring, {i, stop});
  sayStop();
  cardCount.textContent = `${i + 1} of ${stops.length}`;
  backButton.disabled = i === 0;
  nextButton.textContent = i === stops.length - 1 ? 'Done' : 'Next →';
  card.hidden = false;
  setPlaying(false);
  const key = stop.map ?? map;
  const period = stop.period ?? params.period;
  if (key !== params.map || period !== params.period) chooseMap(key, period);
  const view = stop.at ? stopView(stop) : home();
  const far = controls.target.distanceTo(view.target);
  setMoved(true);
  travel(view, Math.min(2.2 + far * 0.03, 4.5), () => {
    if (stop.play && touring?.stop === stop) setPlaying(true);
  });
}
// A place seen from a distance; a narrow screen stands farther back.
function stopView({at, distance, tilt, bearing}) {
  const [gx, gy] = toGrid(...at);
  return viewFrom({
    target: new THREE.Vector3(
      gx * CELL - WORLD / 2,
      params.height * 0.3, // partway up the columns, so their tops fit
      gy * CELL - (ny * CELL) / 2,
    ),
    distance: distance * Math.min(Math.max(1.2 / camera.aspect, 1), 2),
    tilt: THREE.MathUtils.degToRad(tilt),
    bearing: THREE.MathUtils.degToRad(bearing),
  });
}

function showActive() {
  for (const [key, b] of buttons)
    b.classList.toggle('active', key === params.map);
  for (const [period, b] of monthButtons)
    b.classList.toggle('active', period === params.period);
  const {monthly, yearly} = current();
  months.hidden = !monthly;
  years.hidden = !yearly;
  (yearly ? years : months).prepend(playButton);
  allYears.classList.toggle('active', !inYear());
  shownYear.year = inYear() ? +params.period : LAST_YEAR;
  yearSlider.updateDisplay();
  places.mark(params.map);
}

function switchMap(key) {
  if (key === params.map) return;
  endTour();
  setPlaying(false);
  chooseMap(key);
  build('scene', 1100, flight?.view);
}
// Makes a map (and month) the current one, for a build to show.
function chooseMap(key, period = params.period) {
  keepSettings();
  params.map = key;
  if (!periodsOf(current()).includes(period)) period = 'all';
  params.period = period;
  Object.assign(params, {fit: false}, settingsOf(current(), period));
  resetLight();
  fitMid = colorRange = null; // the last map's, until this one is built
  saveMap();
  hover = null; // the readout would quote the last map
  readout.hidden = true;
  showActive();
  fitControllers();
}

addEventListener('keydown', (e) => {
  if (e.target.closest?.('.lil-gui, input') || e.metaKey || e.ctrlKey) return;
  const keys = Object.keys(MAPS);
  if (e.key >= '1' && e.key <= String(keys.length)) switchMap(keys[e.key - 1]);
  if (e.key === 'Escape') {
    if (places.place) places.close();
    else resetView(1.2);
  }
  if (e.key === '/') {
    e.preventDefault(); // or it's typed into the box
    places.startSearch();
  }
  if (current().monthly || current().yearly) {
    if (e.key === ' ') {
      e.preventDefault();
      setPlaying(!playing);
    }
    if (e.key === ',' || e.key === '.') {
      setPlaying(false);
      stepPeriod(e.key === '.' ? 1 : -1);
    }
  }
  if (touring && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    e.preventDefault();
    tourStep(e.key === 'ArrowRight' ? 1 : -1);
    return;
  }
  if (e.key === '+' || e.key === '=') zoomCenter(Math.LN2);
  if (e.key === '-' || e.key === '_') zoomCenter(-Math.LN2);
  const key = e.key.toLowerCase();
  if (PAN_KEYS[key]) {
    e.preventDefault();
    stopFlight();
    held.add(key);
    turning = e.shiftKey;
    setMoved(true);
  }
});
addEventListener('keyup', (e) => {
  if (held.delete(e.key.toLowerCase()) && !held.size) refine();
});
addEventListener('blur', () => held.clear());

// --- controls --------------------------------------------------------------

const gui = new GUI({title: 'Settings'});
const rebuild = () => build();
const manual = () => ((params.fit = false), rebuild());
gui.add(params, 'labels');
gui
  .add({metric}, 'metric')
  .name('metric units')
  .onChange((on) => {
    metric = on;
    try {
      localStorage.worldColumnsMetric = on ? '1' : '';
    } catch {
      // storage is blocked
    }
    if (places.place) showPlace(places.place);
    if (touring) sayStop();
  });
gui.add(tracer, 'samples').listen().disable();
const shape = gui.addFolder('Columns').close();
shape.add(params, 'fit').name('fit to view').listen().onChange(rebuild);
const lowController = shape.add(params, 'low', 0, 1, 1).onFinishChange(manual);
const highController = shape
  .add(params, 'high', 0, 1, 1)
  .onFinishChange(manual);
shape.add(params, 'gamma', 0.2, 5, 0.1).listen().onFinishChange(rebuild);
shape.add(params, 'height', 0.25, 20, 0.25).listen().onFinishChange(rebuild);
// The floor and top sliders in the current map's units.
function fitControllers() {
  const {ranges, unit, monthly} = current();
  for (const [c, key, name] of [
    [lowController, 'low', 'floor'],
    [highController, 'high', 'top'],
  ]) {
    const [min, top, step] = ranges[key];
    const max =
      monthly && key === 'high' ? maxOf(current(), params.period) : top;
    c.min(min).max(max).step(step).name(`${name} (${unit})`).updateDisplay();
  }
  lightFolder.controllers.forEach((c) => c.updateDisplay());
}
const lightFolder = gui.addFolder('Light').close();
lightFolder
  .add(params, 'sunElevation', 3, 60, 1)
  .name('sun elevation')
  .onChange(setLighting);
lightFolder
  .add(params, 'sunAzimuth', 0, 360, 1)
  .name('sun azimuth')
  .onChange(setLighting);
lightFolder
  .add(params, 'sunRadius', 0.27, 8, 0.01)
  .name('sun size (°)')
  .onChange(setLighting);
lightFolder
  .add(params, 'sunIntensity', 0, 10, 0.1)
  .name('sun')
  .onChange(setLighting);
lightFolder
  .add(params, 'skyIntensity', 0, 3, 0.05)
  .name('sky')
  .onChange(setLighting);
lightFolder.add(params, 'bounces', 0, 6, 1).onChange(setLighting);
lightFolder.add(params, 'exposure', 0.2, 3, 0.05).onChange(setLighting);
// Only on an HDR screen; 1 looks as it does on any other.
const peakController = lightFolder
  .add(params, 'peak', 1, 16, 0.5)
  .name('HDR peak (× white)')
  .show(false);
const hdr = createHdr(renderer.getContext(), (on) => {
  peakController.show(on);
  tracer.redraw();
});
const quality = gui.addFolder('Quality').close();
quality.add(params, 'maxSamples', 16, 16384, 1).name('max samples');
quality
  .add(lod, 'pixels', 1, 16, 0.5)
  .name('column size (px)')
  .onFinishChange(() => build());
quality
  .add(params, 'denoise')
  .onChange((on) => ((tracer.denoise = on), tracer.reset()));
quality
  .add(params, 'pixelRatio', 0.25, 3, 0.25)
  .name('pixel ratio')
  .onChange(() => (renderer.setPixelRatio(params.pixelRatio), resize()));
gui.add({reset: () => resetView(1.2)}, 'reset').name('reset view');
gui.add({save}, 'save').name('save PNG');
gui.close();

// The map as it stands, at the render's own resolution, without the
// labels and text.
function save() {
  tracer.show(exposure());
  const a = document.createElement('a');
  a.href = renderer.domElement.toDataURL('image/png');
  const name =
    params.map === 'windows'
      ? `windows-open-${params.period}`
      : fileOf(params.map, params.period).name;
  a.download = `${name}.png`;
  a.click();
}

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  [overlay.width, overlay.height] = [size.x, size.y];
  tracer.resize(size.x, size.y);
  hdr.resize();
  tracer.redraw();
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', () => (resize(), moved ? refine() : resetView()));

await Promise.all(
  ['200', '300', '400'].map(
    (weight) => document.fonts.load(`${weight} 20px ${FONT}`, 'aōş'), // and accents' file
  ),
);
setPlaying(false);
showActive();
fitControllers();
resize();
resetView();
const linked = linkedView();
if (linked) {
  moveTo(linked);
  setMoved(true);
}
const linkedPlace = (query.get('place') ?? '').split(',').map(Number);
if (linkedPlace.length === 2)
  places
    .find(...linkedPlace)
    .then((place) => place && showPlace(place))
    .catch(console.error);
// The glide circles a point over Europe once every 4 seconds (the clip's
// length, so it loops), from a third of the home view's distance. Each frame
// is a few samples at the clip's own resolution, which the denoiser and its
// history keep clean.
let glide = null;
if (GLIDE) {
  document.body.classList.add('glide');
  tracer.previewScale = 0.8; // the clip is scaled to 80% anyway
  tracer.previewBounces = 1;
  resize();
  const [gx, gy] = toGrid(48, 12);
  const center = new THREE.Vector3(
    gx * CELL - WORLD / 2,
    0,
    gy * CELL - (ny * CELL) / 2,
  );
  const {target, position} = home();
  const offset = position.sub(target).multiplyScalar(0.3);
  glide = {center, offset, radius: 1.2, samples: 3};
  moveTo({target: center, position: center.clone().add(offset)});
}
function glideStep(now) {
  const a = (now / 4000) * 2 * Math.PI;
  const t = glide.center
    .clone()
    .add(
      new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(
        glide.radius,
      ),
    );
  controls.target.copy(t);
  camera.position.copy(t).add(glide.offset);
  controls.update();
  moving();
}

// The first visit opens low over the Nile at night as the columns rise, then
// pulls back to the whole world. Touching the map stops it there.
const OPENING = {at: [29.5, 31.5], distance: 15, tilt: 66, bearing: -25};
function firstVisit() {
  try {
    const seen = sessionStorage.worldColumnsOpened;
    sessionStorage.worldColumnsOpened = 1;
    return !seen;
  } catch {
    return true; // storage is blocked
  }
}
const opens =
  query.has('intro') ||
  (params.map === DEFAULT_MAP && !linked && !STILL && firstVisit());
setLighting();
await fetch(new URL('data/sea.webp', import.meta.url))
  .then((r) => r.blob())
  .then((b) => createImageBitmap(b, {colorSpaceConversion: 'none'}))
  .then((image) =>
    tracer.setSea(image, -WORLD / 2, (-ny * CELL) / 2, WORLD, ny * CELL),
  )
  .catch((e) => console.error('sea.webp:', e)); // a plain sea will do
if (opens) {
  document.body.classList.add('intro');
  setMoved(true);
  const start = stopView(OPENING);
  moveTo(start);
  const mine = trip;
  await build('scene', 2200, start);
  const closer = {...OPENING, distance: 13.5, bearing: -15};
  const arrive = () => {
    document.body.classList.remove('intro');
    setMoved(false);
  };
  if (mine === trip)
    moveTo(stopView(closer), 3, () => moveTo(home(), 4.5, arrive));
} else await build('scene', 1600); // the columns rise from the sea
renderer.setAnimationLoop(() => {
  // Idle while another window has focus, so a background tab or window
  // doesn't keep the GPU busy.
  if (!NO_PAUSE && !document.hasFocus()) return;
  const now = performance.now();
  const dt = Math.min((now - lastFrame) / 1000, 0.1);
  pan(dt);
  fadeLabels(now, dt);
  lastFrame = now;
  fly(now);
  zoomStep(dt);
  playStep(now);
  morphStep(now);
  if (glide) glideStep(now);
  controls.update();
  if (glide) for (let i = 0; i < glide.samples; i++) tracer.preview(camera);
  // Between years too: a full-size sample would hold up the next one.
  else if (morph || yearsPlay() || now - lastMove < 200) {
    keepUp(dt);
    tracer.preview(camera);
  } else if (tracer.samples < params.maxSamples) tracer.step(camera);
  if (tracer.show(exposure(), hdr.on ? params.peak : 1)) hdr.show();
  drawOverlay(ctx, overlay.width, overlay.height);
  drawCompass();
});
