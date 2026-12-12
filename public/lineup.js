// Lining up a shot: the club in hand, where it is predicted to go (lib/predict.js:
// the player's own numbers for that club, today's conditions, the real terrain), and
// every view of it: the club dock (each club's carry today + the one that fits), the
// shot card (to the pin, the green's front and back, plays like, why), the planner (side
// view + overhead aim map + carry / total / where it ends), and the 3D view (predicted
// arc, landing zone, and the front and back of the hazards the club can reach).
import { aimWords, hazardsInPlay, yardageMarks } from './yardages.mjs';
import { isNearGreen } from './map-frame.mjs';
import { shotPlan } from './shot-plan.mjs';
import { AIM_LIMIT_DEG, aimForTarget, headingDeg, pushDeg, wrapDeg } from './aim-target.mjs';

const $ = (id) => document.getElementById(id);
const YD = 0.9144, FT = 0.3048;

export const CLUBS = [
  { label: 'DR', key: 'DR', name: 'Driver' },
  { label: '3W', key: 'W3', name: '3 wood' },
  { label: '3H', key: 'H3', name: '3 hybrid' },
  { label: '4i', key: 'I4', name: '4 iron' },
  { label: '5i', key: 'I5', name: '5 iron' },
  { label: '6i', key: 'I6', name: '6 iron' },
  { label: '7i', key: 'I7', name: '7 iron' },
  { label: '8i', key: 'I8', name: '8 iron' },
  { label: '9i', key: 'I9', name: '9 iron' },
  { label: 'PW', key: 'PW', name: 'Pitching wedge' },
  { label: 'GW', key: 'GW', name: 'Gap wedge 52°' },
  { label: 'SW', key: 'SW', name: 'Sand wedge 56°' },
  { label: 'LW', key: 'LW', name: 'Lob wedge 60°' },
  { label: 'PT', key: 'PT', name: 'Putter' },
];
const byKey = Object.fromEntries(CLUBS.map((c) => [c.key, c]));
export const clubByLabel = (label) => CLUBS.find((c) => c.label.toUpperCase() === String(label).toUpperCase()) || null;

const SURFACE_WORDS = { fairway: 'Fairway', green: 'Green', rough: 'Rough', bunker: 'Bunker', water: 'Water', ob: 'Out of bounds', tee: 'Tee', range: 'Range' };
const HAZARD = new Set(['water', 'ob', 'bunker']);
const num = (v, unit) => (Number.isFinite(v) ? `${Math.round(v)}<small>${unit}</small>` : '–');

// How wide the landing band is drawn: the prediction's areas are ~2 sigma (about 19 in
// 20 swings, "generous"); "tight" halves them (about 2 in 3).
const SPREAD_KEY = 'open-birdie.spread';
// Pick the club that fits at every new lie (like a sim's auto club); off: the club
// stays what the player or the launch monitor last chose.
const AUTO_CLUB_KEY = 'open-birdie.autoClub';
export const readAutoClub = () => { try { return localStorage.getItem(AUTO_CLUB_KEY) !== '0'; } catch { return true; } };
export const writeAutoClub = (on) => { try { localStorage.setItem(AUTO_CLUB_KEY, on ? '1' : '0'); } catch { /* private mode */ } };
// Yardage details: the distance rings and the hazards' and the green's numbers, on the
// course and the map. Off by default: a full shot shows its target and the pin.
const DETAILS_KEY = 'open-birdie.yardageDetails';
export const readDetails = () => { try { return localStorage.getItem(DETAILS_KEY) === '1'; } catch { return false; } };
export const writeDetails = (on) => { try { localStorage.setItem(DETAILS_KEY, on ? '1' : '0'); } catch { /* private mode */ } };
const SPREAD = { tight: 0.5, generous: 1 };
const readSpread = () => { try { return SPREAD[localStorage.getItem(SPREAD_KEY)] ? localStorage.getItem(SPREAD_KEY) : 'generous'; } catch { return 'generous'; } };

