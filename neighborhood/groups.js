// The groups places are sorted into, in the order they're checked, so put the specific ones first.
// test gets [top, second, basic category] from Overture's taxonomy.
export const groups = [
  {
    id: 'worship',
    label: 'Places of worship',
    color: '#8e44ad',
    test: ([, s]) => s === 'place_of_worship' || s === 'religious_organization',
  },
  {
    id: 'auto',
    label: 'Automotive',
    color: '#e67e22',
    test: ([, s, c]) =>
      [
        'vehicle_service',
        'fueling_station',
        'vehicle_dealer',
        'parking',
      ].includes(s) || /vehicle|auto|car_wash|tire|ev_charging/.test(c),
  },
  {
    id: 'bar',
    label: 'Bars & nightlife',
    color: '#c0392b',
    test: ([, s]) =>
      s === 'alcoholic_beverage_venue' || s === 'nightlife_venue',
  },
  {
    id: 'food',
    label: 'Restaurants & cafes',
    color: '#e74c3c',
    test: ([t]) => t === 'food_and_drink',
  },
  {
    id: 'grocery',
    label: 'Groceries & convenience',
    color: '#d4a017',
    test: ([, s]) =>
      [
        'food_and_beverage_store',
        'convenience_store',
        'superstore',
        'warehouse_club_store',
        'market',
      ].includes(s),
  },
  {
    id: 'shop',
    label: 'Other shopping',
    color: '#f39c12',
    test: ([t]) => t === 'shopping',
  },
  {
    id: 'park',
    label: 'Parks & recreation',
    color: '#27ae60',
    test: ([t, s]) =>
      t === 'sports_and_recreation' ||
      s === 'animal_attraction' ||
      s === 'amusement_attraction',
  },
  {
    id: 'civic',
    label: 'Government, safety & libraries',
    color: '#2c3e8f',
    test: ([, s]) =>
      s === 'library' ||
      s === 'public_safety_service' ||
      s === 'government_office' ||
      s === 'military_site' ||
      s === 'public_utility',
  },
  {
    id: 'community',
    label: 'Community & nonprofits',
    color: '#5d6dbe',
    test: ([t]) => t === 'community_and_government',
  },
  {
    id: 'school',
    label: 'Schools & education',
    color: '#2980b9',
    test: ([t]) => t === 'education',
  },
  {
    id: 'health',
    label: 'Health care',
    color: '#16a085',
    test: ([t]) => t === 'health_care',
  },
  {
    id: 'beauty',
    label: 'Beauty, wellness & pets',
    color: '#e84393',
    test: ([t]) => t === 'lifestyle_services',
  },
  {
    id: 'money',
    label: 'Banks, insurance & real estate',
    color: '#6d4c41',
    test: ([, s]) =>
      [
        'financial_service',
        'real_estate_service',
        'housing_or_property_service',
      ].includes(s),
  },
  {
    id: 'trades',
    label: 'Trades & home services',
    color: '#a1887f',
    test: ([, s]) =>
      s === 'home_service' || s === 'building_or_construction_service',
  },
  {
    id: 'business',
    label: 'Other business services',
    color: '#7f8c8d',
    test: ([t]) => t === 'services_and_business',
  },
  {
    id: 'fun',
    label: 'Arts, history & entertainment',
    color: '#fd79a8',
    test: ([t]) =>
      t === 'arts_and_entertainment' || t === 'cultural_and_historic',
  },
  {
    id: 'travel',
    label: 'Hotels & travel',
    color: '#00a8cc',
    test: ([t]) => t === 'lodging' || t === 'travel_and_transportation',
  },
  {id: 'other', label: 'Other / unknown', color: '#b2bec3', test: () => true},
];
