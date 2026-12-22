// The tours: a few stops for each map, each a camera flight and a sentence or
// two. A stop looks at a place (`at`, latitude and longitude) from `distance`
// (scene units; the home view is about 160, and one is 345 km), `tilt`
// degrees from straight down, facing `bearing` degrees clockwise from north;
// one without a place is the home view. `pins` are places to label besides
// the usual cities, even behind columns. `exact` quotes their own cells
// rather than the highest nearby. A stop can also show another map (`map`), a
// month or year (`period`), or play on from it (`play`), the earthquakes' years
// as far as one (`until`). {a|b} in the text is a in US units, b in metric.
//
// Numbers come from the maps' own data unless a comment gives a source.
export const TOURS = {
  lights: [
    {
      // CIA World Factbook: about 95% within a strip along the Nile, about 5%
      // of the land.
      text: 'About 95% of Egyptians live along the Nile, on about 5% of the country. After dark, the river draws itself.',
      at: [28.2, 31.2],
      distance: 11,
      tilt: 58,
      bearing: 12,
      pins: {Aswan: [24.09, 32.9], Alexandria: [31.2, 29.92]},
    },
    {
      text: 'South Korea blazes. North Korea, just across the border, is nearly as dark as the sea, except for Pyongyang.',
      at: [37.9, 127.2],
      distance: 9,
      tilt: 55,
      bearing: 0,
      pins: {Seoul: [37.55, 126.98], Pyongyang: [39.02, 125.75]},
    },
    {
      // World Bank flaring data: Iraq is among the biggest flaring countries,
      // most of it in the oil fields around Basra.
      text: 'The tallest spikes in southern Iraq aren’t cities. They’re oil fields, burning off the gas that comes up with the oil.',
      at: [31.0, 47.4],
      distance: 12,
      tilt: 60,
      bearing: 330,
      pins: {'Gas flares': [31.05, 47.3], Basra: [30.51, 47.78]},
      exact: true,
    },
    {
      // DarkSky, on Yelets's greenhouse: by the end of 2020 it outshone the
      // city nearly 100 times.
      text: 'This Russian spike is a greenhouse complex. By 2020 it outshone the whole city of Yelets, next door, nearly 100 times over.',
      at: [52.9, 38.4],
      distance: 11,
      tilt: 60,
      bearing: 0,
      pins: {'Yelets greenhouses': [52.54, 38.6]},
    },
    {
      // Flaring in northern Monagas: World Bank; Punta de Mata: National
      // Geographic, 2016.
      text: 'The brightest spot on the whole map is in eastern Venezuela: gas flares near Punta de Mata, about 30 times as bright as the middle of Cairo.',
      at: [9.5, -64],
      distance: 11,
      tilt: 60,
      bearing: 0,
      pins: {'Punta de Mata flares': [9.66, -63.56]},
    },
    {
      map: 'population',
      text: 'The same place, counting people instead. Only about {220 per square mile|85 per square kilometer} live under the brightest light on Earth.',
      at: [9.5, -64],
      distance: 11,
      tilt: 60,
      bearing: 0,
      pins: {'Under the flares': [9.66, -63.56]},
      exact: true,
    },
  ],
  windows: [
    {
      text: 'Nairobi could have its windows open 92% of the year, day and night. It’s near the equator, but {a mile|1,700 meters} up.',
      at: [-1, 37],
      distance: 18,
      tilt: 58,
      bearing: 340,
      period: 'all',
      pins: {'Addis Ababa': [9.03, 38.74]},
    },
    {
      text: 'Delhi manages 1%. Smoke and pollution shut the windows on many of the hours the heat leaves open.',
      at: [28, 78],
      distance: 13,
      tilt: 55,
      bearing: 0,
      period: 'all',
    },
    {
      text: 'St. Louis gets two short seasons: 55% of April’s hours and 59% of October’s, but only 9% of July’s.',
      at: [38.5, -91],
      distance: 14,
      tilt: 52,
      bearing: 0,
      period: '10',
      pins: {'St. Louis': [38.63, -90.2]},
    },
    {
      text: 'Watch Europe’s season come and go. In January Berlin has no open hours at all; by July it has 85%.',
      at: [49, 12],
      distance: 15,
      tilt: 55,
      bearing: 0,
      period: '01',
      play: true,
      pins: {Berlin: [52.52, 13.4]},
    },
  ],
  elevation: [
    {
      text: 'The Himalaya climb from the plains of the Ganges to the top of the world in about {100 miles|160 km}. Everest is the tallest column on the map.',
      at: [27.6, 86.5],
      distance: 15,
      tilt: 68,
      bearing: 10,
      pins: {Everest: [28.0, 86.93]},
    },
    {
      text: 'Behind them, the land doesn’t come back down. Lhasa, on the floor of its valley, is about {12,000 feet|3,650 meters} up.',
      at: [31.5, 88],
      distance: 14,
      tilt: 62,
      bearing: 200,
      pins: {Lhasa: [29.65, 91.1]},
    },
    {
      text: 'The Andes are the longest mountain range on land, about {4,300 miles|7,000 km}, and hardly ever wider than a few hundred.',
      at: [-19, -68],
      distance: 20,
      tilt: 62,
      bearing: 20,
      pins: {'La Paz': [-16.5, -68.15]},
    },
    {
      // NSF: over 3 km thick near Summit.
      text: 'Greenland’s smooth dome isn’t rock. It’s ice, {nearly two miles|over three kilometers} thick at its middle.',
      at: [70, -41],
      distance: 15,
      tilt: 58,
      bearing: 0,
    },
  ],
  population: [
    {
      text: 'Half of everyone alive lives on less than 1% of the land you see here.',
    },
    {
      text: 'The Ganges plain and its delta are the biggest crowd on Earth. Dhaka’s densest {square miles hold over a quarter of a million|square kilometers hold over 95,000} people each.',
      at: [24, 86],
      distance: 14,
      tilt: 60,
      bearing: 0,
      pins: {Dhaka: [23.72, 90.41]},
    },
    {
      // Statistics Indonesia: over 150 million.
      text: 'Java is about the size of New York State, and more than 150 million people live on it.',
      at: [-7.3, 110.3],
      distance: 7,
      tilt: 58,
      bearing: 0,
    },
    {
      text: 'By this estimate, the single most crowded spot is in Kinshasa, with open country not far beyond it.',
      at: [-4.2, 15.6],
      distance: 12,
      tilt: 60,
      bearing: 0,
      pins: {Kinshasa: [-4.4, 15.3]},
    },
    {
      text: 'Most land looks like this. On two-thirds of it, {fewer than three people live on each square mile|only about one person, or no one, lives on each square kilometer}.',
      at: [-26, 134],
      distance: 17,
      tilt: 55,
      bearing: 0,
    },
  ],
  travel: [
    {
      text: 'Low means close. About 86% of people live within an hour of a city, like nearly everyone here in Europe.',
      at: [49, 9],
      distance: 13,
      tilt: 55,
      bearing: 0,
    },
    {
      text: 'The Amazon’s rivers are its roads, the low channels between the towers. The far corners are over five days from a city.',
      at: [-2.5, -64],
      distance: 14,
      tilt: 50,
      bearing: 0,
    },
    {
      text: 'The middle of the Tibetan Plateau is also more than five days from any city, most of it on foot.',
      at: [34, 86],
      distance: 14,
      tilt: 58,
      bearing: 0,
    },
    {
      text: 'And the farthest place on the map: the ice of northern Greenland, 18 days from the nearest city.',
      at: [75, -45],
      distance: 17,
      tilt: 60,
      bearing: 0,
    },
  ],
  rain: [
    {
      text: 'Watch the monsoon come and go. Mumbai gets almost no rain from December through April, then more than {three feet|90 cm} in July alone.',
      at: [20, 84],
      distance: 19,
      tilt: 52,
      bearing: 0,
      period: '04',
      play: true,
      pins: {Mumbai: [19.08, 72.88]},
    },
    {
      text: 'Africa’s rain follows the sun north and south. Kano, Nigeria, gets almost none from November through March, then a whole year’s worth by October.',
      at: [2, 18],
      distance: 30,
      tilt: 48,
      bearing: 0,
      period: '01',
      play: true,
      pins: {Kano: [12, 8.52]},
    },
    {
      // Its airport's gauge, 1981-2010: 7,762 mm (GHCN-Monthly, El Caraño).
      text: 'Quibdó, Colombia, is one of the rainiest cities anywhere: about {25 feet|7.6 meters} in an average year.',
      at: [5.5, -75.5],
      distance: 15,
      tilt: 60,
      bearing: 0,
      period: 'all',
      pins: {Quibdó: [5.69, -76.66]},
    },
    {
      text: 'Aswan gets less than {a tenth of an inch|3 mm} in an average year. Its river is rain that fell far to the south, much of it on Ethiopia’s highlands.',
      at: [17, 35],
      distance: 16,
      tilt: 58,
      bearing: 180,
      period: 'all',
      pins: {Aswan: [24.09, 32.9], 'Addis Ababa': [9.03, 38.74]},
    },
    {
      text: 'New Zealand’s mountains wring out the west wind. Milford Sound gets more than ten times the rain of Alexandra, {80 miles|130 km} away.',
      at: [-44.6, 169.3],
      distance: 9,
      tilt: 60,
      bearing: 20,
      period: 'all',
      pins: {
        'Milford Sound': [-44.67, 167.93],
        Alexandra: [-45.25, 169.38],
      },
    },
    {
      // Mawsynram's official average: 11.9 m.
      text: 'Mawsynram, India, holds the record: about {39 feet|12 meters} of rain a year. Its cliffs are the first high ground the wet wind meets off the Bay of Bengal, and nearly all of it falls from April through October.',
      at: [26, 91.5],
      distance: 12,
      tilt: 58,
      bearing: 0,
      period: 'all',
      pins: {Mawsynram: [25.3, 91.58]},
    },
  ],
  household: [
    {
      text: 'The biggest households are here in West Africa: almost 13 people in the average home at the eastern end of the Gambia.',
      at: [13.8, -12],
      distance: 9,
      tilt: 58,
      bearing: 0,
      pins: {'Eastern Gambia': [13.31, -14.21]},
    },
    {
      text: 'The smallest are in northern Europe. The average home in Berlin holds 1.8 people.',
      at: [54, 13],
      distance: 11,
      tilt: 52,
      bearing: 0,
      pins: {Berlin: [52.52, 13.4], Oslo: [59.91, 10.75]},
    },
    {
      text: 'Utah stands out in the United States: 3.1 people to a home in Provo, against 2.1 in St. Louis.',
      at: [39.5, -104],
      distance: 13,
      tilt: 50,
      bearing: 0,
      pins: {Provo: [40.23, -111.66]},
    },
    {
      text: 'Two giants side by side: 5.3 people to a home in Patna, India, and 2.3 in Beijing.',
      at: [32, 98],
      distance: 21,
      tilt: 52,
      bearing: 0,
      pins: {Patna: [25.6, 85.14], Beijing: [39.9, 116.4]},
    },
  ],
  // Counts are from the catalog in build/quakes.py, magnitude 4.5 and up.
  quakes: [
    {
      text: 'Fifty years of earthquakes draw the edges of the plates. Three in four struck under the sea, and most of the world had none.',
      period: 'all',
    },
    {
      text: 'Down the middle of the Atlantic, the sea floor is pulling apart. The crust is thin and hot there, so its quakes are shallow, and few: about 3% of the total.',
      at: [2, -28],
      distance: 24,
      tilt: 56,
      bearing: 0,
      period: 'all',
      pins: {'Mid-Atlantic Ridge': [0.9, -28]},
    },
    {
      // Median depths between 16 and 26°S: 75-71°W, and 67-65°W.
      text: 'The Pacific floor slides down under South America, and the colors follow it: typically {20 miles|30 km} deep off Chile’s coast, over {120|190} beneath the eastern Andes.',
      at: [-21, -68],
      distance: 14,
      tilt: 58,
      bearing: 10,
      period: 'all',
      pins: {Chile: [-21, -70.2]},
    },
    {
      // The Bucaramanga nest.
      text: 'The busiest square on the map is under Bucaramanga, Colombia. About {100 miles|160 km} down, one small pocket of rock had 155 of these earthquakes.',
      at: [8, -73],
      distance: 13,
      tilt: 58,
      bearing: 0,
      period: 'all',
      pins: {Bucaramanga: [6.81, -73]},
    },
    {
      // USGS: the rupture was about 1,300 km long.
      // 0-15°N, 90-99°E: 72 in 2003, 607 in 2004 (520 from December 26),
      // 2,327 in 2005.
      text: 'On December 26, 2004, a fault about {800 miles|1,300 km} long broke off Sumatra, raising the deadliest tsunami on record. Watch the aftershocks fill it in: 72 quakes in 2003, more than 2,300 in 2005.',
      at: [7, 95],
      distance: 17,
      tilt: 50,
      bearing: 0,
      period: '2002',
      play: true,
      until: '2005',
    },
    {
      // 35-41°N, 140-146°E: 38 in 2010, 3,164 in 2011.
      text: 'Off northeast Japan, 38 struck in 2010. In 2011 there were more than 3,000, nearly all after the great earthquake of March 11.',
      at: [38, 141.5],
      distance: 11,
      tilt: 58,
      bearing: 330,
      period: '2008',
      play: true,
      until: '2011',
    },
    {
      text: 'This lone spike is Mount St. Helens. Nearly all of its quakes came in the two months before it erupted on May 18, 1980.',
      at: [46.4, -121.5],
      distance: 9,
      tilt: 60,
      bearing: 0,
      period: 'all',
      pins: {'Mount St. Helens': [46.2, -122.18]},
    },
  ],
};
