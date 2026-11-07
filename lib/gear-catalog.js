'use strict';
// Balls and clubs a golfer can pick for their profile (lib/golfers.js), and the
// physical numbers the game uses for each ball kind (lib/balls.js).
//
// Balls: make, model, pieces, cover (U urethane, I ionomer) and compression. The
// compression is the BallCaddie 2026 compression chart, mostly MyGolfSpy's 2026 gauge
// readings (https://www.ballcaddie.com/blog/golf-ball-compression-chart); makers use
// their own scales, so it compares balls only roughly. Every conforming ball is at
// most 45.93 g and at least 42.67 mm (USGA/R&A Equipment Rules), so all of them fly on
// the same Pro V1-fitted air model (lib/physics.js): what differs between them is the
// speed, launch and spin they come off the club with, which the launch monitor
// measures. That is what the gear comparison (lib/shot-log.js) shows.
//
// Clubs: make, model and kind, current and recent lines; a club not listed is typed in.

const BALLS = [
  // [make, model, pieces, cover, compression]
  ['Titleist', 'Pro V1', 3, 'U', 92], ['Titleist', 'Pro V1x', 4, 'U', 102], ['Titleist', 'Pro V1x Left Dash', 4, 'U', 105],
  ['Titleist', 'Pro V1 Left Dot', 3, 'U', 85], ['Titleist', 'AVX', 3, 'U', 81], ['Titleist', 'Tour Soft', 2, 'I', 88],
  ['Titleist', 'TruFeel', 2, 'I', 70], ['Titleist', 'Velocity', 2, 'I', 90],
  ['Callaway', 'Chrome Tour', 4, 'U', 94], ['Callaway', 'Chrome Tour X', 4, 'U', 99], ['Callaway', 'Chrome Tour Triple Diamond', 4, 'U', 101],
  ['Callaway', 'Chrome Soft', 3, 'U', 77], ['Callaway', 'ERC Soft', 3, 'I', 60], ['Callaway', 'Warbird', 2, 'I', 90],
  ['Callaway', 'Supersoft', 2, 'I', 49],
  ['TaylorMade', 'TP5', 5, 'U', 93], ['TaylorMade', 'TP5x', 5, 'U', 98], ['TaylorMade', 'Tour Response', 3, 'U', 74],
  ['TaylorMade', 'Distance+', 2, 'I', 77], ['TaylorMade', 'SpeedSoft', 2, 'I', 50], ['TaylorMade', 'Noodle', 2, 'I', 69],
  ['Bridgestone', 'Tour B X', 3, 'U', 100], ['Bridgestone', 'Tour B XS', 3, 'U', 89], ['Bridgestone', 'Tour B RX', 3, 'U', 89],
  ['Bridgestone', 'Tour B RXS', 3, 'U', 72], ['Bridgestone', 'e12 Speed', 2, 'I', 80], ['Bridgestone', 'e12 Straight', 3, 'I', 66],
  ['Bridgestone', 'e6 Soft', 2, 'I', 45],
  ['Srixon', 'Z-Star', 3, 'U', 81], ['Srixon', 'Z-Star Diamond', 3, 'U', 93], ['Srixon', 'Z-Star XV', 3, 'U', 96],
  ['Srixon', 'Q-Star Tour', 3, 'U', 70], ['Srixon', 'Ultispeed', 3, 'I', 85], ['Srixon', 'Soft Feel', 2, 'I', 58],
  ['Srixon', 'Distance', 2, 'I', 89], ['Srixon', 'Marathon', 2, 'I', 98],
  ['Vice', 'Pro Plus', 4, 'U', 97], ['Vice', 'Pro', 3, 'U', 89], ['Vice', 'Pro Air', 3, 'U', 72], ['Vice', 'Tour', 3, 'I', 98],
  ['Vice', 'Drive', 2, 'I', 95],
  ['Kirkland', 'Performance+ V3.0', 3, 'U', 95],
  ['Wilson', 'Staff Model', 4, 'U', 94], ['Wilson', 'Staff Model X', 4, 'U', 102], ['Wilson', 'Triad', 3, 'U', 80],
  ['Wilson', 'Duo Soft', 2, 'I', 37],
  ['Snell', 'PR4', 4, 'U', 91], ['Snell', 'PR3', 3, 'U', 93],
  ['Snell', 'Prime 2.0', 2, 'U', 82], ['Snell', 'Get Sum', 2, 'I', 67],
  ['Maxfli', 'Tour X', 4, 'U', 102], ['Maxfli', 'Tour', 3, 'U', 94], ['Maxfli', 'Tour S', 3, 'U', 80], ['Maxfli', 'Tour X LS', 4, 'U', 97],
  ['Maxfli', 'SoftFli', 2, 'I', 35],
  ['OnCore', 'Elixr', 3, 'U', 84],
  ['Mizuno', 'Pro X', 3, 'U', 102], ['Mizuno', 'Pro S', 3, 'U', 96], ['Mizuno', 'RB Max', 3, 'I', 80], ['Mizuno', 'RB 566', 2, 'I', 60],
];
const slug = (s) => s.toLowerCase().replace(/\+/g, 'plus').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const BALL_CATALOG = Object.freeze([
  ...BALLS.map(([make, model, pieces, cover, compression]) => Object.freeze({
    id: slug(`${make} ${model}`), make, model, kind: 'golf', pieces, cover: cover === 'U' ? 'urethane' : 'ionomer', compression,
  })),
  // practice balls: their own air (lib/balls.js); a measured weight/size beats these
  Object.freeze({ id: 'range-ball', make: 'Range', model: 'Range ball', kind: 'range', note: 'Robot tests: driver about 12 yd shorter than a premium ball, wedges a little longer with less spin (golf.com)' }),
  Object.freeze({ id: 'foam-practice', make: 'Practice', model: 'Foam ball', kind: 'foam', massG: 7, diamMm: 42, note: 'Foam practice balls are 4.5 to 10 g; weigh yours for the best numbers' }),
  Object.freeze({ id: 'wiffle-practice', make: 'Practice', model: 'Plastic ball with holes', kind: 'wiffle', massG: 7.3, diamMm: 43, note: 'Decathlon practice ball: 43 mm, 7.3 g' }),
  Object.freeze({ id: 'toy-plastic', make: 'Toy', model: 'Toy plastic ball', kind: 'plastic', massG: null, diamMm: null, note: 'A toy set\'s hard plastic ball: weigh and measure it for the best numbers' }),
]);

