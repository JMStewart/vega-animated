# Vega / Vega-Lite Transitions — Findings, Recommendations, and Implementation Plan

This document is the hand-off for implementing d3-style animated transitions on top of Vega and
Vega-Lite in this repo. It records what has been built so far, what was verified about Vega and
Vega-Lite internals, the design decisions made (and why), and a phased plan with acceptance
criteria.

> **Packaging update:** the publishable ESM package and original Vite demo live in the pnpm workspace
> at `packages/vega-animated/`. Paths for the existing library and demo below are relative to that package.
> This document's remaining implementation phases still describe the transition engine work.

Read the "Current state" and "Verified facts" sections before changing anything; several
non-obvious Vega behaviors are load-bearing.

---

## 1. Goals

1. **Explicit transitions for Vega** — authors describe start values (`enter`), end values
   (`update`), and timing (`transition`), similar to d3 transitions. *(Prototype done.)*
2. **Explicit transitions for Vega-Lite** — the same capability, expressed in Vega-Lite vocabulary.
3. **Default animations for Vega-Lite** — any unmodified Vega-Lite spec animates sensibly for its
   mark type, opt-in at render time; explicit transitions (goal 2) override defaults.
4. Maintainability: never fork Vega or Vega-Lite; all runtime animation logic lives in one place.

Non-goals for now: Vega-Lite's upstream keyframe animation (`time` channel) support and
convenience wrappers around the Vega View or vega-embed APIs.

---

## 2. Current state of the repo

ESM library package and Vite demo, managed with pnpm. The test harness is planned in Phase 0.

```
package.json            publishable ESM metadata; Vega is a peer dependency
src/index.ts            public library entry point
src/vega-transitions.ts transitions processor (prototype)
scripts/build-library.mjs bundles the library into dist/
demo/                   original Vite comparison page and its three example rows
```

Commands: `pnpm dev`, `pnpm build:lib`, `pnpm build:demo`, `pnpm build`, `pnpm preview`.

### 2.1 The page (`demo/index.html`, `demo/src/main.ts`)

Three rows, each a `.chart-section` grid (460px chart pane, flexible spec pane; stacks below
1000px):

| Row | Spec | Rendered with | Spec tabs |
|---|---|---|---|
| Vega | `vegaSpec` | `new vega.View(vega.parse(...))`, canvas, `hover: true` | Vega spec |
| Vega-Lite | `vegaLiteSpec` (hover/click `params`, conditional color/opacity) | `vega-embed`, `renderer: 'canvas'` (embed 7 defaults to SVG) | Vega-Lite spec / Compiled Vega |
| Animated Vega | `animatedSpec` (bars + labels with `transition` blocks) | `transitions(spec)` → `vega.View` → `anim.attach(view)` | Authoring spec / Compiled Vega |

The spec viewer (`showSpecs(containerId, tabs)`, `formatSpec`, `highlightJson`) pretty-prints JSON,
collapses small flat objects/arrays onto one line (≤ 90 chars), and highlights syntax. Specs are
rendered once at init (not refreshed after Randomize).

The animated row has **Randomize** (`changeset().modify(...)` on every `amount`) and **Replay**
(`anim.replay()`). The user has tuned its durations to 500 ms — keep their values.

Known pre-existing quirk, not caused by this work: in the Vega-Lite row every bar is coral before
anything is clicked, because the `clicked` condition lacks `empty: false` (an empty selection
matches everything). Left as-is intentionally; don't "fix" without asking.

### 2.2 The processor (`src/vega-transitions.ts`)

**Authoring syntax** — a `transition` property on any mark (stripped before Vega sees it):

```js
{
  type: 'rect', name: 'bars', from: { data: 'table' },
  key: 'category',                                     // optional, Vega's own mark key
  encode: {
    enter:  { y: { scale: 'yscale', value: 0 },  y2: { scale: 'yscale', value: 0 }, fill: { value: '#d0d7de' } },
    update: { y: { scale: 'yscale', field: 'amount' }, y2: { scale: 'yscale', value: 0 }, fill: { value: 'steelblue' } },
  },
  transition: {
    duration: 500,                        // ms, default 500
    delay: 120,                           // fixed delay in ms, default 0
    stagger: {                            // optional delay in scale-domain order
      scale: 'xscale', field: 'category', interval: 80
    },
    // Or use delay: { signal: '...' } for an arbitrary Vega expression.
    ease: 'cubicOut',                     // Vega ease* name without prefix, default 'cubicInOut'
    colorSpace: 'lab',                    // rgb|hsl|hsl-long|lab|hcl|hcl-long|cubehelix|cubehelix-long
    channels: ['y', 'fill'],              // default: channels present in both enter and update
  },
}
```

