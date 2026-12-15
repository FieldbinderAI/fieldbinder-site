// SITE-TRIAL-CONV-1 trial CTA handler tests. Run:  node --test scripts/test-trial-cta.mjs
// Extracts the handler from index.html, checks pricing.html carries the byte-identical copy, and runs it in node:vm
// against a minimal fake DOM per user agent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
const MARK = '/* SITE-TRIAL-CONV-1: one handler for every trial CTA';
function extract(html) {
  const at = html.indexOf(MARK);
  assert.ok(at > 0, 'handler present');
  const start = html.lastIndexOf('<script>', at);
  const end = html.indexOf('</script>', at);
  return html.slice(start + 8, end);
}
const index = read('index.html');
const pricing = read('pricing.html');
const code = extract(index);
const IOS = 'https://apps.apple.com/us/app/fieldbinder-ai/id6792522520';
const AND = 'https://play.google.com/store/apps/details?id=ai.fieldbinder.app';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPADOS = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function run({ ua, touch = 0, gtag = false, times = 1, qr = null }) {
  const anchors = ['header', 'hero', 'final'].map((p) => ({ href: '#download', target: '', rel: '', dataset: p, getAttribute: () => p }));
  anchors.forEach((a) => { a.closest = (sel) => (sel === 'a[data-trial]' ? a : null); });
  const listeners = [];
  const dispatched = [];
  const gtagCalls = [];
  // qr: null = no QR block on the page; otherwise { top, bottom, shown } in viewport px (innerHeight 800).
  const hint = { textContent: '' };
  const classes = new Set();
  const qrEl = qr && {
    getClientRects: () => (qr.shown === false ? [] : [{}]),
    getBoundingClientRect: () => ({ top: qr.top, bottom: qr.bottom }),
    querySelector: (sel) => (sel === '.qr-hint' ? hint : null),
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
    offsetWidth: 112,
  };
  const timers = [];
  const document = {
    querySelector: (sel) => (sel === '#download .qr-block' ? qrEl : null),
    documentElement: { clientHeight: 800 },
    querySelectorAll: (sel) => (sel === 'a[data-trial]' ? anchors : []),
    addEventListener: (type, fn) => listeners.push({ type, fn }),
    dispatchEvent: (ev) => { dispatched.push(ev.detail); return true; },
  };
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }
  const sandbox = {
    document, navigator: { userAgent: ua, maxTouchPoints: touch }, CustomEvent, innerHeight: 800,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: () => {},
  };
  if (gtag) sandbox.gtag = (...a) => gtagCalls.push(a);
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  for (let i = 0; i < times; i++) vm.runInContext(code, ctx);
  const prevented = [];
  const click = (i) => listeners.filter((l) => l.type === 'click').forEach((l) => l.fn({ target: anchors[i], preventDefault: () => prevented.push(i) }));
  const flush = () => { while (timers.length) timers.shift().fn(); };
  return { anchors, listeners, dispatched, gtagCalls, click, prevented, hint, classes, timers, flush };
}

test('pricing.html carries the byte-identical handler', () => {
  assert.equal(extract(pricing), code);
});

test('iPhone and iPadOS (desktop UA + touch) go to the App Store URL the badges use', () => {
  for (const [ua, touch] of [[IPHONE, 5], [IPADOS, 5]]) {
    const r = run({ ua, touch });
    for (const a of r.anchors) { assert.equal(a.href, IOS); assert.equal(a.target, '_blank'); assert.equal(a.rel, 'noopener'); }
  }
  assert.ok(index.includes(`href="${IOS}"`), 'the badge uses the same App Store URL');
});

test('Android goes to the Google Play URL the badges use', () => {
  const r = run({ ua: ANDROID, touch: 5 });
  for (const a of r.anchors) assert.equal(a.href, AND);
  assert.ok(index.includes(`href="${AND}"`), 'the badge uses the same Play URL');
});

test('desktop (and a Mac without touch) keeps #download', () => {
  for (const ua of [DESKTOP, IPADOS]) {
    const r = run({ ua, touch: 0 });
    for (const a of r.anchors) { assert.equal(a.href, '#download'); assert.equal(a.target, ''); }
  }
});

