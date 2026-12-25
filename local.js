// Lets Recomp run on its own address: keeps the log in the phone's own database and reads notes with the owner's API key: Google's Gemini by default, or Claude if the key is one of Claude's.
// It offers the same small interface the app gets from Claude, so app.js is identical in both places.
(() => {
const root = document.documentElement, home = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
// iOS can lay a home-screen page out a status bar shorter than the screen, so take the screen's own height (as in Condor Music).
function fit() {
  if (!home || !matchMedia('(pointer:coarse)').matches) return;
  const up = innerHeight >= innerWidth, h = (up ? Math.max : Math.min)(screen.width, screen.height);
  if (h > 300) { root.style.setProperty('--fitH', h + 'px'); root.classList.add('fit'); }
}
fit(); addEventListener('resize', fit); addEventListener('orientationchange', () => setTimeout(fit, 300));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
navigator.storage?.persist?.();

// Storage: one IndexedDB table, path -> data.
const wrap = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const opened = new Promise((ok, no) => { const r = indexedDB.open('recomp', 1); r.onupgradeneeded = () => r.result.createObjectStore('docs'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const docs = new Map(), subs = new Set();
const loaded = opened.then(async d => { const s = d.transaction('docs').objectStore('docs'), [k, v] = await Promise.all([wrap(s.getAllKeys()), wrap(s.getAll())]); k.forEach((x, i) => docs.set(x, v[i])); });
async function write(list) { // [path, data or undefined], all or nothing
  await loaded; const t = (await opened).transaction('docs', 'readwrite'), s = t.objectStore('docs');
  for (const [p, d] of list) d === undefined ? s.delete(p) : s.put(d, p);
  await new Promise((ok, no) => { t.oncomplete = ok; t.onabort = t.onerror = () => no(Object.assign(new Error('not saved'), {code:t.error?.name === 'QuotaExceededError' ? 'quota_exceeded' : 'failed'})); });
  for (const [p, d] of list) d === undefined ? docs.delete(p) : docs.set(p, d);
  subs.forEach(f => f());
}
const watch = (make, next, fail) => { const f = () => next(make()); subs.add(f); loaded.then(f, e => fail?.(e)); return () => subs.delete(f); };
const metadata = {fromCache:false}, snap = p => ({id:p.split('/').pop(), exists:docs.has(p), data:() => docs.get(p), metadata});
const doc = p => ({set:d => write([[p, d]]), delete:() => write([[p]]), onSnapshot:(n, e) => watch(() => snap(p), n, e)});
const query = (c, from, order, max) => ({
  where:(k, op, v) => { if (op !== '>=') throw new Error(op); return query(c, [k, v], order, max); }, orderBy:(k, dir) => query(c, from, [k, dir === 'desc' ? -1 : 1], max), limit:n => query(c, from, order, n),
  onSnapshot:(n, e) => watch(() => { let l = [...docs].filter(([p, d]) => p.startsWith(c + '/') && (!from || d[from[0]] >= from[1])); if (order) l.sort((a, b) => { const x = a[1][order[0]], y = b[1][order[0]]; return x < y ? -order[1] : x > y ? order[1] : 0; }); return {docs:l.slice(0, max).map(([p]) => snap(p)), metadata}; }, n, e)
});
const db = {doc, collection:c => query(c, null, null, Infinity)};

// Reading photos, notes and recordings
const KEY = 'recomp-key', key = () => localStorage.getItem(KEY), claude = () => /^sk-ant-/.test(key() || ''), oops = code => Object.assign(new Error(code), {code});
async function shrink(file) {
  let bmp; try { bmp = await createImageBitmap(file); } catch { throw oops('image_rejected'); }
  const k = Math.min(1, 1568 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  return c.toDataURL('image/jpeg', .85).split(',')[1];
}
// Phones record in different formats, so send plain 16 kHz mono WAV, which Gemini lists as supported.
async function wav(blob) {
  let a; try { a = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await blob.arrayBuffer()); } catch { throw oops('audio_rejected'); }
  const x = a.getChannelData(0), v = new DataView(new ArrayBuffer(44 + x.length * 2)), put = (at, t) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0))); let peak = 0;
  put(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); put(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); put(36, 'data'); v.setUint32(40, x.length * 2, true);
  for (let i = 0; i < x.length; i++) { const s = Math.max(-1, Math.min(1, x[i])); peak = Math.max(peak, Math.abs(s)); v.setInt16(44 + i * 2, s * 32767, true); }
  if (peak < .005) throw oops('silent');
  return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(new Blob([v])); });
}
const parse = t => { try { return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); } catch { throw oops('failed'); } };
// Each model has its own free limit, so the lighter one steps in when the first is used up or busy.
async function gemini(prompt, images, audio, signal) {
  const part = (mimeType, data) => ({inlineData:{mimeType, data}});
  const body = JSON.stringify({contents:[{role:'user', parts:[...images.map(d => part('image/jpeg', d)), ...(audio ? [part('audio/wav', audio)] : []), {text:prompt}]}], generationConfig:{responseMimeType:'application/json'}});
  let why = 'busy';
  for (const model of ['gemini-3.8-flash', 'gemini-3.5-flash-lite']) {
    const c = new AbortController(), stop = () => c.abort(), t = setTimeout(stop, 90000); signal?.addEventListener('abort', stop); let r, j;
    try { r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {method:'POST', headers:{'content-type':'application/json', 'x-goog-api-key':key()}, body, signal:c.signal}); j = await r.json(); }
    catch { if (signal?.aborted) throw oops('cancelled'); if (!navigator.onLine) throw oops('offline'); why = 'busy'; continue; }
    finally { clearTimeout(t); signal?.removeEventListener('abort', stop); }
    if (r.ok) {
      const a = j.candidates?.[0], text = (a?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
      if (j.promptFeedback?.blockReason || !text && a?.finishReason && a.finishReason !== 'STOP') throw oops('refused');
      return parse(text);
    }
    const m = JSON.stringify(j?.error || '');
    if (/location is not supported/i.test(m)) throw oops('region');
    if (r.status === 401 || r.status === 403 || /API_KEY_INVALID|API key/i.test(m)) throw oops('bad_key');
    if (r.status === 429) why = 'daily_limit'; else if (r.status === 404 || r.status >= 500) why = why === 'daily_limit' ? why : 'busy'; else throw oops('failed');
  }
  throw oops(why);
}
const sample = {
  limits:async () => ({images:{maxCount:5, mediaTypes:['image/jpeg', 'image/png', 'image/webp']}}),
  async json(prompt, {images = [], audio, signal} = {}) {
    if (!key()) throw oops('no_key'); if (!navigator.onLine) throw oops('offline');
    const pics = await Promise.all(images.map(shrink));
    if (!claude()) return gemini(prompt, pics, audio && await wav(audio), signal);
    const {default:Anthropic} = await import('./vendor/anthropic.js'), client = new Anthropic({apiKey:key(), dangerouslyAllowBrowser:true});
    let r;
    try {
      r = await client.beta.messages.create({model:'claude-opus-5-6', max_tokens:16000, output_config:{effort:'low'}, betas:['server-side-fallback-2026-07-01'], fallbacks:'default',
        messages:[{role:'user', content:[...pics.map(data => ({type:'image', source:{type:'base64', media_type:'image/jpeg', data}})), {type:'text', text:prompt}]}]}, {signal, timeout:120000});
    } catch (e) {
      if (e.code) throw e;
      if (e instanceof Anthropic.APIUserAbortError) throw oops('cancelled');
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw oops('bad_key');
      if (e instanceof Anthropic.RateLimitError) throw oops('rate_limited');
      if (e instanceof Anthropic.APIError && (e.status === 402 || /credit balance/i.test(e.message))) throw oops('no_credit');
      throw oops('failed');
    }
    if (r.stop_reason === 'refusal') throw oops('refused');
    return parse(r.content.filter(b => b.type === 'text').map(b => b.text).join(''));
  }
};
const downloads = {async save({filename, data}) {
  const file = new File([data], filename, {type:'application/json'});
  if (navigator.canShare?.({files:[file]})) { try { await navigator.share({files:[file]}); } catch (e) { if (e.name !== 'AbortError') throw e; } return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}};

window.recompOwn = {
  hasKey:() => !!key(), records:() => !!key() && !claude(), setKey:k => localStorage.setItem(KEY, k),
  async restore(b) {
    const list = [];
    for (const c of ['meals', 'workouts', 'body', 'habits', 'foods']) for (const {id, ...d} of Array.isArray(b?.[c]) ? b[c] : []) if (/^[\w-]{1,80}$/.test(id || '')) list.push([`${c}/${id}`, d]);
    if (!list.length && !b?.settings) throw new Error('empty');
    if (b.settings) list.push(['settings/main', b.settings]);
    await write(list);
  }
};
window.claude = {use:async n => ({db, sample, downloads})[n] ?? null};

// On an iPhone, Safari and the home-screen app keep separate storage, so ask for the install before anything is logged.
if (/iPhone|iPad/.test(navigator.userAgent) && !home) {
  window.claude = {hot:{ready() {}}};
  document.addEventListener('DOMContentLoaded', () => { document.getElementById('tabs').hidden = true; const v = document.getElementById('view'); v.innerHTML = '<div class="install"><img src="icon.svg" alt="" width="96" height="96"><h1>Put Recomp on your home screen</h1><ol><li>Tap the Share button in Safari.</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open Recomp from its icon.</li></ol><p class="soft">Your log lives in the installed app, not in this Safari page.</p></div>'; });
}
})();