**API**:

```js
const anim = transitions(spec);   // compiles; anim.spec is plain Vega
const view = new vega.View(vega.parse(anim.spec), {...});
anim.attach(view);                 // must be before the first runAsync
await view.runAsync();
anim.replay();                     // forget tween state, re-run enter -> update
anim.destroy();
```

**How it works**:

- `compile()` deep-clones the spec (`structuredClone`), adds a `vt_tick` signal, walks marks
  recursively (including group children), and for each transitioned channel replaces the `update`
  entry with
  `{signal: "vt_tween('<instanceId>', '<markId>', '<channel>', <keyExpr>, <fromExpr>, <toExpr>, <delayExpr>, vt_tick)"}`.
  `fromExpr`/`toExpr` come from `refExpr()`, a mirror of vega-parser's `encode/entry.js`
  (signal/field/value, scale incl. `band`/`range`, `exponent`, `mult`, `offset`, `round`,
  group/parent field refs). Generated strings are single-quoted (`quote()`) so the compiled spec
  reads cleanly as JSON.
- `vt_tween` is a global expression function (registered once at module import) that routes to the
  owning `Transitions` instance. Per item (keyed by `datum[mark.key]` if `key` is set, else by datum
  object identity via `WeakMap`) and per channel it stores `{from, to, start, delay}`. On first sight
  it starts a tween from the enter value (or snaps if there is none); when the target changes it
  **retargets from the current interpolated value** (d3-style interrupt).
- Interpolation (`mix`): `fill`/`stroke` via `vega.interpolate(colorSpace)` (cached); `text`
  numerically with rounding; other numbers linearly; anything else snaps once the tween starts.
- Clock: `wake()` schedules `requestAnimationFrame` (setTimeout fallback in Node). Each frame sets
  `vt_tick` and runs the view; if any `vt_tween` call reported progress < 1, it schedules another
  frame, otherwise the clock stops.
- Errors are thrown with a `vega-transitions: mark "<id>": ...` prefix for unknown ease/colorSpace,
  missing `update`, channels without targets, bad delay, conditional (array) encodings, gradients.

**Known limitations of the prototype**:

1. Conditional (array/production-rule) encodings are rejected — **blocks Vega-Lite**.
2. No exit transitions; removed items vanish immediately.
3. Axes/gridlines don't animate; on rescale they jump while marks tween.
4. During an animation, every frame re-runs `update`, which overwrites the `hover` encode set's
   fill on a hovered item until the animation ends.
5. Rects need `y2` (or `x2`) repeated in `update` (see 3.1); the processor doesn't warn.
6. No path/shape morphing, no gradients.
7. All transitioned encoders re-run on every frame for every item — fine for hundreds to low
   thousands of items, not beyond.
8. No `prefers-reduced-motion` handling.
9. No automated tests; verification so far was ad-hoc Node scripts and Playwright screenshots.

---

## 3. Verified facts (load-bearing)

Everything here was checked against the installed versions (Vega 6.4.0, vega-embed 7.3.0,
Vega-Lite 6.5.0) unless noted.

### 3.1 Vega

- **Vega has no native transition feature.** Vega 2 had `view.update({duration, ease})`; it was
  removed in the Vega 3 rewrite. What exists are building blocks.
- **Vega 6.4 built-ins**: `ease*` functions (`easeLinear`, `easeCubicInOut`, `easeElasticOut`, …
  all d3-ease variants) and `interpolateLinear(array, t)` are in the expression language; `lerp`
  and `now()` too. `vega.expressionFunction('easeCubicInOut')` returns the JS function (used by
  the processor to resolve `ease`).
