// ---------------------------------------------------------------------------
// vega-transitions (prototype)
//
// d3-style transitions for Vega specs. Add a `transition` block to any mark;
// `enter` says where items start and `update` says where they end up:
//
//   {
//     type: 'rect',
//     from: { data: 'table' },
//     key: 'category',                                   // optional: object constancy
//     encode: {
//       enter:  { y: { scale: 'yscale', value: 0 } },        // start
//       update: { y: { scale: 'yscale', field: 'amount' } }, // end
//     },
//     transition: {
//       duration: 750,                  // ms (default 500)
//       delay: 150,                         // optional fixed delay in ms (default 0)
//       stagger: {                          // optional visual-order delay per item
//         scale: 'xscale', field: 'category', interval: 80, by: 'domain',
//       },
//       // Or use delay: { signal: '...' } for an arbitrary Vega expression.
//       ease: 'cubicInOut',             // any Vega ease* function, minus the prefix
//       colorSpace: 'lab',              // rgb | hsl | lab | hcl | cubehelix (+ '-long')
//       channels: ['y'],                // default: channels present in both enter and update
//     },
//   }
//
// Usage:
//
//   const anim = transitions(spec);              // compile to plain Vega
//   const view = new vega.View(vega.parse(anim.spec), { ... });
//   anim.attach(view);                           // drives the clock
//   await view.runAsync();
//   anim.replay();                               // re-run enter -> update
//
// How it works: each transitioned channel in `update` is rewritten to call the
// `vt_tween` expression function, which keeps per-item tween state (start
// value, target, start time). When an item's target changes (new data, scale
// changes) it retargets from wherever the item currently is, like a d3
// transition. A `vt_tick` signal, bumped every animation frame while any tween
// is running, makes Vega re-run those encoders; the clock stops when idle.
//
// Not yet supported: exit transitions, conditional (array) encodings,
// gradients, and path/shape interpolation.
// ---------------------------------------------------------------------------
import * as vega from 'vega';
import { expressionFunction, isObject, isString, splitAccessPath, stringValue } from 'vega';

type ColorInterpolation = (value: number) => string;
type Interpolate = (colorSpace: string) => (from: string, to: string) => ColorInterpolation;

// Vega re-exports this runtime function, but its current declaration package does not expose it.
const interpolate = (vega as unknown as { interpolate: Interpolate }).interpolate;

const TICK = 'vt_tick';
const COLOR_CHANNELS = new Set(['fill', 'stroke']);
const COLOR_SPACES = new Set([
  'rgb', 'hsl', 'hsl-long', 'lab', 'hcl', 'hcl-long', 'cubehelix', 'cubehelix-long',
]);
const DEFAULTS = { duration: 500, delay: 0, ease: 'cubicInOut', colorSpace: 'rgb' };

const clock = () => (typeof performance !== 'undefined' ? performance : Date).now();
const nextFrame = typeof requestAnimationFrame !== 'undefined'
  ? requestAnimationFrame
  : (fn) => setTimeout(fn, 16);
const cancelFrame = typeof cancelAnimationFrame !== 'undefined' ? cancelAnimationFrame : clearTimeout;

const instances = new Map();
let nextId = 0;

// Expression functions are global, so one registration serves every instance;
// the first argument routes the call to the instance that compiled the spec.
expressionFunction('vt_tween', (instanceId, markId, channel, key, from, to, delay) => {
  const instance = instances.get(instanceId);
  return instance ? instance.tween(markId, channel, key, from, to, delay) : to;
});

expressionFunction('vt_stagger_delay', (value, interval) => {
  if (!Number.isFinite(value) || value < 0) return 0;
  const delay = value * interval;
  return Number.isFinite(delay) ? delay : 0;
});

export function transitions(spec) {
  return new Transitions(spec);
}

class Transitions {
  id: string;
  marks: Map<string, any>;
  state: Map<string, KeyStore>;
  view: any;
  frame: any;
  pending: boolean;
  animating: boolean;
  source: any;
  spec: any;

  constructor(spec) {
    this.id = `vt${nextId++}`;
    this.marks = new Map(); // markId -> { duration, ease, colorSpace, kinds: {channel: kind} }
    this.state = new Map(); // `${markId}/${channel}` -> per-item tween store
    this.view = null;
    this.frame = null;
    this.pending = false;
    this.animating = false;
    // Keep a stable, JSON-like source snapshot for debugging and inspection.
    // `compile` clones again before stripping the extension syntax.
    this.source = structuredClone(spec);
    this.spec = this.compile(this.source);
    instances.set(this.id, this);
  }

  attach(view) {
    this.view = view;
    if (this.pending) this.wake();
    return this;
  }

  // Forget all tween state so every item animates from its enter values again.
  replay() {
    this.state.clear();
    return this.view?.signal(TICK, clock()).runAsync();
  }