test('one click = one cta_trial_<placement>; gtag mirrored only when present', () => {
  const r = run({ ua: DESKTOP });
  r.click(1);
  assert.deepEqual(r.dispatched, ['cta_trial_hero']);
  assert.deepEqual(r.gtagCalls, []);
  const g = run({ ua: DESKTOP, gtag: true });
  g.click(2);
  assert.deepEqual(g.dispatched, ['cta_trial_final']);
  assert.deepEqual(g.gtagCalls, [['event', 'cta_trial_final']]);
});

test('running the handler twice binds once (no double event)', () => {
  const r = run({ ua: DESKTOP, gtag: true, times: 2 });
  assert.equal(r.listeners.filter((l) => l.type === 'click').length, 1);
  r.click(0);
  assert.deepEqual(r.dispatched, ['cta_trial_header']);
  assert.equal(r.gtagCalls.length, 1);
});

test('every data-trial placement on both pages is one of the five server names', () => {
  const names = new Set(['header', 'hero', 'mid', 'pricing', 'final']);
  for (const html of [index, pricing]) {
    const found = [...html.matchAll(/<a [^>]*data-trial="([^"]*)"/g)].map((m) => m[1]);
    assert.ok(found.length > 0);
    for (const p of found) assert.ok(names.has(p), p);
  }
  // every trial CTA's no-JS href is #download
  for (const html of [index, pricing]) {
    for (const m of html.matchAll(/<a [^>]*data-trial="[^"]*"[^>]*>/g)) assert.match(m[0], /href="#download"/);
  }
});

// SITE-TRIAL-CONV-1b: desktop click while the QR is already fully on screen -> highlight + hint instead of a no-op scroll.
const HINT = 'Scan with your phone camera to start your trial.';
test('desktop, QR fully on screen: click is cancelled, QR outlined ~2 s, hint shown; tracking unchanged', () => {
  const r = run({ ua: DESKTOP, gtag: true, qr: { top: 500, bottom: 620 } });
  r.click(2);
  assert.deepEqual(r.prevented, [2]);
  assert.deepEqual(r.dispatched, ['cta_trial_final']);
  assert.deepEqual(r.gtagCalls, [['event', 'cta_trial_final']]);
  assert.ok(r.classes.has('qr-nudge'));
  assert.equal(r.hint.textContent, '');
  assert.ok(r.timers.some((t) => t.ms === 2000), 'outline removed after 2 s');
  r.flush();
  assert.equal(r.hint.textContent, HINT);
  assert.ok(!r.classes.has('qr-nudge'));
});
test('desktop, QR off screen, partly off screen, hidden or absent: the #download scroll stands', () => {
  for (const qr of [{ top: 900, bottom: 1020 }, { top: 740, bottom: 860 }, { top: -40, bottom: 80 }, { top: 500, bottom: 620, shown: false }, null]) {
    const r = run({ ua: DESKTOP, qr });
    r.click(1);
    assert.deepEqual(r.prevented, [], JSON.stringify(qr));
    assert.deepEqual(r.dispatched, ['cta_trial_hero']);
    assert.equal(r.classes.size, 0);
    assert.equal(r.hint.textContent, '');
  }
});
test('iPhone and Android with the QR on screen: store link untouched, no highlight', () => {
  for (const [ua, touch, url] of [[IPHONE, 5, IOS], [ANDROID, 5, AND]]) {
    const r = run({ ua, touch, qr: { top: 500, bottom: 620 } });
    r.click(2);
    assert.deepEqual(r.prevented, []);
    assert.equal(r.anchors[2].href, url);
    assert.equal(r.classes.size, 0);
    assert.deepEqual(r.dispatched, ['cta_trial_final']);
  }
});
test('both pages carry the polite hint region inside the #download QR block', () => {
  for (const html of [index, pricing]) {
    const sec = html.slice(html.indexOf('id="download"'));
    assert.match(sec, /<div class="qr-block">[\s\S]*?<p class="qr-hint" role="status" aria-live="polite"><\/p>/);
  }
});