- **`vega.interpolate(space)`** (re-exported from vega-scale, wraps d3-interpolate) works for rgb,
  hsl, hsl-long, lab, hcl, hcl-long, cubehelix(-long). Unknown names throw a cryptic
  `... is not a function`, hence the processor's validation. d3-interpolate 3.0.1 is already a
  transitive dependency; import it directly (as a direct dep) only if needed for
  `interpolateString` etc.
- Continuous scales with `interpolate: 'hcl'` etc. also interpolate colors natively
  (`scale('fade', 0.5)`), but only for constant endpoints.
- **Rect height is derived from `y`/`y2` within each encode set.** An `update` set with `y` but no
  `y2` yields `height: 0` (this broke the first demo attempt). Same for `x`/`x2`/`width`. A static
  spec built that way breaks identically — it's Vega semantics, not a processor bug.
- **A signal referenced in an encoder re-runs that encoder for every item** when the signal
  changes (verified: 2 items → 2 calls per tick). This is the clock mechanism.
- **Hover**: with `hover: true`, mouseout re-applies the `update` set, so `vt_tween` is called with
  an unchanged target and returns the settled value. Verified working after animations settle.
- `expressionFunction` registrations are **global** and must happen **before `vega.parse`**.
- Mark `key` is a Vega feature (data join by field) and the processor uses it for object constancy.
- `changeset().modify(predicate, field, valueFn)` mutates tuples in place → existing items retarget.
- Vega 6 is ESM-only. Vega 6.1+ ships its JSON schema as `vega/vega-schema.json` (useful for an
  extended schema). Vega 6.4 added a `container:resize` event source.
- Timer event streams (`{"events": {"type": "timer", "throttle": 16}}`) exist and could drive a
  clock inside the spec, but they never stop ticking; the processor uses an external rAF clock that
  stops when idle instead.
- vega-parser's value-ref compiler (`encode/entry.js`) is internal; `refExpr()` mirrors it using
  public expression functions (`scale`, `bandwidth`, `range`, `lerp`). Precedence of
  `mult`/`offset` is mirrored literally so animated end states equal static ones (verified equal).

### 3.2 Vega-Lite

- **Vega-Lite 6.5 has no usable transition/animation feature.** Its schema includes a `time`
  encoding channel (the start of upstreaming *Animated Vega-Lite*, Zong et al.), but the compiler
  work is not released: compiling a spec with `time` produces marks reading from `data_0_curr`,
  which doesn't exist, and Vega fails with `Undefined data set name: "data_0_curr"`.
- The upstream work is an open PR stack (as of 2026-08): #9909 (time encoding → animation param),
  #9910 (linear time scales), #9911 (`time.rescale`), #9914 (`time.key` keyframe interpolation),
  #9915 (layer/concat), #9917 (facets), #9535 (docs). Its model is **data-driven keyframes** (play
  through a field like `year`), complementary to our **state transitions** (enter → update, data
  changes). Do not reuse its vocabulary (`time`, `key` inside `time`, `rescale`).
- **`transition` is not used anywhere in the Vega-Lite 6.5 schema** — safe property name.
- **Top-level `usermeta` passes through** `vl.compile` unchanged.
- **Mark naming**: single unit → `marks`; named unit `"bars"` → `bars_marks` (and scales become
  `bars_y`); layers → `layer_0_marks`, `layer_1_marks`.
- **The `key` encoding channel compiles to Vega mark `key`.**
- Vega-Lite puts **all encodings in `update`**; there is no `enter` set in compiled output.
- **Selection-driven encodings compile to conditional arrays**, e.g.
  `fill: [{test: "length(data(\"hovered_store\")) && vlSelectionIdTest(...)", value: "coral"}, {value: "steelblue"}]`.
  Every interactive Vega-Lite chart produces these.
