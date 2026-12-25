// Pure helpers: no page access, so they can be tested alone.
const Calc = {
  MUSCLES: ['Chest','Back','Shoulders','Biceps','Triceps','Quads','Hamstrings','Glutes','Calves','Abs'],
  LB: 0.45359237,
  ymd(d = new Date()) { return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; },
  parse(s) { const [y,m,d] = s.split('-').map(Number); return new Date(y, m-1, d, 12); },
  shift(s, n) { const d = Calc.parse(s); d.setDate(d.getDate()+n); return Calc.ymd(d); },
  daysBetween(a, b) { return Math.round((Calc.parse(b) - Calc.parse(a)) / 864e5); },
  weekStart(s) { return Calc.shift(s, -((Calc.parse(s).getDay()+6) % 7)); }, // weeks start on Monday
  num(v, max = 1e5) { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : null; },
  toKg(v, u) { return /^k/i.test(u || '') ? v : v * Calc.LB; },
  show(kg, u) { const v = u === 'kg' ? kg : kg / Calc.LB; return Math.round(v * 10) / 10; },
  sum(items) { const t = {kcal:0,p:0,c:0,f:0}; for (const i of items) for (const k in t) t[k] += Number(i[k]) || 0; return t; },
  // Epley estimate of a one-rep max; unreliable past about 12 reps, so those sets are capped.
  e1rm(kg, reps) { if (!(kg > 0) || !(reps > 0)) return 0; return reps === 1 ? kg : kg * (1 + Math.min(reps, 12) / 30); },
  key(name) { return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); },
  // One point per session: est. max for weighted lifts, best reps for bodyweight, speed for cardio.
  history(workouts) {
    const by = new Map();
    for (const w of [...workouts].sort((a,b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (a.at||0)-(b.at||0)))
      for (const x of w.ex || []) {
        const k = Calc.key(x.name); if (!k) continue;
        if (!by.has(k)) by.set(k, {name:x.name, sessions:[]});
        const h = by.get(k); h.name = x.name;
        let best = null, reps = 0;
        for (const s of x.sets || []) { const e = Calc.e1rm(s.kg, s.reps); if (e && (!best || e > best.e)) best = {e, kg:s.kg, reps:s.reps}; reps = Math.max(reps, s.reps || 0); }
        const speed = x.km && x.mins ? x.km / x.mins * 60 : 0;
        if (best || reps || speed) h.sessions.push({date:w.date, best, reps, speed, km:x.km, mins:x.mins});
      }
    for (const h of by.values()) {
      h.type = h.sessions.some(s => s.best) ? 'weight' : h.sessions.some(s => s.speed) ? 'speed' : 'reps';
      h.points = h.sessions.map(s => ({date:s.date, v: h.type === 'weight' ? s.best?.e : h.type === 'speed' ? s.speed : s.reps, s})).filter(p => p.v);
    }
    return [...by.values()].filter(h => h.points.length);
  },
  // Best of the last 28 days against the best of the 28 days before; falls back to the first session.
  trend(points, today) {
    if (points.length < 2) return null;
    const age = p => Calc.daysBetween(p.date, today), max = l => Math.max(...l.map(p => p.v));
    let now = points.filter(p => age(p) < 28), before = points.filter(p => age(p) >= 28 && age(p) < 56);
    if (!now.length) return null;
    if (!before.length) { const older = points.filter(p => age(p) >= 28); before = older.length ? older.slice(-1) : [points[0]]; if (!older.length) now = points.slice(1); }
    return max(now) / max(before) - 1;
  },
  weeklySets(workouts, start) {
    const end = Calc.shift(start, 6), t = Object.fromEntries(Calc.MUSCLES.map(m => [m, 0]));
    for (const w of workouts) if (w.date >= start && w.date <= end) for (const x of w.ex || []) {
      const n = (x.sets || []).length;
      for (const m of x.m || []) if (m in t) t[m] += n;
      for (const m of x.s || []) if (m in t && !(x.m || []).includes(m)) t[m] += n / 2;
    }
    return t;
  },
  // Training days this week against the goal. `spare` is how many rest days are left before every day counts.
  pace(workouts, today, goal) {
    const wk = Calc.weekStart(today), days = new Set(workouts.filter(w => w.date >= wk && w.date <= today).map(w => w.date));
    const done = days.size, trained = days.has(today), left = 7 - Calc.daysBetween(wk, today) - (trained ? 1 : 0), need = Math.max(0, goal - done);
    return {done, trained, left, need, spare:left - need};
  },
  paceText(p, goal) {
    const d = n => `${n} day${n === 1 ? '' : 's'}`;
    if (!p.need) return 'Weekly goal met.';
    if (p.spare < 0) return p.left ? `${goal} is out of reach this week, but ${p.done + p.left} is still possible.` : `The week ends at ${p.done} of ${goal}.`;
    if (p.spare === 0) return p.trained ? `${p.need} to go, so train every day left this week.` : `${p.need} to go, so today counts.`;
    return `${p.need} to go. You can rest ${d(p.spare)} and still make it.`;
  },
  // What a body scan means for training and food, from whichever values it has.
  scanNotes(scan, protein) {
    const m = k => scan.m.find(x => x.k === k), out = [], ffm = m('fat_free_mass'), bf = m('body_fat_pct')?.v, r1 = v => Math.round(v * 10) / 10;
    if (ffm && bf >= 22) {
      const a = Math.floor((bf - 2) / 5) * 5, at = x => Math.round(ffm.v / (1 - x / 100));
      out.push(['Your fat loss goal in weight', `You carry ${ffm.v} ${ffm.u} that is not fat. Keep all of it and ${a}% body fat is about ${at(a)} ${ffm.u}${a > 20 ? `, and ${a - 5}% is about ${at(a - 5)} ${ffm.u}` : ''}. If you gain muscle, you reach those levels at a higher weight.`]);
    }
    if (ffm && protein) out.push(['Your protein target', `${protein} g a day is ${r1(protein / Calc.toKg(ffm.v, ffm.u))} g per kg of fat-free mass. For lifters losing fat, 2.3 to 3.1 is the usual advice.`]);
    const tip = {ankle:'A stiffer ankle can limit squat depth. Raise your heels on small plates and see if squats feel more even.', grip:'Rows, deadlifts and carries train it. Use straps if your grip ends a set before your back does.'};
    for (const l of scan.m) {
      if (!/_left$/.test(l.k)) continue; const key = l.k.slice(0, -5), r = m(key + '_right'); if (!r) continue;
      const hi = Math.max(l.v, r.v), lo = Math.min(l.v, r.v); if (!hi || (hi - lo) / hi < .12) continue;
      const u = /^[°%]/.test(l.u || '') ? l.u : l.u ? ' ' + l.u : '';
      out.push([`${l.n.replace(/,? left$/i, '')}: ${l.v < r.v ? 'left' : 'right'} side is behind`, `Left ${l.v}${u}, right ${r.v}${u}. ${Object.entries(tip).find(([k]) => key.includes(k))?.[1] || 'Check whether the next scan shows the same gap.'}`]);
    }
    const sc = scan.m.filter(x => /^score_/.test(x.k)).sort((a, b) => a.v - b.v);
    if (sc.length > 1) out.push(['Where you have most room', `The machine scored you ${sc.map(x => `${x.v} for ${x.n.replace(/ score$/i, '').toLowerCase()}`).join(', ')}, out of 100. Compare these with your next scan more than with other people.`]);
    return out;
  },
  // kg per week by least squares over the last 28 days; needs 4 weigh-ins across 10+ days.
  weightSlope(list, today) {
    const p = list.filter(b => b.kg && Calc.daysBetween(b.date, today) <= 28).map(b => [Calc.daysBetween(today, b.date), b.kg]);
    if (p.length < 4 || Math.max(...p.map(a=>a[0])) - Math.min(...p.map(a=>a[0])) < 10) return null;
    const mx = p.reduce((s,a)=>s+a[0],0)/p.length, my = p.reduce((s,a)=>s+a[1],0)/p.length;
    return 7 * p.reduce((s,a)=>s+(a[0]-mx)*(a[1]-my),0) / p.reduce((s,a)=>s+(a[0]-mx)**2,0);
  },
  fold(s) { return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); },
  loadPack(text) { const raw = text.split('\n'); raw.shift(); if (!raw.at(-1)) raw.pop(); return {raw, low: raw.map(Calc.fold)}; },
  row(line) {
    const a = line.split('|'), n = i => Number(a[i]) || 0, extra = a[8] || '';
    const serv = extra.includes('=') ? extra.split(';').map(s => { const i = s.lastIndexOf('='); return {n:s.slice(0,i), g:Number(s.slice(i+1))}; }).filter(s => s.g > 0 && !/refuse|bone|skin|pits/i.test(s.n))
      : Number(extra) ? [{n:'1 serving', g:Number(extra)}] : [];
    return {id:a[0], name:a[1], brand:a[2], kcal:n(3), p:n(4), c:n(5), f:n(6), serv};
  },
  search(pack, q, max = 30) {
    const w = Calc.fold(q).split(/[^a-z0-9%]+/).filter(Boolean).map(t => t.length > 3 && t.endsWith('s') ? t.slice(0,-1) : t); if (!w.length) return [];
    const hit = [];
    for (let i = 0; i < pack.low.length; i++) {
      const l = pack.low[i]; let ok = true;
      for (const t of w) if (!l.includes(t)) { ok = false; break; }
      if (!ok) continue;
      const a = l.split('|'), text = a[1] + ' ' + a[2]; let score = 0;
      for (const t of w) { const at = text.indexOf(t); if (at < 0) { ok = false; break; } score += at === 0 ? 0 : /[^a-z0-9]/.test(text[at-1]) ? 1 : 4; if (!/^(e?s)?([^a-z0-9]|$)/.test(text.slice(at + t.length))) score += 1.5; }
      if (a[0][0] === 'c') { if (text.startsWith(w[0]) && /^(e?s)?,/.test(text.slice(w[0].length))) score -= 1; if (/\b(dried|dehydrated|powder|flour|babyfood|oil|substitute|glucose|dry|skin)\b/.test(text) && !w.some(t => /dr|powder|flour|baby|oil|skin/.test(t))) score += 2; }
      if (ok) hit.push([score * 40 + text.length + Math.min(i / 400, 60), i]);
      if (hit.length > 4000) break;
    }
    return hit.sort((a,b) => a[0]-b[0]).slice(0, max).map(h => Calc.row(pack.raw[h[1]]));
  },
  barcode(pack, code) {
    const c = String(code).replace(/\D/g, '').replace(/^0+/, ''); if (c.length < 6) return null;
    for (const l of pack.raw) { const i = l.indexOf('|'); if (l.slice(0, i).replace(/^0+/, '') === c) return Calc.row(l); }
    return null;
  },
  portion(food, g) { const r = v => Math.round(v * g / 10) / 10; return {name: food.brand && !Calc.fold(food.name).includes(Calc.fold(food.brand)) ? `${food.name} (${food.brand})` : food.name, g: Math.round(g), kcal: Math.round(food.kcal * g / 100), p: r(food.p), c: r(food.c), f: r(food.f), src:'database'}; }
};
if (typeof module !== 'undefined') module.exports = Calc;
