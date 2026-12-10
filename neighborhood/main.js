import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import maplibregl from 'https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/+esm';
import {groups} from './groups.js';

const data = await fetch('places.json').then((r) => r.json());
const colorOf = Object.fromEntries(groups.map((g) => [g.id, g.color]));
const colorExpr = [
  'match',
  ['get', 'group'],
  ...groups.flatMap((g) => [g.id, g.color]),
  '#999',
];

const settings = {
  show: 'Everything',
  search: '',
  minConfidence: 0.5,
  view: 'Dots',
  buildings: true,
  areas: true,
  dotSize: 5,
  visible: Object.fromEntries(groups.map((g) => [g.id, true])),
};

const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/positron',
  center: [-90.3531, 38.7904], // Queen Anne Park
  zoom: 12.7,
});
map.addControl(new maplibregl.NavigationControl(), 'top-left');

const escape = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const matches = (p) => {
  if (!settings.visible[p.group] || p.conf < settings.minConfidence)
    return false;
  if (settings.show === 'Chains only' && !p.chain) return false;
  if (settings.show === 'Independent only' && p.chain) return false;
  const q = settings.search.trim().toLowerCase();
  return !q || p.name.toLowerCase().includes(q) || p.kind.includes(q);
};

const update = () => {
  if (!map.getSource('places')) return;
  const shown = data.places.filter(matches);
  map.getSource('places').setData({
    type: 'FeatureCollection',
    features: shown.map((p, i) => ({
      type: 'Feature',
      id: i,
      properties: p,
      geometry: {type: 'Point', coordinates: [p.lon, p.lat]},
    })),
  });
  const groupFilter = [
    'in',
    ['get', 'group'],
    ['literal', groups.filter((g) => settings.visible[g.id]).map((g) => g.id)],
  ];
  const dots = settings.view === 'Dots';
  map.setFilter('buildings', groupFilter);
  map.setFilter('areas', groupFilter);
  map.setLayoutProperty(
    'buildings',
    'visibility',
    settings.buildings && dots ? 'visible' : 'none',
  );
  map.setLayoutProperty(
    'areas',
    'visibility',
    settings.areas ? 'visible' : 'none',
  );
  map.setLayoutProperty('places', 'visibility', dots ? 'visible' : 'none');
  map.setLayoutProperty('heat', 'visibility', dots ? 'none' : 'visible');
  map.setPaintProperty('places', 'circle-radius', [
    'interpolate',
    ['linear'],
    ['zoom'],
    11,
    settings.dotSize * 0.5,
    16,
    settings.dotSize * 1.6,
  ]);
  const chains = shown.filter((p) => p.chain).length;
  document.getElementById('status').textContent =
    `${shown.length} places shown · ${chains} chains · ${shown.length - chains} independent`;
};

map.on('load', () => {
  map.addSource('cities', {type: 'geojson', data: data.cities});
  map.addSource('areas', {type: 'geojson', data: data.areas});
  map.addSource('buildings', {type: 'geojson', data: data.buildings});
  map.addSource('places', {
    type: 'geojson',
    data: {type: 'FeatureCollection', features: []},
  });

  map.addLayer({
    id: 'areas',
    type: 'fill',
    source: 'areas',
    paint: {'fill-color': colorExpr, 'fill-opacity': 0.18},
  });
  map.addLayer({
    id: 'cities',
    type: 'line',
    source: 'cities',
    paint: {
      'line-color': '#555',
      'line-width': 2,
      'line-dasharray': [3, 2],
      'line-opacity': 0.6,
    },
  });
  map.addLayer({
    id: 'buildings',
    type: 'fill',
    source: 'buildings',
    paint: {
      'fill-color': colorExpr,
      'fill-opacity': 0.45,
      'fill-outline-color': colorExpr,
    },
  });
  map.addLayer({
    id: 'heat',
    type: 'heatmap',
    source: 'places',
    paint: {
      'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 11, 12, 16, 40],
      'heatmap-intensity': [
        'interpolate',
        ['linear'],
        ['zoom'],
        11,
        0.6,
        16,
        1.5,
      ],
      'heatmap-opacity': 0.75,
    },
  });
  map.addLayer({
    id: 'places',
    type: 'circle',
    source: 'places',
    paint: {
      'circle-color': colorExpr,
      'circle-stroke-color': ['case', ['get', 'chain'], '#000', '#fff'],
      'circle-stroke-width': ['case', ['get', 'chain'], 1.5, 1],
      'circle-opacity': 0.9,
    },
  });

  map.on(
    'mouseenter',
    'places',
    () => (map.getCanvas().style.cursor = 'pointer'),
  );
  map.on('mouseleave', 'places', () => (map.getCanvas().style.cursor = ''));
  map.on('click', 'places', (e) => {
    const p = e.features[0].properties;
    const group = groups.find((g) => g.id === p.group);
    const web =
      p.web && p.web !== 'null'
        ? `<br><a href="${escape(p.web)}" target="_blank" rel="noopener">website</a>`
        : '';
    new maplibregl.Popup({offset: 8})
      .setLngLat(e.features[0].geometry.coordinates)
      .setHTML(
        `<b>${escape(p.name)}</b><br>` +
          `<span class="swatch" style="background:${group.color}"></span>${escape(group.label)} · ${escape(p.kind)}<br>` +
          `${p.address && p.address !== 'null' ? escape(p.address) + ', ' : ''}${escape(p.city)}<br>` +
          `<span class="tag">${p.chain === true || p.chain === 'true' ? 'Chain' : 'Independent'} · confidence ${p.conf}</span>${web}`,
      )
      .addTo(map);
  });
  update();
});

const gui = new GUI({title: 'Neighborhood'});
gui
  .add(settings, 'show', ['Everything', 'Chains only', 'Independent only'])
  .name('Show')
  .onChange(update);
const focus = {category: 'All'};
gui
  .add(focus, 'category', ['All', ...groups.map((g) => g.label)])
  .name('Category')
  .onChange((label) => {
    if (label === 'All') return setAll(true);
    for (const g of groups) settings.visible[g.id] = g.label === label;
    folder.controllersRecursive().forEach((c) => c.updateDisplay());
    update();
  });
gui.add(settings, 'search').name('Search').onChange(update);
gui.add(settings, 'view', ['Dots', 'Density']).name('View').onChange(update);
gui
  .add(settings, 'minConfidence', 0.3, 1, 0.05)
  .name('Min confidence')
  .onChange(update);
gui.add(settings, 'buildings').name('Color buildings').onChange(update);
gui.add(settings, 'areas').name('Shade grounds').onChange(update);
gui.add(settings, 'dotSize', 2, 12, 0.5).name('Dot size').onChange(update);

const counts = {};
for (const p of data.places) counts[p.group] = (counts[p.group] || 0) + 1;
const folder = gui.addFolder('Categories').close();
const setAll = (v) => {
  for (const g of groups) settings.visible[g.id] = v;
  folder.controllersRecursive().forEach((c) => c.updateDisplay());
  update();
};
folder.add({all: () => setAll(true)}, 'all').name('Show all');
folder.add({none: () => setAll(false)}, 'none').name('Hide all');
for (const g of groups) {
  const c = folder
    .add(settings.visible, g.id)
    .name(`${g.label} (${counts[g.id] || 0})`)
    .onChange(update);
  c.$name.insertAdjacentHTML(
    'afterbegin',
    `<span class="swatch" style="background:${colorOf[g.id]}"></span>`,
  );
}
if (innerWidth < 600) gui.close();