- Stacked bar `y` compiles to `y: {scale:'y', field:'amount_end'}`, `y2: {scale:'y', field:'amount_start'}`.
- **Shadow compile (key technique, see 5.3) verified**:
  - Bar with `y: {datum: 0, type: 'quantitative'}`, `color: {value: '#d0d7de'}` compiles to
    `y: {scale:'y', value:0}`, `y2: {scale:'y', value:0}`, `fill: {value:'#d0d7de'}` — exactly the
    needed enter values, on the real chart's scale names.
  - Layered bar+text: mark names identical between real and shadow compiles; text `y` becomes
    `{scale:'y', value:0}`.
  - Point `size` → `{value: 0}` as expected.
  - **Divergence**: with `aggregate: 'sum'`, the shadow compile drops the aggregate dataset (mark
    reads `source_0` instead of `data_0`). Taking only encode entries is still fine when `from` uses
    constants; field references in `from` could point at fields that no longer exist.
  - Non-visual properties also differ between compiles (e.g. the generated `description` signal),
    so diffs must be filtered by an allowlist of animatable properties.
- vega-embed 7: ESM-only, default renderer SVG; `patch` option receives the compiled Vega spec
  (for both Vega and Vega-Lite input).

---

## 4. Decisions and rationale

| Decision | Rationale |
|---|---|
| **Wrapper packages, not a fork** of Vega or Vega-Lite | Vega's extension points (expression functions, transforms, signals, View API) suffice; forks carry permanent rebase cost and break ecosystem tools (Editor, Altair, vega-embed). Gemini/Gemini² (UW IDL) and Animated Vega-Lite are prior art for layering on Vega. |
| **One compiled spec, one View** | No per-frame specs. Per frame only `vt_tick` changes; Vega's dataflow re-runs the dependent encoders. |
| **Stateful `vt_tween` instead of pure `lerp` expressions** | Pure expressions can only animate once from `enter`. Retargeting from the current position (data changes, interrupts) needs per-item state. |
| **Mark-level `transition` property (stripped)** rather than `usermeta` | Readability for humans was prioritized over the compiled-away spec being valid stock Vega. |
| **Vega-Lite support = adapter around the stock compiler** whose output is the Vega authoring format | A VL→VL layer can't work (VL can't express transitions). A modified VL compiler is a huge maintenance burden and collides with active upstream animation PRs. The adapter keeps all runtime semantics in the Vega processor. |
| **Shadow compile** to derive start values | Reuses Vega-Lite's own channel→property mapping (stacking, orientation, band offsets, fill vs stroke) instead of re-implementing it. |
| **Defaults are presets expressed in the explicit syntax**, resolved before compile | Defaults are inspectable, overridable field-by-field, and "ejectable" (copy into the spec). No second mechanism. |
| **Configuration follows Vega-Lite's `config` convention** (`config.transition`, per-mark keys) | Familiar precedence model for Vega-Lite users. |
| **Interaction-driven changes snap by default** | Tweening hover/selection color feels laggy; data changes should tween. |

---

## 5. Target design

### 5.1 Pipeline

```
Vega-Lite spec (+ optional transition / config.transition)
  │  resolve defaults + explicit transitions per unit         (src/vega-lite-transitions.js, presets)
  │  strip transition keys
  ▼
plain Vega-Lite ──vl.compile──▶ Vega (real)
  │  shadow compile per transitioned unit ──▶ Vega (shadow)
  │  diff allowlisted props → add enter values + transition blocks
  ▼
Vega authoring spec (Vega + transition blocks)                (the format of section 2.2)
  │  transitions()                                             (src/vega-transitions.js)
  ▼
plain Vega + runtime (attach / replay / destroy)
```

Both entry points return the same `Transitions` object:

```js
import { transitions } from './vega-transitions.js';
import { vegaLiteTransitions } from './vega-lite-transitions.js';

const anim = vegaLiteTransitions(vlSpec, { defaults: true });
anim.source;   // NEW: the intermediate Vega authoring spec (for debugging / spec tabs)
anim.spec;     // plain Vega
```

### 5.2 Vega-Lite authoring syntax

```json
{
  "mark": "bar",
  "encoding": {
    "x": { "field": "category", "type": "nominal" },
    "y": { "field": "amount", "type": "quantitative" },
    "key": { "field": "category" },
    "color": { "value": "steelblue" }
  },
  "transition": {
    "from": { "y": { "datum": 0 }, "color": { "value": "#d0d7de" } },
    "duration": 500,
    "ease": "cubicOut",
    "colorSpace": "lab",
    "stagger": { "interval": 80 },
    "interaction": "snap"
  }
}
```