// Clubs: [make, model, kind, year]. kind: driver, wood, hybrid, irons, wedge, putter,
// junior (a junior set), toy (a plastic set).
const CLUBS = [
  ['TaylorMade', 'Qi35', 'driver', 2025], ['TaylorMade', 'Qi35 Max', 'driver', 2025], ['TaylorMade', 'Qi35 LS', 'driver', 2025],
  ['TaylorMade', 'Qi10', 'driver', 2024], ['TaylorMade', 'Qi10 Max', 'driver', 2024], ['TaylorMade', 'Qi10 LS', 'driver', 2024],
  ['TaylorMade', 'Stealth 2', 'driver', 2023],
  ['Callaway', 'Elyte', 'driver', 2025], ['Callaway', 'Elyte X', 'driver', 2025], ['Callaway', 'Elyte Triple Diamond', 'driver', 2025],
  ['Callaway', 'Paradym Ai Smoke Max', 'driver', 2024], ['Callaway', 'Paradym Ai Smoke Triple Diamond', 'driver', 2024],
  ['Callaway', 'Paradym', 'driver', 2023],
  ['Titleist', 'GT2', 'driver', 2024], ['Titleist', 'GT3', 'driver', 2024], ['Titleist', 'GT4', 'driver', 2024],
  ['Titleist', 'TSR2', 'driver', 2022], ['Titleist', 'TSR3', 'driver', 2022],
  ['Ping', 'G440 Max', 'driver', 2025], ['Ping', 'G440 LST', 'driver', 2025], ['Ping', 'G440 SFT', 'driver', 2025],
  ['Ping', 'G430 Max', 'driver', 2023], ['Ping', 'G430 LST', 'driver', 2023],
  ['Cobra', 'DS-Adapt X', 'driver', 2025], ['Cobra', 'DS-Adapt LS', 'driver', 2025], ['Cobra', 'Darkspeed X', 'driver', 2024],
  ['Srixon', 'ZXi', 'driver', 2025], ['Srixon', 'ZXi LS', 'driver', 2025], ['Mizuno', 'ST-Max 230', 'driver', 2023],
  ['TaylorMade', 'Qi35', 'wood', 2025], ['TaylorMade', 'Qi10', 'wood', 2024], ['Callaway', 'Elyte', 'wood', 2025],
  ['Callaway', 'Paradym Ai Smoke', 'wood', 2024], ['Titleist', 'GT2', 'wood', 2024], ['Titleist', 'GT3', 'wood', 2024],
  ['Ping', 'G440', 'wood', 2025], ['Ping', 'G430', 'wood', 2023], ['Cobra', 'DS-Adapt', 'wood', 2025],
  ['TaylorMade', 'Qi35', 'hybrid', 2025], ['TaylorMade', 'Qi10', 'hybrid', 2024], ['Callaway', 'Elyte', 'hybrid', 2025],
  ['Callaway', 'Apex UW', 'hybrid', 2024], ['Titleist', 'GT2', 'hybrid', 2024], ['Titleist', 'GT3', 'hybrid', 2024],
  ['Ping', 'G440', 'hybrid', 2025], ['Ping', 'G430', 'hybrid', 2023], ['Cobra', 'DS-Adapt', 'hybrid', 2025],
  ['TaylorMade', 'P790', 'irons', 2023], ['TaylorMade', 'P770', 'irons', 2024], ['TaylorMade', 'P7MC', 'irons', 2023],
  ['TaylorMade', 'Qi', 'irons', 2024],
  ['Callaway', 'Apex Pro', 'irons', 2024], ['Callaway', 'Apex CB', 'irons', 2024], ['Callaway', 'Apex Ai200', 'irons', 2024],
  ['Callaway', 'Apex Ai300', 'irons', 2024], ['Callaway', 'Paradym Ai Smoke', 'irons', 2024], ['Callaway', 'Elyte', 'irons', 2025],
  ['Titleist', 'T100', 'irons', 2025], ['Titleist', 'T150', 'irons', 2025], ['Titleist', 'T250', 'irons', 2025],
  ['Titleist', 'T350', 'irons', 2025], ['Titleist', 'T200', 'irons', 2023],
  ['Ping', 'i230', 'irons', 2023], ['Ping', 'i530', 'irons', 2024], ['Ping', 'G730', 'irons', 2024], ['Ping', 'G430', 'irons', 2023],
  ['Ping', 'Blueprint S', 'irons', 2024], ['Ping', 'Blueprint T', 'irons', 2024],
  ['Mizuno', 'JPX 925 Hot Metal', 'irons', 2024], ['Mizuno', 'JPX 925 Forged', 'irons', 2024], ['Mizuno', 'Pro 243', 'irons', 2024],
  ['Mizuno', 'Pro 245', 'irons', 2024], ['Mizuno', 'Pro 241', 'irons', 2024],
  ['Srixon', 'ZXi5', 'irons', 2025], ['Srixon', 'ZXi7', 'irons', 2025], ['Srixon', 'ZX5 Mk II', 'irons', 2023],
  ['Cobra', 'King Tec', 'irons', 2024], ['Cobra', 'Darkspeed', 'irons', 2024],
  ['Titleist', 'Vokey SM10', 'wedge', 2024], ['Titleist', 'Vokey SM9', 'wedge', 2022], ['Callaway', 'Opus', 'wedge', 2024],
  ['Callaway', 'Jaws Raw', 'wedge', 2022], ['Cleveland', 'RTX 6 ZipCore', 'wedge', 2023], ['Cleveland', 'CBX4 ZipCore', 'wedge', 2023],
  ['TaylorMade', 'MG4', 'wedge', 2023], ['Ping', 's159', 'wedge', 2024], ['Mizuno', 'T24', 'wedge', 2024],
  ['Scotty Cameron', 'Phantom', 'putter', 2024], ['Scotty Cameron', 'Super Select', 'putter', 2023],
  ['Odyssey', 'Ai-One', 'putter', 2024], ['Odyssey', 'White Hot OG', 'putter', 2023], ['Odyssey', 'Tri-Hot 5K', 'putter', 2022],
  ['TaylorMade', 'Spider Tour', 'putter', 2024], ['Ping', 'PLD', 'putter', 2024], ['L.A.B. Golf', 'Mezz.1 Max', 'putter', 2023],
  ['L.A.B. Golf', 'DF3', 'putter', 2023], ['Bettinardi', 'Queen B', 'putter', 2024],
  ['U.S. Kids Golf', 'Ultralight', 'junior', null], ['U.S. Kids Golf', 'Tour Series', 'junior', null],
  ['Callaway', 'XJ', 'junior', null], ['TaylorMade', 'Team TaylorMade', 'junior', null], ['Ping', 'Prodi G', 'junior', null],
  ['Cobra', 'King Jr.', 'junior', null],
  ['Toy', 'Plastic club set', 'toy', null],
];

