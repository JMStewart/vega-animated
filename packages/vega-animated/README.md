# vega-animated

`vega-animated` adds mark-level transitions to Vega specifications while preserving the normal
Vega view and data-update workflow.

The package is authored in TypeScript and emits its declaration files during the library build.

> This is an early release. It currently supports extended **Vega** specs. Vega-Lite transition
> syntax is planned, but is not part of the published API yet.

## Install

```sh
npm install vega vega-animated
```

`vega` is a peer dependency. Keeping it in the application ensures that your chart and this
library use the same Vega runtime.

## Quick start

Write a normal Vega specification, adding `transition` to the marks you want to animate.

```js
import * as vega from 'vega';
import { transitions } from 'vega-animated';

const animation = transitions(spec);
const view = new vega.View(vega.parse(animation.spec), {
  container: '#chart',
  renderer: 'canvas',
});

animation.attach(view);
await view.runAsync();
```

After attachment, update data, signals, and event listeners through the ordinary Vega `View` API.
The controller retargets supported channels from their current animated value when Vega re-encodes
a mark. Call `animation.replay()` to run the enter transition again, and `animation.destroy()`
when the view is no longer used.

## Transition syntax

```js
{
  type: 'rect',
  from: { data: 'table' },
  key: 'category',
  encode: {
    enter: {
      y: { scale: 'y', value: 0 },
      y2: { scale: 'y', value: 0 },
      fill: { value: '#d0d7de' },
    },
    update: {
      y: { scale: 'y', field: 'amount' },
      y2: { scale: 'y', value: 0 },
      fill: { value: 'steelblue' },
    },
  },
  transition: {
    duration: 500,
    delay: 120,
    stagger: {
      scale: 'x',
      field: 'category',
      interval: 80,
    },
    ease: 'cubicOut',
    colorSpace: 'lab',
    channels: ['y', 'fill'],
  },
}
```

`duration`, `delay`, and `stagger.interval` are measured in milliseconds. The stagger multiplies
`interval` by the value selected by `stagger.by` and adds the result to `delay`.

| `by` | Multiplier |
| --- | --- |
| `"domain"` (default) | Zero-based index of the field value in the scale domain. |
| `"range"` | Zero-based index of the scaled output in the scale range. Uses the first match, or adds zero delay if there is no match. |
| `"value"` | The scaled output itself, which must be a finite, nonnegative number to add a delay. |

For example, `"stagger": {"by": "range", "scale": "unemployment_color", "field": "rate", "interval": 100}`
starts all counties in the same color band together, with each successive band starting 100 ms later.

For custom timing, `delay` also accepts `{ signal: '...' }`, an arbitrary Vega expression. `ease` accepts Vega ease
names with or without the `ease` prefix. If `channels` is omitted, the library animates the
channels that appear in both `enter` and `update`.

## Current limits

- Conditional encoding arrays, gradients, and path or shape interpolation are unsupported.
- Exit transitions and axis transitions are unsupported.
- The generated Vega spec needs this package's runtime: call `attach(view)` before the first
  `runAsync()`.
- The input must be structured-cloneable, so specs should remain JSON-like.

## Demo

The repository’s original comparison page remains available as a runnable demo:

```sh
pnpm dev
```

Use `pnpm build:lib` to build only the publishable artifact, `pnpm build:demo` to build only the
demo, and `pnpm build` to build both.

## Planned API additions

- A Vega-Lite adapter that compiles extended Vega-Lite specs through the official compiler.
- Convenience adapters for `vega.View` and `vega-embed`.
- Reduced-motion behavior, conditional encodings, exit transitions, and broader test coverage.