- `from` uses Vega-Lite channel definitions: `datum` = data value through the channel's scale,
  `value` = visual value. **v1: constants only** (`datum`/`value`); reject `field` in `from` with a
  clear error (see the aggregate divergence in 3.2).
- `transition` may appear on any unit spec, or on a layer parent (inherited by children, like
  `encoding`). `"transition": false` disables animation for that unit (incl. defaults).
- Same `duration`/`ease`/`colorSpace` semantics as Vega. `interaction`: `"snap"` (default) |
  `"tween"` (see 5.4).
- `config.transition` provides defaults:

```json
"config": {
  "transition": {
    "enabled": true,
    "duration": 600,
    "ease": "cubicOut",
    "bar":   { "stagger": { "interval": 60 } },
    "point": { "from": { "size": { "value": 0 } } }
  }
}
```

**Precedence (highest first)**: inline `transition` → `config.transition.<markType>` →
`config.transition` → built-in presets (only when `defaults: true`). Merge field-by-field; `from`
merges per channel.

### 5.3 Shadow-compile algorithm (adapter)

For each unit `U` with a resolved transition:

1. `stripped` = clone of the VL spec with all `transition` keys and `config.transition` removed.
2. `real = vl.compile(stripped).spec` (once, shared).
3. `shadowU` = clone of `stripped` where, **in unit U only**, each channel in `from` is replaced by
   its `from` def (add the channel to U's own `encoding` when it was inherited from a parent; VL
   child encodings override parent ones). Preserve `type` from the original channel def when the
   `from` def omits it (e.g. `{datum: 0}` on a quantitative `y` → `{datum: 0, type: 'quantitative'}`).
4. `shadow = vl.compile(shadowU).spec`.
5. Walk `real.marks` and `shadow.marks` in parallel (recursing into group marks). Require identical
   structure: same mark count, `type`, and `name` at each position. On mismatch: explicit
   transitions → throw a descriptive error naming the unit; defaults → `console.warn` and skip U.
6. For each mark pair, compute `diffProps` = allowlisted props whose JSON differs between
   `real.encode.update[p]` and `shadow.encode.update[p]`. Marks with no diffs are not U's (or are
   unaffected) — skip them. Because only U was changed, no naming convention is needed to locate
   U's marks; this also covers units that compile to several marks (e.g. line with `point: true`).
7. On each affected real mark: set `encode.enter[p] = shadow.encode.update[p]` for `p in diffProps`,
   and add `transition: { duration, ease, colorSpace, delay, stagger, interaction, channels }` where
   `channels` = `diffProps` (plus, in defaults mode, all allowlisted props for update animation; see
   5.6).
8. Pass the modified `real` to `transitions()`; store it as `anim.source`.

**Animatable property allowlist** (Vega mark properties): `x, x2, xc, width, y, y2, yc, height,
fill, stroke, opacity, fillOpacity, strokeOpacity, strokeWidth, size, angle, startAngle, endAngle,
innerRadius, outerRadius, radius, theta, padAngle, cornerRadius, fontSize, dx, dy, text`.
Never animate: `description`, `aria*`, `tooltip`, `cursor`, `href`, `shape`, `path`, `interpolate`,
`orient`, etc.

**`stagger` → Vega**: the adapter knows the compiled x (or y, for horizontal orientation)
scale name and field. Emit a Vega-level `stagger: { interval: <ms>, scale: '<name>', field: '<field>' }`
that the Vega processor compiles to:
- band/point/ordinal scales: `indexof(domain('<s>'), datum['<f>']) * <ms>`
- continuous scales: `(scale('<s>', datum['<f>']) - range('<s>')[0]) / span(range('<s>')) * <ms> * 10`
  (normalized position spread over `ms × 10`; document this).

Vega authors can use the same `{interval, scale, field}` form directly; a numeric `delay` is
added to the staggered delay when both are present.

### 5.4 Conditional encodings in the Vega processor

Vega production rules: `[{test: expr, ...ref}, ..., {...defaultRef}]`.

- `interaction: 'snap'` (default): compile to nested ternaries where **each branch value is tweened
  independently** and the branch choice is instant:
  `test1 ? vt_tween(..., channel + '#0', ...) : (test2 ? vt_tween(..., '#1', ...) : vt_tween(..., '#2', ...))`.
  Each branch keeps its own tween state, so data-driven changes within a branch tween while
  selection changes snap. The enter value applies to every branch's first sight.