  destroy() {
    if (this.frame) cancelFrame(this.frame);
    instances.delete(this.id);
    this.view = null;
  }

  // -------------------------------------------------------------------------
  // Compile: authoring spec -> plain Vega spec
  // -------------------------------------------------------------------------
  compile(spec) {
    const out = structuredClone(spec);
    out.signals = [...(out.signals || []), { name: TICK, value: 0 }];
    this.compileMarks(out.marks || [], 'mark');
    return out;
  }

  compileMarks(marks, path) {
    marks.forEach((mark, i) => {
      if (mark.transition) this.compileMark(mark, mark.name || `${path}${i}`);
      if (mark.marks) this.compileMarks(mark.marks, `${mark.name || path + i}_`);
    });
  }

  compileMark(mark, markId) {
    const cfg = { ...DEFAULTS, ...mark.transition };
    delete mark.transition;

    const fail = (msg) => { throw new Error(`vega-transitions: mark "${markId}": ${msg}`); };
    const enter = mark.encode?.enter || {};
    const update = mark.encode?.update;
    if (!update) fail('a transition needs an `encode.update` block with the target values');

    const ease = resolveEase(cfg.ease) || fail(`unknown ease "${cfg.ease}"`);
    if (!COLOR_SPACES.has(cfg.colorSpace)) fail(`unknown colorSpace "${cfg.colorSpace}"`);
    if (!(cfg.duration >= 0)) fail('duration must be a non-negative number of milliseconds');

    const channels = cfg.channels || Object.keys(update).filter((ch) => ch in enter);
    if (!channels.length) fail('no channels to animate; list them in `channels` or set them in both enter and update');

    const keyExpr = mark.key ? fieldExpr(mark.key) : 'datum';
    const baseDelayExpr = cfg.delay?.signal != null ? `(${cfg.delay.signal})`
      : typeof cfg.delay === 'number' ? String(cfg.delay)
      : fail('delay must be a number or { signal }');
    let delayExpr = baseDelayExpr;

    if (cfg.stagger != null) {
      const { scale, field, interval, by = 'domain' } = cfg.stagger;
      if (!isString(scale) || !isString(field)) {
        fail('stagger needs string `scale` and `field` properties');
      }
      if (!(Number.isFinite(interval) && interval >= 0)) {
        fail('stagger `interval` must be a non-negative number of milliseconds');
      }

      if (by !== 'domain' && by !== 'range' && by !== 'value') {
        fail('stagger `by` must be "domain", "range", or "value"');
      }

      const scaleName = quote(scale);
      const input = fieldExpr(field);
      const output = `scale(${scaleName}, ${input})`;
      const position = by === 'range' ? `indexof(range(${scaleName}), ${output})` : output;
      const staggerExpr = by === 'domain'
        ? `indexof(domain(${scaleName}), ${input}) * ${interval}`
        : `vt_stagger_delay(${position}, ${interval})`;
      delayExpr = `(${baseDelayExpr}) + (${staggerExpr})`;
    }

    const kinds = {};
    for (const ch of channels) {
      if (!(ch in update)) fail(`channel "${ch}" has no target value in encode.update`);
      kinds[ch] = COLOR_CHANNELS.has(ch) ? 'color' : ch === 'text' ? 'text' : 'number';

      const from = ch in enter ? refExpr(enter[ch], fail) : 'null';
      const to = refExpr(update[ch], fail);
      const args = [quote(this.id), quote(markId), quote(ch), keyExpr, from, to, delayExpr, TICK];
      update[ch] = { signal: `vt_tween(${args.join(', ')})` };
    }

    this.marks.set(markId, { duration: cfg.duration, ease, colorSpace: cfg.colorSpace, kinds });
  }

  // -------------------------------------------------------------------------
  // Runtime: called by Vega for every item, on every pulse that re-encodes it
  // -------------------------------------------------------------------------
  tween(markId, channel, key, from, to, delay) {
    const mark = this.marks.get(markId);
    const store = this.store(markId, channel);
    const now = clock();
    let tw = store.get(key);

    if (!tw) {
      tw = { from: from ?? to, to, start: now, delay: +delay || 0 };
      store.set(key, tw);
      this.wake();
    } else if (tw.to !== to) {
      // Retarget from the current (possibly mid-flight) value, like d3's interrupt.
      Object.assign(tw, { from: this.valueAt(mark, channel, tw, now), to, start: now, delay: +delay || 0 });
      this.wake();
    }
    return this.valueAt(mark, channel, tw, now);
  }

  valueAt(mark, channel, tw, now) {
    const p = mark.duration > 0 ? (now - tw.start - tw.delay) / mark.duration : 1;
    if (p < 1) this.animating = true;
    const t = mark.ease(Math.min(1, Math.max(0, p)));
    return mix(mark.kinds[channel], mark.colorSpace, tw.from, tw.to, t);
  }