// The prediction as drawn: dispersion areas scaled to the chosen spread, and the band
// of carry distances (and bearings, relative to north) its landing area covers.
// where AUTO aims a full shot, in words (lib/safe-spot.js kinds)
const SPOT_WORDS = {
  green: 'the middle of the green', fairway: 'the middle of the fairway',
  line: 'down the middle of the hole', pin: 'the pin',
};

export function withSpread(pred, spread, ball) {
  if (!pred || pred.isPutt || !pred.dispersion) return pred;
  const k = SPREAD[spread] ?? 1;
  const scale = (pts, c) => (pts && c ? pts.map((q) => ({ x: c.x + (q.x - c.x) * k, y: c.y + (q.y - c.y) * k })) : pts);
  const land = scale(pred.dispersion.land, pred.land);
  const rest = scale(pred.dispersion.rest, pred.rest);
  let band = null;
  if (land && land.length && ball) {
    let lo = Infinity, hi = -Infinity, a0 = Infinity, a1 = -Infinity;
    const ref = Math.atan2(pred.land.x - ball.x, pred.land.y - ball.y);
    for (const q of land) {
      const d = Math.hypot(q.x - ball.x, q.y - ball.y) / YD;
      let a = Math.atan2(q.x - ball.x, q.y - ball.y) - ref;
      a = Math.atan2(Math.sin(a), Math.cos(a));
      lo = Math.min(lo, d); hi = Math.max(hi, d); a0 = Math.min(a0, a); a1 = Math.max(a1, a);
    }
    band = { minYd: lo, maxYd: hi, carryYd: pred.carryYd, fromRad: ref + a0, toRad: ref + a1 };
  }
  return { ...pred, dispersion: { ...pred.dispersion, land, rest }, band, spread };
}
const yds = (v) => num(v, 'yd');

export class Lineup {
  constructor({ scene, flightView, aimMap, conditions, onClubChange = null, toast = null }) {
    this.scene = scene;
    // the 3D view's target picked up and put down: the shot goes there (aim-target.mjs)
    scene.onTargetDrag = (pt, phase) => this._dragTarget(pt, phase);
    this.toast = toast;        // (main, sub, ms): a HUD message (the wrong-club warning)
    this.flightView = flightView;
    this.aimMap = aimMap;
    this.conditions = conditions;
    this.onClubChange = onClubChange;
    this.state = null;
    this.club = 'DR';
    this.manualClub = false;   // the player picked this club at this lie
    this.lieKey = '';
    this.condKey = '';
    this.aim = 0;              // aim offset in effect (degrees, + right)
    this.pred = null;
    this.carries = null;
    this.flying = false;
    this._predAbort = null;
    this._predT = null;
    this.spread = readSpread();
    this.autoClub = readAutoClub();
    this.details = readDetails();
    this.aimMap.setDetails(this.details);
    this.scene.setYardageDetails?.(this.details);
    this._pickPending = false;   // a new lie still waiting for its auto club pick
    // A full shot starts aimed where AUTO aims (the green when this club gets there,
    // else the fairway it lands on), not down the line to the pin, which on a dogleg or
    // along a shore can run out over trees or the sea; it follows the club in hand
    // until the aim is moved by hand at this lie.
    this._autoAimLie = false;
    this._buildDock();
    this._bindSpread();
  }

  _bindSpread() {
    const box = $('seg-spread');
    const mark = () => box.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', b.dataset.value === this.spread ? 'true' : 'false'));
    box.querySelectorAll('button').forEach((b) => {
      b.onclick = () => {
        this.spread = b.dataset.value;
        try { localStorage.setItem(SPREAD_KEY, this.spread); } catch { /* private mode */ }
        mark();
        if (this.pred) this.render(this.pred);
      };
    });
    mark();
  }

  get clubInfo() { return byKey[this.club] || CLUBS[0]; }