- `interaction: 'tween'`: compile the whole conditional to one expression
  (`test1 ? a : test2 ? b : c`) and tween its result.
- A rule without a value (`{test}` only) yields `null` for that branch, matching Vega.

### 5.5 Built-in presets (defaults mode, entry animation)

Presets produce `from` blocks; tune visually.

| VL mark | Entry preset | Notes |
|---|---|---|
| `bar` | `from: { <valueAxis>: {datum: 0} }`, `stagger: {interval: 40}` along the category axis | Horizontal bars use `x`. Stacked: each segment from zero (acceptable). |
| `area` | `from: { y: {datum: 0} }` (or `x` if horizontal) | |
| `line`, `trail` | `from: { y: {datum: 0} }` | Replace with clip reveal in phase 6. |
| `point`, `circle`, `square` | `from: { size: {value: 0}, opacity: {value: 0} }` | |
| `arc` | `from: { theta: {datum: 0} }` | Confirm via shadow compile that start/end angles collapse; if not, fall back to opacity fade. |
| `rect` (heatmap), `tick`, `rule`, `image` | `from: { opacity: {value: 0} }` | |
| `text` | `from: { opacity: {value: 0} }`; plus `text: {datum: 0}` when the text channel is quantitative | |
| `geoshape`, others | `from: { opacity: {value: 0} }` | |

Preset adjustments (the adapter inspects the VL spec / compiled scales):
- **Baseline**: use `{datum: 0}` only if the value scale includes zero (linear/pow/sqrt with
  `zero` not false and 0 within domain). Otherwise (`zero: false`, log scale, domain excluding 0)
  start at the plot edge: `{value: 0}` for x (left), `{value: {expr: 'height'}}`-equivalent for y
  (bottom). Verify how VL compiles `value` with an `expr` for `y`.
- **Orientation**: horizontal bars/areas animate `x`.
- **Size cap**: if the unit's data is inlined and has > 2,000 rows (or `options.maxAnimatedItems`),
  use opacity fade only; > 10,000, no animation.
- Defaults are disabled entirely under `prefers-reduced-motion: reduce` (see 5.7).

### 5.6 Update animation (defaults mode)

In defaults mode, every allowlisted prop present in a mark's compiled `update` is added to
`channels`, even without a `from` value. The processor already treats "no enter value" as
"start at target", so these channels only tween when their value changes (data changes, rescales).
This is the safest default and applies to plain Vega too:
`transitions(vegaSpec, { defaults: 'update' })` → animate value changes on all marks' allowlisted
`update` props. (Entry presets are Vega-Lite only: a Vega `rect` could be a bar, cell, or
background.)

### 5.7 Options

```js
transitions(spec, {
  defaults: false | 'update',        // Vega only
  reducedMotion: 'respect' | 'ignore', // default 'respect': duration 0 when prefers-reduced-motion
  now: () => number,                 // injectable clock (tests)
  schedule: (fn) => handle,          // injectable frame scheduler (tests)
  cancel: (handle) => void,
});
vegaLiteTransitions(vlSpec, {
  defaults: true | false,            // entry presets + update animation
  maxAnimatedItems: 2000,
  reducedMotion, now, schedule, cancel,
});
```

---

## 6. Implementation plan

Each phase ends with its acceptance criteria passing (`pnpm test`, `pnpm build`, and a browser
check of the demo page with no console errors other than the missing favicon).

### Phase 0 — Test harness and housekeeping

1. Add `vitest` (dev dependency) and `"test": "vitest run"`. Put tests in `test/`.
2. Add injectable `now`/`schedule`/`cancel` options to `transitions()` (defaults: performance.now /
   rAF / cancelAnimationFrame with Node fallbacks). Tests drive time deterministically.