const CLUB_CATALOG = Object.freeze(CLUBS.map(([make, model, kind, year]) => Object.freeze({
  id: slug(`${make} ${model} ${kind}`), make, model, kind, year,
})));

// Which catalog kinds fit which bag slot (junior and toy sets fit every slot).
const SLOT_KINDS = Object.freeze({
  DR: ['driver'], W3: ['wood'], H3: ['hybrid', 'wood'], I4: ['irons', 'hybrid'], I5: ['irons', 'hybrid'],
  I6: ['irons'], I7: ['irons'], I8: ['irons'], I9: ['irons'], PW: ['irons', 'wedge'], SW: ['wedge'], LW: ['wedge'], PT: ['putter'],
});
// A slot's usual loft (degrees), until the golfer sets their own.
const SLOT_LOFT = Object.freeze({ DR: 10.5, W3: 15, H3: 19, I4: 21, I5: 24, I6: 27, I7: 31, I8: 35, I9: 40, PW: 45, SW: 56, LW: 60, PT: 3 });

const ballById = new Map(BALL_CATALOG.map((b) => [b.id, b]));
const clubById = new Map(CLUB_CATALOG.map((c) => [c.id, c]));

module.exports = {
  BALL_CATALOG, CLUB_CATALOG, SLOT_KINDS, SLOT_LOFT,
  ballById: (id) => ballById.get(id) || null,
  clubById: (id) => clubById.get(id) || null,
};