  // ---- club dock: the club in hand; the whole bag opens over it on a click ----
  _buildDock() {
    const dock = $('clubs');
    dock.innerHTML = '';
    for (const c of CLUBS) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'club'; b.dataset.key = c.key;
      b.setAttribute('role', 'radio');
      b.title = c.name;
      b.innerHTML = `<b>${c.label}</b><span></span>`;
      b.onclick = () => { this.selectClub(c.key, { manual: true }); this.openDock(false); };
      dock.appendChild(b);
    }
    $('club-current').onclick = () => this.openDock();
    document.addEventListener('pointerdown', (e) => { if (!$('club-picker').contains(e.target)) this.openDock(false); });
    this._renderDock();
  }

  // open, close (or with no argument toggle) the bag over the club in hand
  openDock(open = $('clubs').classList.contains('hidden')) {
    $('clubs').classList.toggle('hidden', !open);
    $('club-current').setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  _renderDock() {
    const rec = this.carries?.recommended;
    for (const b of document.querySelectorAll('#clubs .club')) {
      const k = b.dataset.key;
      const on = k === this.club;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.classList.toggle('rec', k === rec && !this.state?.holed);
      const c = this.carries?.clubs?.find((x) => x.club === k);
      b.querySelector('span').textContent = k === 'PT' ? '' : c && Number.isFinite(c.carryYd) ? Math.round(c.carryYd) : '';
      b.title = c ? `${byKey[k].name}: carry ${Math.round(c.carryYd)}, total ${Math.round(c.totalYd)} yd today (${c.source === 'player' ? 'your numbers' : c.source === 'scaled' ? 'scaled from your other clubs' : 'typical numbers'})` : byKey[k].name;
    }
    $('lie-club').textContent = this.clubInfo.name;
    // the club in hand, and its carry today
    const cur = this.carries?.clubs?.find((x) => x.club === this.club);
    $('cc-club').textContent = this.clubInfo.label;
    $('cc-carry').innerHTML = this.club !== 'PT' && cur && Number.isFinite(cur.carryYd) ? `${Math.round(cur.carryYd)}<small>yd</small>` : '';
    $('club-current').title = `${this.clubInfo.name}: click for the other clubs`;
  }

  selectClub(key, { manual = false, tell = true } = {}) {
    if (!byKey[key]) return;
    const changed = key !== this.club;
    this.club = key;
    if (manual) this.manualClub = true;
    this._renderDock();
    if (tell && (changed || this.state?.selectedClub !== key)) this._tellClub(key, { byPlayer: manual });
    if (changed) this.onClubChange?.(key);
    this.predict();
  }

  // the server keeps the club in hand: each shot, and the bag, is put down to it. A pick
  // the player made by hand says so ({by: 'player'}); the game's own picks change nothing
  // while a launch monitor picks the club (lib/club-pick.js).
  _tellClub(key, { byPlayer = false } = {}) {
    const body = byPlayer ? { club: key, by: 'player' } : { club: key };
    fetch('/api/club', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
  }

  // a shot came in with the monitor's own club: show it in hand
  markClubLabel(label) {
    const c = clubByLabel(label);
    if (c && c.key !== this.club) { this.club = c.key; this._renderDock(); }
  }

  // ---- state ----
  setState(s) {
    this.state = s;
    if (!s || !s.loaded) return;
    $('planner').classList.remove('hidden');
    const base = s.aimDeg - (s.aimOffset || 0);
    this.conditions?.setAimDeg(base);
    const lie = `${s.courseName}|${s.hole}|${s.practice ? s.practice.mode + s.pin.join(',') : ''}|${s.ball.x.toFixed(2)},${s.ball.y.toFixed(2)}`;
    // conditions and terrain readiness both change every club's numbers
    const cond = JSON.stringify(s.conditions || null) + (s.runtimeReady ? '|ready' : '|wait');
    const newLie = lie !== this.lieKey;
    const newCond = cond !== this.condKey;
    this.lieKey = lie;
    this.condKey = cond;
    if (!this._dragging) this.aim = s.aimOffset || 0;
    if (newLie) { this.autoSpot = null; this.aimMap.setAuto(null); this._autoAimLie = !s.practice; this.planLayup = null; }
    this.aimMap.setHole({
      ball: s.ball, pin: s.pin, baseAimDeg: base, aimOffset: this.aim,
      line: s.practice ? null : (this.scene.geo?.holes?.[s.hole - 1]?.line || null),
    });
    // the green's front and back and the hazards near the line, once per lie
    if (newLie || this._marksGeo !== this.scene.geo) {
      this._marksGeo = this.scene.geo;
      this.marks = yardageMarks(this.scene.geo, {
        ball: s.ball, pin: s.pin, baseAimDeg: base, practice: !!s.practice,
        sea: this.scene.hasSea?.() ? (x, y) => this.scene.isSea(x, y) : null,
      });
      this.aimMap.setYardages(this.marks);
      this._hazKey = '';
      this.scene.setHazardMarks?.([]);   // the last lie's tags go now; the next prediction picks new ones
    }
    const wind = s.conditions ? { mph: s.conditions.windMph, fromDeg: s.conditions.windFromDeg, gustMph: s.conditions.gustMph } : null;
    this.aimMap.setWind(wind);
    this.scene.setWind?.(wind || {});
    this.conditions?.setConditions(s.conditions || null);
    this._renderShotCard();
    if (newLie) {
      this.manualClub = false;
      this._pickPending = true;
      if (s.selectedClub && byKey[s.selectedClub]) { this.club = s.selectedClub; this._renderDock(); }
    } else if (s.clubOnMonitor && s.selectedClub && byKey[s.selectedClub] && s.selectedClub !== this.club) {
      // the launch monitor picks the club: a change there shows in hand at once
      this.club = s.selectedClub;
      this._renderDock();
      this._clubAdvice();
    }
    if (newLie || newCond) this.refreshCarries();
    else this.predict();
  }

  async _loadCarries() {
    try {
      const r = await fetch('/api/carries');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this.carries = await r.json();
    } catch {
      this.carries = null;   // not ready yet (409 until the terrain is), or an older server
    }
  }

  // Another player is up at the same lie: every club's numbers from their bag. The club
  // in hand stays, and nothing is told to the server: a club picked on the launch
  // monitor since this lie began must not be sent back over it.
  async refreshBag() {
    await this._loadCarries();
    this._renderDock();
    this.predict();
  }

  async refreshCarries() {
    await this._loadCarries();
    const s = this.state;
    // the auto pick waits for real carries; a club the player chose here stands, and so
    // does one a launch monitor picks (2026-12-01: auto club moved a 6-iron session,
    // picked on OpenFlight, to driver and then 5-iron)
    if (this._pickPending && this.carries?.recommended && s) {
      this._pickPending = false;
      const pick = s.lie === 'green' ? 'PT' : this.carries.recommended;
      if (this.autoClub && !this.manualClub && !s.clubOnMonitor && pick !== this.club) { this.selectClub(pick); return; }
    }
    // a session's first lie starts on the driver here but on no club at the server, which
    // then put the drive down to no club (a guess on the panel, nothing in the bag)
    if (s?.loaded && s.selectedClub !== this.club && !s.clubOnMonitor) this._tellClub(this.club);
    this._renderDock();
    this._clubAdvice();
    this.predict();
  }

  // The club in hand is far off this shot (2026-12-11: a 7-iron on a 633-yd par-5 tee,
  // nothing said): say so once a lie and club, with the club that suits it. The game
  // never changes the club itself: it is picked on the launch monitor.
  _clubAdvice() {
    const s = this.state, c = this.carries;
    if (!this.toast || !s || !c || !Array.isArray(c.clubs) || s.holed || s.lie === 'green' || this.club === 'PT') return;
    const rec = c.recommended;
    if (!rec || rec === 'PT' || rec === this.club || !byKey[rec] || !byKey[this.club]) return;
    const mine = c.clubs.find((x) => x.club === this.club), best = c.clubs.find((x) => x.club === rec);
    const pinYd = c.distToPinYd;
    if (!mine || !best || !Number.isFinite(pinYd)) return;
    const key = `${this.lieKey}|${this.club}`;
    if (this._adviceKey === key) return;
    const short = best.totalYd - mine.totalYd > 25 && pinYd > mine.totalYd + 25;
    const long = mine.totalYd - best.totalYd > 15 && mine.carryYd > pinYd + 15;
    if (!short && !long) return;
    this._adviceKey = key;
    this.toast(`${byKey[this.club].name} is ${short ? 'short' : 'too much'} for this shot`,
      `${byKey[rec].name} suits it (${Math.round(best.totalYd)} yd): change it on OpenFlight`, 7000);
  }

  // ---- aim ----
  // a live aim (slider drag, map drag, keys): preview at once, commit after a pause
  setAim(offset, { commit = true, auto = null } = {}) {
    const s = this.state;
    if (!s) return;
    this.aim = Math.max(-30, Math.min(30, Math.round(offset * 2) / 2));
    if (!auto) this._autoAimLie = false;   // moved by hand: the aim stays where it is put
    this.autoSpot = auto;   // where AUTO aims, until the aim is moved by hand
    this.aimMap.setAuto(auto);
    this._dragging = true;
    this.showAim();
    this.aimMap.setAim(this.aim);
    this.scene.setAim(s.aimDeg - (s.aimOffset || 0) + this.aim);
    this.predict({ debounce: 40 });
    clearTimeout(this._aimT);
    if (commit) {
      this._aimT = setTimeout(() => {
        fetch('/api/aim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ offset: this.aim }) })
          .finally(() => { this._dragging = false; });
      }, 220);
    }
  }

  // The 3D view's target dragged to pt ({x, y} sim m): the aim that sends the shot there,
  // allowing for the swing's push (read once, as the drag starts), live while it moves
  // and committed when it's let go.
  _dragTarget(pt, phase) {
    const s = this.state;
    if (!s || !s.ball) return;
    const baseDeg = s.aimDeg - (s.aimOffset || 0);
    if (phase === 'start') this._targetPush = pushDeg({ ball: s.ball, rest: this.pred?.rest, aimDeg: this.pred?.aimDeg });
    const off = pt ? aimForTarget({ ball: s.ball, baseDeg, target: pt, push: this._targetPush || 0 }) : null;
    if (phase === 'end') { if (pt) this.aimAtSpot(pt, { push: this._targetPush || 0 }); else this.setAim(this.aim); return; }
    if (off != null && off !== this.aim) this.setAim(off, { commit: false });
  }

  // Put the target on a spot ({x, y} sim m): the map's drag and double-click, the 3D
  // view's drag when let go. The push (aim-target.mjs) shifts a little with the aim (the
  // roll runs down another slope), so once the new prediction is in, the aim is nudged
  // by what's left, up to twice, until the target sits on the spot's line.
  aimAtSpot(pt, { push = null } = {}) {
    const s = this.state;
    if (!s || !s.ball || !pt) return;
    const baseDeg = s.aimDeg - (s.aimOffset || 0);
    const p = push ?? pushDeg({ ball: s.ball, rest: this.pred?.rest, aimDeg: this.pred?.aimDeg });
    const off = aimForTarget({ ball: s.ball, baseDeg, target: pt, push: p });
    if (off == null) { this.setAim(this.aim); return; }   // behind the ball: the aim stays, committed
    this._spotGoal = { pt, tries: 0 };
    this.setAim(off);
  }

  // after a prediction: the target on the spot the player put it on? (aimAtSpot)
  _settleSpot(pred) {
    const g = this._spotGoal, s = this.state;
    if (!g || !pred?.rest || !s?.ball || pred.isPutt) { this._spotGoal = null; return; }
    if (!(Math.abs(pred.aimOffset - this.aim) <= 0.01)) return;   // not this aim's prediction yet
    const miss = wrapDeg(headingDeg(s.ball, g.pt) - headingDeg(s.ball, pred.rest));
    if (Math.abs(miss) < 0.5 || g.tries >= 2) { this._spotGoal = null; return; }
    g.tries += 1;
    const next = Math.max(-AIM_LIMIT_DEG, Math.min(AIM_LIMIT_DEG, Math.round((this.aim + miss) * 2) / 2));
    if (next === this.aim) { this._spotGoal = null; return; }
    this.setAim(next);
  }

  // The aim control: the slider, and the aim in yards left or right of the pin at the
  // club's carry (the pin's distance for a putt or without a prediction).
  showAim(offset = this.aim) {
    const s = this.state;
    const p = this.pred;
    const dist = p && !p.isPutt && p.carryYd > 0 ? p.carryYd : (s?.distToPinYd || 0);
    const a = aimWords(offset, dist);
    $('aim-slider').value = offset;
    $('aim-val').innerHTML = a.yd ? `${a.yd}<small>yd ${a.side}</small>` : '<small class="aim-on">ON PIN</small>';
    $('aim-val').title = `${Math.abs(offset).toFixed(1)}° ${offset > 0 ? 'right' : offset < 0 ? 'left' : 'straight'}${a.yd ? `: ${a.text} of the pin at ${Math.round(dist)} yd` : ''}`;
    $('aim-val').closest('.aim-read')?.classList.toggle('off', !!a.yd);
  }

  // AUTO: aim for the safe spot (lib/safe-spot.js), wind and shape allowed for. Returns
  // where it aims, in words, or null without a prediction to aim from.
  autoAim() {
    const a = this.pred?.aimAssist;
    if (!a || !Number.isFinite(a.offsetDeg)) return null;
    this.setAim(a.offsetDeg, { auto: this.pred.isPutt ? null : a.spot || null });
    if (this.pred.isPutt) return 'the cup, on the read';
    return SPOT_WORDS[a.spot?.kind] || 'the line to the pin';
  }

  // ---- prediction ----
  predict({ debounce = 0 } = {}) {
    clearTimeout(this._predT);
    this._predT = setTimeout(() => this._predict(), debounce);
  }

  async _predict() {
    const s = this.state;
    if (!s || !s.loaded || s.holed || this.flying) return;
    this._predAbort?.abort();
    const ctrl = new AbortController();
    this._predAbort = ctrl;
    const q = new URLSearchParams({ club: this.club, aim: String(this.aim) });
    let pred = null;
    try {
      const r = await fetch(`/api/predict?${q}`, { signal: ctrl.signal });
      if (r.ok) pred = await r.json();
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
    if (ctrl !== this._predAbort) return;
    if (pred && !pred.error) pred.clubName = this.clubInfo.name;
    this.render(pred && !pred.error ? pred : null);
  }

  render(pred) {
    this.pred = pred;
    this.showAim();
    const c = this.clubInfo;
    const isPutt = !!pred?.isPutt;
    $('planner').classList.remove('hidden');
    const partial = !isPutt && pred?.partial;
    $('pl-eyebrow').textContent = pred ? `PREDICTED · ${c.name.toUpperCase()}${partial ? ' · PARTIAL' : ''}` : `${c.name.toUpperCase()}`;
    const src = pred?.source;
    $('pl-source').textContent = !pred ? 'Prediction unavailable'
      : isPutt ? this._puttRead(pred)
      // inside the shortest full shot: the swing that finishes at the pin, by ball speed
      : partial ? `${Math.round(pred.launch.speedMph)} mph ball speed to the pin · full carries ${Math.round(partial.fullCarryYd)}`
      : src === 'player' ? `Your ${c.name.toLowerCase()}: last ${pred.n} shot${pred.n === 1 ? '' : 's'}`
      : src === 'scaled' ? `Typical ${c.name.toLowerCase()}, scaled to your speed`
      : `Typical ${c.name.toLowerCase()}: hit a few to learn yours`;
    $('pl-carry').innerHTML = pred && !isPutt ? yds(pred.carryYd) : '–';
    $('pl-total').innerHTML = pred ? (isPutt ? num(pred.totalYd * 3, 'ft') : yds(pred.totalYd)) : '–';
    const ends = pred?.restSurface || pred?.landSurface;
    const water = pred?.events?.some((e) => e.type === 'water');
    const tree = pred?.events?.find((e) => e.type === 'tree');
    const lands = $('pl-lands');
    lands.textContent = !pred ? '–' : water ? 'Water' : tree && ends !== 'fairway' && ends !== 'green' ? `Trees · ${SURFACE_WORDS[ends] || ends}` : (SURFACE_WORDS[ends] || ends || '–');
    lands.classList.toggle('hazard', !!pred && (water || HAZARD.has(ends)));
    this._renderShotCard();
    const drawn = withSpread(pred, this.spread, this.state?.ball);
    const b = drawn?.band;
    $('pl-band').textContent = b ? `${Math.round(b.minYd)}–${Math.round(b.maxYd)} yd` : '–';
    this.aimMap.setPrediction(drawn);
    this._renderPlan();
    this.flightView.showPrediction(pred);
    this.scene.setLineup?.(this.flying ? null : drawn);
    this._tagHazards(drawn);
    this.conditions?.setEffects(pred);
    this._followAuto(pred);
    if (pred) this._settleSpot(pred);
  }

  // The shots to the green (shot-plan.mjs), on the overhead map and as the 3D view's
  // target: this shot to where it stops, a lay-up on a par 4 or 5 that's out of reach,
  // the pin. For a full shot on a hole: not on the range or in the games, not round the
  // green (where the cup is the mark) and not mid-flight.
  _renderPlan() {
    const s = this.state, p = this.pred;
    const full = s && p && !p.isPutt && p.rest && !s.practice && !this.flying
      && !isNearGreen(s.distToPinYd ?? Infinity);
    if (!full) {
      this.plan = null;
      this.aimMap.setPlan(null);
      return;
    }
    const holes = this.scene.geo?.holes || [];
    const hole = holes[s.hole - 1] || null;
    this.plan = shotPlan({
      ball: s.ball, pin: s.pin, par: s.par, rest: p.rest,
      carries: this.carries?.clubs || null,
      line: hole?.line || null,
      others: holes.filter((h) => h !== hole && Array.isArray(h?.line)).map((h) => h.line),
      geo: this.scene.geo,
      layup: this.planLayup,
    });
    this.aimMap.setPlan(this.plan);
  }

  // The lay-up target dragged on the map ({x, y} sim m): the plan runs through it until
  // the next shot.
  setLayup(pt) {
    this.planLayup = pt && Number.isFinite(pt.x) && Number.isFinite(pt.y) ? { x: pt.x, y: pt.y } : null;
    this._renderPlan();
  }

  // At a new lie, aim the full shot where AUTO does (see _autoAimLie): putts keep their
  // read and chips round the green the pin. Re-aiming predicts again, and AUTO's answer
  // from its own aim is the same aim, so this settles at once.
  _followAuto(pred) {
    const a = pred?.aimAssist, spot = a?.spot;
    if (!this._autoAimLie || this.flying || this._dragging || !pred || pred.isPutt || !spot || spot.kind === 'pin') return;
    if (isNearGreen(this.state?.distToPinYd ?? Infinity) || !Number.isFinite(a.offsetDeg)) return;
    if (Math.abs(a.offsetDeg - this.aim) >= 0.3) this.setAim(a.offsetDeg, { auto: spot });
    else if (!this.autoSpot) { this.autoSpot = spot; this.aimMap.setAuto(spot); }
  }

  // Yardage details on or off (menu): the rings and the hazard and green numbers.
  setDetails(on) {
    this.details = !!on;
    writeDetails(this.details);
    this.aimMap.setDetails(this.details);
    this.scene.setYardageDetails?.(this.details);
    this._hazKey = null;
    this._tagHazards(this.pred);
  }

  // The hazards worth a tag in the 3D view, with yardage details on: the ones this shot
  // can find at the spread drawn (yardages.mjs hazardsInPlay, the same ones the map
  // numbers). None round the green, where the cup is the mark.
  _tagHazards(p) {
    const near = isNearGreen(this.state?.distToPinYd ?? Infinity, !!p?.isPutt);
    const pick = near || !this.details ? [] : hazardsInPlay(this.marks, p);
    const key = pick.map((hz) => `${hz.at[0].toFixed(1)},${hz.at[1].toFixed(1)}`).join('|');
    if (key === this._hazKey) return;
    this._hazKey = key;
    this.scene.setHazardMarks?.(pick);
  }

  // the putt's read: where to start it, at today's green speed
  _puttRead(pred) {
    const a = pred.aimAssist?.offsetDeg;
    const stimp = this.state?.conditions?.greenStimp ?? 10.5;
    const read = Number.isFinite(a) && Math.abs(a) >= 0.25 ? `start it ${Math.abs(a).toFixed(1)}° ${a > 0 ? 'right' : 'left'} (AUTO aims it)` : 'straight';
    return `Read: ${read} · stimp ${stimp}`;
  }

  _renderShotCard() {
    const s = this.state;
    if (!s) return;
    const p = this.pred;
    const d = s.distToPinYd;
    $('lie-pin').innerHTML = d > 45 ? num(d, 'yd') : num(d * 3, 'ft');
    $('mm-topin').textContent = d > 45 ? `${Math.round(d)} yd` : `${Math.round(d * 3)} ft`;
    // the green's front and back on the line through the pin (none once on the green)
    const g = this.marks?.green;
    const fb = g && !s.holed && !(p && p.isPutt);
    const unit = d > 45 ? '' : '<small>yd</small>';
    $('sc-fb').innerHTML = fb ? `FRONT <b>${Math.round(g.frontYd)}</b>${unit} · BACK <b>${Math.round(g.backYd)}</b>${unit}` : '';
    $('pl-fb').innerHTML = fb ? `F <b>${Math.round(g.frontYd)}</b> · B <b>${Math.round(g.backYd)}</b>` : '';
    const show = p && !p.isPutt && Number.isFinite(p.playsLikeYd) && d > 45;
    $('sc-plays-box').classList.toggle('hidden', !show);
    if (show) $('sc-plays').innerHTML = num(p.playsLikeYd, 'yd');
    // why it plays that way: each condition's share of the difference, in yards
    let why = '';
    if (show) {
      const e = p.effects || {};
      const k = p.carryYd > 0 ? d / p.carryYd : 1;
      const parts = [];
      const add = (label, v) => { const r = Math.round(v); if (Math.abs(r) >= 1) parts.push(`${label} ${r > 0 ? '+' : '−'}${Math.abs(r)}`); };
      add('Wind', -(e.windCarryYd || 0) * k);
      add('Air', -(e.airCarryYd || 0) * k);
      const pinUp = this._pinRiseFt();
      if (Number.isFinite(pinUp) && Math.abs(pinUp) >= 3) add(pinUp > 0 ? 'Uphill' : 'Downhill', pinUp * FT / YD);
      why = parts.join(' · ');
    }
    $('sc-why').textContent = why;
    $('hud-lie').textContent = s.holed ? 'Holed' : (SURFACE_WORDS[s.lie] || s.lie || '–');
    const rise = this._pinRiseFt();
    $('sc-elev').textContent = Number.isFinite(rise) ? `${rise >= 0 ? '↑' : '↓'} ${Math.abs(Math.round(rise))} ft` : '–';
  }

  // the pin's height above the ball, in feet
  _pinRiseFt() {
    const s = this.state;
    if (!s || !this.scene.geo) return NaN;
    return (this.scene.hAt(s.pin[0], s.pin[1]) - this.scene.hAt(s.ball.x, s.ball.y)) / FT;
  }

  // ---- shot in the air ----
  setFlying(on) {
    this.flying = on;
    document.body.classList.toggle('flying', on);
    // the map keeps the plan in flight, under the live shot; the next lie plans again
    if (on) { this.scene.setLineup?.(null); this._predAbort?.abort(); }
  }
}
