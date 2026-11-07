// Golfers & gear (index.html #golfer-panel): who is at the mat, Kids mode, the ball and
// clubs they play, and the gear comparison from their real-gear shots.
// Server: lib/golfers.js (/api/golfers), lib/gear-catalog.js (/api/gear/catalog),
// lib/shot-log.js (/api/gear/stats).

const $ = (id) => document.getElementById(id);
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ESC[c]);
const SLOTS = ['DR', 'W3', 'H3', 'I4', 'I5', 'I6', 'I7', 'I8', 'I9', 'PW', 'SW', 'LW', 'PT'];
const SLOT_NAME = { DR: 'Driver', W3: '3 wood', H3: 'Hybrid', I4: '4 iron', I5: '5 iron', I6: '6 iron', I7: '7 iron', I8: '8 iron', I9: '9 iron', PW: 'Pitching wedge', SW: 'Sand wedge', LW: 'Lob wedge', PT: 'Putter' };
const BOOSTS = [['auto', 'Auto (learns)'], ['1.5', '× 1.5'], ['2', '× 2'], ['2.5', '× 2.5'], ['3', '× 3'], ['3.5', '× 3.5'], ['4', '× 4']];
const KIND_LABEL = { golf: 'Golf ball', range: 'Range ball', foam: 'Foam ball', wiffle: 'Plastic ball with holes', plastic: 'Hard plastic ball' };

let data = null;      // /api/golfers
let catalog = null;   // /api/gear/catalog
let tab = 'profile';
let saveTimer = null;
let pending = null;

async function post(body) {
  const r = await fetch('/api/golfers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const out = await r.json().catch(() => ({}));
  if (out && out.golfers) data = { activeId: out.activeId, golfers: out.golfers };
  return out;
}
const active = () => (data ? data.golfers.find((g) => g.id === data.activeId) || data.golfers[0] : null);

// Changes to the shown golfer, saved together a moment after the last one.
function change(patch, { now = false, rerender = false } = {}) {
  const g = active();
  if (!g) return;
  pending = { ...(pending || {}), ...patch, id: g.id };
  Object.assign(g, patch);
  clearTimeout(saveTimer);
  const go = async () => { const p = pending; pending = null; await post({ action: 'save', golfer: p }); render(); };
  if (now) go(); else saveTimer = setTimeout(go, 450);
  if (rerender) render();
}

export async function openGolfers(startTab) {
  if (startTab) tab = startTab;
  $('golfer-panel').classList.remove('hidden');
  await refresh();
}

export async function refresh() {
  try {
    const [g, c] = await Promise.all([fetch('/api/golfers').then((r) => r.json()), catalog ? catalog : fetch('/api/gear/catalog').then((r) => r.json())]);
    data = g; catalog = c;
  } catch (_) { /* the server is restarting: keep what is shown */ }
  render();
}

// SSE 'golfers' (another screen changed them)
export function setGolfers(d) {
  if (pending) return;   // our own edit is on its way
  data = d;
  if (!$('golfer-panel').classList.contains('hidden')) render();
}

function render() {
  const g = active();
  if (!g || !catalog) return;
  $('gf-title').textContent = g.kids ? `${g.name} · Kids mode` : g.name;
  $('gf-who').innerHTML = data.golfers.map((x) => `<button type="button" class="gf-chip${x.id === g.id ? ' on' : ''}" data-id="${esc(x.id)}">${esc(x.name)}${x.kids ? '<span class="kid">KIDS</span>' : ''}</button>`).join('')
    + '<button type="button" class="gf-chip add" data-add="1">＋ Add golfer</button>';
  $('gf-who').querySelectorAll('.gf-chip').forEach((b) => {
    b.onclick = async () => {
      if (b.dataset.add) { await post({ action: 'save', golfer: { name: `Golfer ${data.golfers.length + 1}` } }); await post({ action: 'select', id: data.golfers[data.golfers.length - 1].id }); }
      else await post({ action: 'select', id: b.dataset.id });
      render();
    };
  });
  document.querySelectorAll('#gf-tabs .gf-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.tab === tab);
    t.onclick = () => { tab = t.dataset.tab; render(); };
  });
  const body = $('gf-body');
  if (tab === 'profile') body.innerHTML = profileHtml(g);
  else if (tab === 'bag') body.innerHTML = bagHtml(g);
  else { body.innerHTML = '<div class="gf-empty">Loading your shots…</div>'; loadStats(g); return; }
  wire(g);
}