3. Port the ad-hoc checks used during prototyping into tests (all must pass on current code):
   - Animated end state equals the same spec rendered without transitions (scenegraph props of
     every item: x, width, y, y2, fill — include `band`, `mult`, `offset`).
   - Mid-animation values lie strictly between start and end; colors interpolate in the chosen
     space (`#000 → steelblue` in lab at t=0.5).
   - Text interpolates as rounded integers.
   - Retarget mid-flight continues from the current value (no jump to the enter value).
   - `replay()` restarts from enter values.
   - Clock stops when idle (`anim.frame === null`).
   - Errors for unknown ease, unknown colorSpace, channel without target, missing update.
   - Input spec is not mutated.
   - Quoting: string values with `'`, `"`, `\`, newlines round-trip; field paths `a.b` and `c\\.d`.
   Read item props via `view.scenegraph().root.items[0].items` → mark → `.items`.
4. Processor warning: if a transitioned rect/area/image mark has `y` in `update` but `y2`/`height`
   only in `enter` (or the x equivalents), copy the missing one into `update` and `console.warn`
   once per mark. Test it.

Acceptance: `pnpm test` green; demo unchanged.

### Phase 1 — Vega processor features needed by Vega-Lite

1. **Conditional encodings** (5.4), both `snap` and `tween`. Tests: snap — toggling the test signal
   switches value instantly while a data change within the active branch tweens; tween — toggling
   tweens.
2. **`stagger`** form `{interval, scale, field}` for discrete and continuous scales (5.3).
   Replace the demo's hand-written `indexof(...)` signal with it.
3. **`reducedMotion`** option (5.7) using `matchMedia('(prefers-reduced-motion: reduce)')` when
   available; when active, tweens complete immediately (still go through `vt_tween` so state stays
   consistent).
4. **`defaults: 'update'`** for Vega (5.6).
5. **`transition: false`** on a mark is accepted and simply stripped.
6. Document in the file header comment.

Acceptance: tests for each; the Vega-Lite demo spec's compiled output (which contains conditional
`fill`/`opacity`) can be passed through `transitions()` with a hand-added transition block and
renders correctly with hover/click still working.

### Phase 2 — Vega-Lite adapter, explicit transitions

1. New `src/vega-lite-transitions.js` exporting `vegaLiteTransitions(spec, options)`.
2. Walk the VL view tree (unit, `layer`, `concat`/`hconcat`/`vconcat`, `facet`, `repeat`) to collect
   units with `transition`, applying layer-parent inheritance. Track each unit by its path in the
   tree so the shadow spec can modify exactly that unit.
3. Implement 5.3 (shadow compile, structural check, allowlisted diff, enter injection,
   `stagger` translation using the compiled scale/field of the category channel).
4. Map VL `interaction` to the Vega processor option; map `"transition": false`.
5. Expose `anim.source` (the Vega authoring spec) on the returned object (also add to `transitions()`
   as the input spec for symmetry).
6. Reject `from` defs containing `field`; reject units that also use the `time` channel
   (`vega-transitions: Vega-Lite "time" encoding is not supported together with transition`).

Tests (compile-level, asserting on `anim.source` and on rendered end states):
- bar (vertical/horizontal), stacked bar, grouped bar (`xOffset`), line, area, point, arc, text,
  rule, layered bar+text, concat of two units, facet.
- Rendered end state equals plain `vl.compile` output rendered without transitions.
- A unit with an aggregate and constant `from` works.
- The existing Vega-Lite demo spec + a `transition` keeps hover/click selection behavior.

Acceptance: tests green; new demo row (see Phase 5) works.

### Phase 3 — Defaults for Vega-Lite

1. New `src/transition-presets.js`: preset table (5.5) and preset selection logic (orientation,
   baseline/zero detection, size caps). Inspect the original VL spec plus the compiled `real` spec's
   scales (type, domain config, `zero`).
2. `config.transition` resolution and precedence (5.2). `config.transition.enabled: false` turns
   everything off.
3. Update animation for all allowlisted props (5.6).
4. Reduced motion respected by default.
5. Any failure resolving a default (structural mismatch, unsupported mark) → warn and leave that
   unit static. Defaults must never break rendering of a valid VL spec.

Tests: each preset row; zero-excluded and log scales use edge baselines; horizontal bars animate x;
size cap; precedence (inline > per-mark config > global config > preset); `transition: false`;
reduced motion; a corpus check — compile a sample of Vega-Lite's own examples
(`node_modules/vega-lite/` does not ship examples; fetch a pinned list or hand-write ~20 specs
covering the mark types) with `defaults: true` and assert: no throw, renders, end state equals
the unanimated render.

Acceptance: any reasonable VL spec passed with `defaults: true` animates on load and on data change;
end states always equal the static render.

### Phase 4 — Hover-during-animation fix (Vega processor)

Investigate keeping `hover` encode-set values on hovered items during ticks. Candidate approaches:
(a) when compiling, for channels that also appear in the mark's `hover` set, wrap the tweened
expression so it yields the hover value while the item is hovered (requires a hovered-item signal,
e.g. tracked via `@markname:mouseover/mouseout` event streams storing the hovered datum key);
(b) re-apply the hover set after each tick. Choose the approach that needs no Vega internals.

Acceptance: hovering a bar mid-animation keeps the hover color; existing tests pass.

### Phase 5 — Demo page

Add two rows to `index.html`/`src/main.js`, following the existing row pattern (chart left, tabbed
spec right; `renderer: 'canvas'`; Randomize + Replay buttons):

1. **"Vega-Lite + transition"** — the existing Vega-Lite bar spec plus an explicit `transition`
   (grow from zero, color fade, stagger), keeping hover/click selections.
2. **"Vega-Lite defaults"** — an unmodified Vega-Lite spec (e.g. a scatter plot or the bar spec
   without `transition`) rendered with `vegaLiteTransitions(spec, { defaults: true })`.

Tabs for both: *Vega-Lite as written* / *Vega + transitions* (`anim.source`) / *Final Vega*
(`anim.spec`). Optionally refresh spec tabs after Randomize (not required).

Render with `vega.View` directly (as the Animated Vega row does), or with vega-embed in `vega` mode
passing `anim.spec`, then `anim.attach(result.view)` before the view's first run completes — verify
embed doesn't run the view before `attach` (if it does, call `anim.replay()` after attaching).

Acceptance: all rows animate as described; no console errors; layout unchanged at 800px and 1400px.

### Phase 6 — Research spikes (separate, each ends in a short written recommendation)

1. **Axis/grid transitions.** Options: (a) animate the scale domain itself (signal-driven domain,
   so axes and marks both follow an interpolated scale, d3's "transition the scale" pattern) —
   conflicts with per-item tweens, which would double-animate; (b) tween axis encode sets
   (`axis.encode.labels/ticks/grid.update`) keyed by tick value, with fade for entering/exiting
   ticks; (c) render custom axes as ordinary marks. Recommend one.
2. **Line reveal.** Clip-based left-to-right reveal: wrap the line in a group mark with
   `clip: true` and an animated width (Vega-Lite PR #9914 uses a similar clip approach for keyed
   lines).
3. **Exit transitions.** Vega removes exiting items at the end of the pulse. Likely approach: a
   custom data transform (`vega.transforms.vt_retain`) that keeps removed tuples flagged
   `__vt_exiting` until their exit tween completes, plus an `exit` target in `transition`.
4. **Performance.** Measure frame time vs item count; consider tweening directly in the scenegraph
   (bypassing the dataflow per frame, as Gemini does) above a threshold.

---

## 7. Gotchas for the implementer

- Register expression functions before any `vega.parse`; the module does it at import time — keep
  it that way.
- Never per-frame re-parse or create Views.
- `structuredClone` is used for spec cloning; specs must stay JSON-like (no functions).
- Vega's `splitAccessPath` treats `'` and `"` inside field names as quotes; a field literally named
  `o'k` fails in stock Vega too. Don't "fix" this.
- Compare tween targets with `===`; targets are recomputed each pulse and are stable for
  numbers/strings. If conditional-branch support introduces objects, keep this property.
- The processor's `vt_tick` signal name is reserved; validate user specs don't define it.
- Vega-Lite compile output naming differs when a unit has `name` (scales get prefixed). The shadow
  algorithm avoids depending on names; keep it that way.
- In the browser, verify with `pnpm build && pnpm preview` and Playwright screenshots at a few
  timestamps (e.g. 250 ms, 650 ms, settled) — screenshots of single frames are how animation
  correctness was checked so far.
- Keep code style consistent with `src/vega-transitions.js` and `src/main.js` (section-header
  comments, 2-space indent, single quotes, ESM).