  store(markId, channel) {
    const id = `${markId}/${channel}`;
    let s = this.state.get(id);
    if (!s) this.state.set(id, (s = new KeyStore()));
    return s;
  }

  wake() {
    if (!this.view) { this.pending = true; return; }
    if (this.frame) return;
    this.frame = nextFrame(async () => {
      this.frame = null;
      this.animating = false;
      await this.view.signal(TICK, clock()).runAsync();
      if (this.animating) this.wake();
    });
  }
}

// Items are keyed by the mark's `key` field when present (so a removed and
// re-inserted datum keeps its tween), otherwise by datum object identity.
class KeyStore {
  objects: WeakMap<object, any>;
  values: Map<any, any>;

  constructor() { this.objects = new WeakMap(); this.values = new Map(); }
  map(key) { return isObject(key) ? this.objects : this.values; }
  get(key) { return this.map(key).get(key); }
  set(key, v) { this.map(key).set(key, v); }
}

// ---------------------------------------------------------------------------
// Interpolation
// ---------------------------------------------------------------------------
const colorCache = new Map();

function mix(kind, space, a, b, t) {
  if (t >= 1 || a === b) return b;
  if (kind === 'color' && isString(a) && isString(b)) {
    const id = `${space}|${a}|${b}`;
    let f = colorCache.get(id);
    if (!f) colorCache.set(id, (f = interpolate(space)(a, b)));
    return f(t);
  }
  if (Number.isFinite(a) && Number.isFinite(b)) {
    const v = a + (b - a) * t;
    return kind === 'text' ? Math.round(v) : v;
  }
  return t > 0 ? b : a; // not interpolable (e.g. strings): snap once the tween starts
}

function resolveEase(name) {
  const fn = name.startsWith('ease') ? name : `ease${name[0].toUpperCase()}${name.slice(1)}`;
  return expressionFunction(fn);
}

// ---------------------------------------------------------------------------
// Value refs -> expressions. Mirrors vega-parser's encode/entry.js so that an
// animated channel ends exactly where the static encoding would have put it.
// ---------------------------------------------------------------------------
function refExpr(enc, fail) {
  if (Array.isArray(enc)) fail('conditional (array) encodings are not supported yet');
  if (enc.gradient != null || enc.color != null) fail('gradient and color-component refs are not supported yet');

  let v = enc.signal ? `(${enc.signal})`
    : enc.field != null ? fieldExpr(enc.field)
    : enc.value !== undefined ? quote(enc.value)
    : undefined;

  if (enc.scale != null) v = scaleExpr(enc, v, fail);
  if (v === undefined) v = 'null';
  if (enc.exponent != null) v = `pow(${v},${propExpr(enc.exponent, fail)})`;
  if (enc.mult != null) v += `*${propExpr(enc.mult, fail)}`;
  if (enc.offset != null) v += `+${propExpr(enc.offset, fail)}`;
  if (enc.round) v = `round(${v})`;
  return `(${v})`;
}

function scaleExpr(enc, v, fail) {
  const s = isString(enc.scale) ? quote(enc.scale)
    : enc.scale.signal ? `(${enc.scale.signal})`
    : fieldExpr(enc.scale);

  if (enc.range != null) return `lerp(range(${s}), ${+enc.range})`;
  if (enc.extra) fail('`extra` band refs are not supported');
  if (v !== undefined) v = `scale(${s}, ${v})`;
  if (enc.band) {
    v = (v ? v + '+' : '') + `bandwidth(${s})` + (+enc.band === 1 ? '' : '*' + propExpr(enc.band, fail));
  }
  return v ?? '0';
}

// Like vega's stringValue, but single-quotes strings so the compiled spec
// reads cleanly as JSON (no \" escapes).
function quote(v) {
  if (!isString(v)) return stringValue(v);
  return `'${JSON.stringify(v).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`;
}

function propExpr(p, fail) {
  return isObject(p) ? refExpr(p, fail) : p;
}

function fieldExpr(ref) {
  return resolveField(isObject(ref) ? ref : { datum: ref });
}

function resolveField(ref) {
  let object, field;
  if (ref.signal) {
    object = 'datum';
    field = ref.signal;
  } else if (ref.group || ref.parent) {
    let level = Math.max(1, ref.level || 1);
    object = 'item';
    while (level-- > 0) object += '.mark.group';
    if (ref.parent) {
      field = ref.parent;
      object += '.datum';
    } else {
      field = ref.group;
    }
  } else {
    object = 'datum';
    field = ref.datum;
  }
  if (!ref.signal) {
    field = isString(field) ? splitAccessPath(field).map(quote).join('][') : resolveField(field);
  }
  return `${object}[${field}]`;
}