const opt = (v, label, sel) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(label)}</option>`;
const seg = (name, choices, value) => `<div class="seg wide" data-seg="${name}" role="radiogroup">${choices.map(([v, l]) => `<button type="button" role="radio" aria-checked="${String(value) === v}" data-v="${v}">${l}</button>`).join('')}</div>`;

function profileHtml(g) {
  const j = g.junior || {};
  const b = g.boost;
  const learned = (g.learned?.ratios || []).length;
  return `
    <div class="gf-row"><span>Name</span><input type="text" data-f="name" value="${esc(g.name)}" maxlength="40"></div>
    <div class="gf-row"><span>Kids mode<small>Power-ups on every course; shots scaled up to an adult's</small></span>${seg('kids', [['on', 'On'], ['off', 'Off']], g.kids ? 'on' : 'off')}</div>
    <div class="gf-row"><span>Power-ups<small>On kids courses, and everywhere in Kids mode</small></span>${seg('powerups', [['on', 'On'], ['off', 'Off']], g.powerups !== false ? 'on' : 'off')}</div>
    ${g.kids ? `
      <div class="gf-sec">DISTANCE FOR KIDS</div>
      <p class="gf-note">A child's shot plays like an adult's: their usual shot with a club goes as far as the adult's usual shot with it, and a better or worse strike stays better or worse. ${b ? `Right now: <b>× ${b.k}</b> (from ${esc(b.source)}).` : ''}</p>
      <div class="gf-row"><span>Age</span><select data-f="age">${opt('', '—', j.age == null)}${(catalog.ages || []).map((a) => opt(a, `${a}`, j.age === a)).join('')}</select></div>
      <div class="gf-row"><span>Play like</span><select data-f="playLike">${Object.entries(catalog.playLike || {}).map(([k, l]) => opt(k, l, j.playLike === k)).join('')}</select></div>
      <div class="gf-row"><span>Distance boost<small>Auto learns from their shots</small></span><select data-f="boost">${BOOSTS.map(([v, l]) => opt(v, l, String(j.boost ?? 'auto') === v)).join('')}</select></div>
      ${learned ? `<div class="gf-row"><span>Learned</span><div class="gf-pair">${learned} shot${learned === 1 ? '' : 's'} <button type="button" class="btn" data-act="relearn">Start learning again</button></div></div>` : ''}
    ` : ''}
    <div class="gf-actions">${data.golfers.length > 1 ? '<button type="button" class="btn" data-act="delete">Remove this golfer</button>' : ''}</div>`;
}

function ballOptions(g) {
  const cur = g.ball?.id || (g.ball?.custom ? '__custom' : '');
  const byMake = new Map();
  for (const b of catalog.balls) { if (!byMake.has(b.make)) byMake.set(b.make, []); byMake.get(b.make).push(b); }
  let html = opt('', 'Not set (a golf ball)', !cur);
  for (const [make, list] of byMake) {
    html += `<optgroup label="${esc(make)}">${list.map((b) => opt(b.id, b.kind === 'golf' ? `${b.model}${b.compression ? ` · ${b.compression} comp` : ''}` : b.model, cur === b.id)).join('')}</optgroup>`;
  }
  html += opt('__custom', 'My own ball (enter weight and size)…', cur === '__custom');
  return html;
}

function bagHtml(g) {
  const ballId = g.ball?.id || null;
  const base = ballId ? catalog.balls.find((b) => b.id === ballId) : null;
  const custom = g.ball?.custom || null;
  const kind = custom ? custom.kind : base ? base.kind : 'golf';
  const toyBall = ['foam', 'wiffle', 'plastic'].includes(kind);
  const info = base && base.kind === 'golf'
    ? `${base.pieces ? `${base.pieces}-piece, ` : ''}${base.cover} cover${base.compression ? `, compression ${base.compression}` : ''}`
    : base?.note || '';
  const m = custom || {};
  const clubRows = SLOTS.map((slot) => {
    const c = g.clubs?.[slot] || {};
    const kinds = new Set([...(catalog.slotKinds[slot] || []), 'junior', 'toy']);
    const list = catalog.clubs.filter((x) => kinds.has(x.kind));
    const sel = c.id || '';
    const cat = sel ? catalog.clubs.find((x) => x.id === sel) : null;
    const isToy = cat?.kind === 'toy' || !!c.toy;
    return `<b>${slot}</b>
      <select data-club="${slot}">${opt('', `${SLOT_NAME[slot]}: not set`, !sel)}${list.map((x) => opt(x.id, `${x.make} ${x.model}${x.kind === 'junior' ? ' (junior)' : x.kind === 'toy' ? ' (toy)' : x.year ? ` (${x.year})` : ''}`, sel === x.id)).join('')}</select>
      <input type="number" data-loft="${slot}" min="0" max="70" step="0.5" value="${c.loft ?? ''}" placeholder="${catalog.slotLoft[slot]}°" title="Loft (degrees)">
      ${isToy ? `<div class="toy">Toy club: head <input type="number" data-toyhead="${slot}" min="5" max="400" value="${c.toy?.headG ?? ''}" placeholder="g"> g, length <input type="number" data-toylen="${slot}" min="10" max="50" step="0.5" value="${c.toy?.lengthIn ?? ''}" placeholder="in"> in</div>` : ''}`;
  }).join('');
  return `
    <div class="gf-sec">BALL</div>
    <div class="gf-row"><span>Ball</span><select data-f="ball">${ballOptions(g)}</select></div>
    ${info ? `<p class="gf-note">${esc(info)}</p>` : ''}
    ${custom || toyBall ? `
      <div class="gf-row"><span>Kind</span><select data-f="ballKind">${Object.entries(KIND_LABEL).map(([k, l]) => opt(k, l, kind === k)).join('')}</select></div>
      <div class="gf-row"><span>Weight and size<small>A kitchen scale and a ruler do it</small></span>
        <div class="gf-pair"><input type="number" data-f="massG" min="0.5" max="60" step="0.1" value="${m.massG ?? base?.massG ?? ''}" placeholder="g"> g
        <input type="number" data-f="diamMm" min="20" max="90" step="0.5" value="${m.diamMm ?? base?.diamMm ?? ''}" placeholder="mm"> mm</div></div>
      <div class="gf-row"><span>Surface</span>${seg('surface', [['smooth', 'Smooth'], ['dimpled', 'Dimpled'], ['holes', 'Holes']], m.surface || (kind === 'wiffle' ? 'holes' : 'smooth'))}</div>
      <p class="gf-note">The game flies this ball on its own weight, size and air to show how far it really went, then plays the golf ball the same swing would have hit.</p>` : ''}
    <div class="gf-sec">CLUBS</div>
    <div class="gf-bag">${clubRows}</div>`;
}

function wire(g) {
  const body = $('gf-body');
  body.querySelectorAll('[data-seg]').forEach((el) => {
    el.querySelectorAll('button').forEach((b) => {
      b.onclick = () => {
        const v = b.dataset.v, f = el.dataset.seg;
        if (f === 'kids') change({ kids: v === 'on' }, { now: true, rerender: true });
        else if (f === 'powerups') change({ powerups: v === 'on' }, { now: true, rerender: true });
        else if (f === 'surface') customBall(g, { surface: v }, true);
      };
    });
  });
  body.querySelectorAll('[data-f]').forEach((el) => {
    const f = el.dataset.f;
    const ev = el.tagName === 'SELECT' ? 'change' : 'input';
    el.addEventListener(ev, () => {
      const v = el.value;
      if (f === 'name') change({ name: v });
      else if (f === 'age') change({ junior: { ...g.junior, age: v === '' ? null : +v } }, { now: true, rerender: true });
      else if (f === 'playLike') change({ junior: { ...g.junior, playLike: v } }, { now: true, rerender: true });
      else if (f === 'boost') change({ junior: { ...g.junior, boost: v === 'auto' ? 'auto' : +v } }, { now: true, rerender: true });
      else if (f === 'ball') {
        if (v === '__custom') change({ ball: { custom: { name: 'My ball', kind: 'plastic' } } }, { now: true, rerender: true });
        else change({ ball: v ? { id: v } : null }, { now: true, rerender: true });
      } else if (f === 'ballKind') customBall(g, { kind: v }, true);
      else if (f === 'massG' || f === 'diamMm') customBall(g, { [f]: v === '' ? null : +v }, false);
    });
  });
  const clubs = () => ({ ...(g.clubs || {}) });
  body.querySelectorAll('[data-club]').forEach((el) => el.addEventListener('change', () => {
    const c = clubs(), slot = el.dataset.club;
    c[slot] = { ...(c[slot] || {}), id: el.value || undefined };
    if (!el.value) delete c[slot].id;
    change({ clubs: c }, { now: true, rerender: true });
  }));
  const num = (v) => (v === '' ? undefined : +v);
  body.querySelectorAll('[data-loft]').forEach((el) => el.addEventListener('input', () => {
    const c = clubs(), slot = el.dataset.loft; c[slot] = { ...(c[slot] || {}), loft: num(el.value) }; change({ clubs: c });
  }));
  for (const [attr, key] of [['toyhead', 'headG'], ['toylen', 'lengthIn']]) {
    body.querySelectorAll(`[data-${attr}]`).forEach((el) => el.addEventListener('input', () => {
      const c = clubs(), slot = el.dataset[attr];
      c[slot] = { ...(c[slot] || {}), toy: { ...(c[slot]?.toy || {}), [key]: num(el.value) } };
      change({ clubs: c });
    }));
  }
  body.querySelectorAll('[data-act]').forEach((b) => {
    b.onclick = async () => {
      if (b.dataset.act === 'delete') { if (!confirm(`Remove ${g.name}? Their shots stay in the shot log.`)) return; await post({ action: 'delete', id: g.id }); }
      if (b.dataset.act === 'relearn') await post({ action: 'relearn', id: g.id });
      await refresh();
    };
  });
}

// A ball the golfer measured: it becomes a custom ball (a catalog practice ball's
// numbers carried over).
function customBall(g, patch, rerender) {
  const base = g.ball?.id ? catalog.balls.find((b) => b.id === g.ball.id) : null;
  const cur = g.ball?.custom || (base ? { name: base.model, kind: base.kind, massG: base.massG ?? null, diamMm: base.diamMm ?? null } : { name: 'My ball', kind: 'plastic' });
  change({ ball: { custom: { ...cur, ...patch } } }, { now: rerender, rerender });
}

async function loadStats(g) {
  let st;
  try { st = await (await fetch(`/api/gear/stats?golfer=${encodeURIComponent(g.id)}`)).json(); } catch (_) { return; }
  if (tab !== 'data') return;
  const body = $('gf-body');
  if (!st.shots) {
    body.innerHTML = `<div class="gf-empty">No real-gear shots from ${esc(g.name)} yet. Set the ball and clubs on <b>Ball &amp; clubs</b> and hit a few: every launch-monitor shot with a golf ball counts (not Kids mode, toy balls or toy clubs, and not putts). A ball or club gets a row from 3 shots.</div>`;
    return;
  }
  const cols = [['n', 'Shots', 0], ['clubSpeed', 'Club mph', 1], ['ballSpeed', 'Ball mph', 1], ['smash', 'Smash', 2], ['launch', 'Launch°', 1], ['spin', 'Spin', 0], ['carry', 'Carry yd', 1], ['carryPerMph', 'yd per mph', 2], ['offlineSd', '± offline', 1]];
  const table = (rows, first, label) => {
    if (!rows.length) return '';
    const best = {};
    for (const [k] of [['carry'], ['smash'], ['carryPerMph']]) best[k] = Math.max(...rows.map((r) => r[k] ?? -Infinity));
    best.offlineSd = Math.min(...rows.map((r) => r.offlineSd ?? Infinity));
    return `<table class="gf-table"><thead><tr><th>${label}</th>${cols.map(([, h]) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(first(r))}</td>${cols.map(([k, , d]) => {
      const v = r[k];
      const isBest = rows.length > 1 && v != null && best[k] === v;
      return `<td class="${isBest ? 'best' : ''}">${v == null ? '–' : k === 'spin' ? Math.round(v).toLocaleString('en-US') : Number(v).toFixed(d)}</td>`;
    }).join('')}</tr>`).join('')}</tbody></table>`;
  };
  const perClub = Object.entries(st.byClub || {}).filter(([, rows]) => rows.length > 1)
    .map(([slot, rows]) => `<div class="gf-sec">BALLS WITH THE ${esc((SLOT_NAME[slot] || slot).toUpperCase())}</div>${table(rows, (r) => r.ball, 'Ball')}`).join('');
  body.innerHTML = `
    <p class="gf-note">${st.shots} real-gear shots. Green: the best in each column. "yd per mph" is carry per mph of club speed, which compares balls across faster and slower swings (it needs the monitor's club speed).</p>
    ${perClub || ''}
    <div class="gf-sec">BALLS (EVERY CLUB)</div>${table(st.balls, (r) => r.ball, 'Ball') || '<div class="gf-empty">Hit 3 shots with a ball to compare it.</div>'}
    <div class="gf-sec">CLUBS</div>${table(st.clubs, (r) => `${r.slot}${r.club ? ` · ${r.club}` : ''}`, 'Club') || '<div class="gf-empty">Hit 3 shots with a club to see it here.</div>'}`;
}
