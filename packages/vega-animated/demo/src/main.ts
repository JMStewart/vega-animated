import * as vega from 'vega';
import embed from 'vega-embed';
import { compile as compileVegaLite, type TopLevelSpec } from 'vega-lite';
import { transitions, VegaSpec } from '../../src/index.js';

type ChartDatum = { category: string; amount: number };
type SpecTab = { label: string; spec: unknown };
type ItemBounds = { x1: number; y1: number; x2: number; y2: number };
type InspectableItem = vega.Item & { marktype?: string; bounds?: ItemBounds };

const chartData = [
  { category: 'A', amount: 28 },
  { category: 'B', amount: 55 },
  { category: 'C', amount: 43 },
  { category: 'D', amount: 91 },
  { category: 'E', amount: 81 },
  { category: 'F', amount: 53 },
];

// ---------------------------------------------------------------------------
// Vega spec (low-level)
// Defines marks, scales, and axes explicitly. The `hover` encoding block
// handles the visual state change; we wire event listeners separately.
// ---------------------------------------------------------------------------
const vegaSpec = {
  $schema: 'https://vega.github.io/schema/vega/v6.json',
  width: 400,
  height: 280,
  padding: 5,

  data: [{ name: 'table', values: chartData }],

  scales: [
    {
      name: 'xscale',
      type: 'band',
      domain: { data: 'table', field: 'category' },
      range: 'width',
      padding: 0.15,
    },
    {
      name: 'yscale',
      domain: { data: 'table', field: 'amount' },
      nice: true,
      range: 'height',
    },
  ],

  axes: [
    { orient: 'bottom', scale: 'xscale', labelFontSize: 13 },
    { orient: 'left', scale: 'yscale', labelFontSize: 13 },
  ],

  marks: [
    {
      type: 'rect',
      from: { data: 'table' },
      encode: {
        enter: {
          x: { scale: 'xscale', field: 'category' },
          width: { scale: 'xscale', band: 1 },
          y: { scale: 'yscale', field: 'amount' },
          y2: { scale: 'yscale', value: 0 },
          tooltip: { signal: "{'Category': datum.category, 'Amount': datum.amount}" },
        },
        update: {
          fill: { value: 'steelblue' },
          cursor: { value: 'pointer' },
          fillOpacity: { value: 1 },
        },
        hover: {
          fill: { value: 'coral' },
          fillOpacity: { value: 0.9 },
        },
      },
    },
    {
      type: 'text',
      from: { data: 'table' },
      encode: {
        enter: {
          x: { scale: 'xscale', field: 'category', band: 0.5 },
          y: { scale: 'yscale', field: 'amount', offset: -6 },
          text: { field: 'amount' },
          align: { value: 'center' },
          baseline: { value: 'bottom' },
          fill: { value: '#555' },
          fontSize: { value: 12 },
        },
      },
    },
  ],
} as vega.Spec;

// ---------------------------------------------------------------------------
// Vega-Lite spec (high-level)
// Encoding-based: VL compiles this to a full Vega spec internally.
// `params` handle hover highlight and click selection declaratively.
// ---------------------------------------------------------------------------
const vegaLiteSpec = {
  $schema: 'https://vega.github.io/schema/vega-lite/v6.json',
  width: 400,
  height: 280,
  data: { values: chartData },

  params: [
    {
      name: 'hovered',
      select: { type: 'point', on: 'mouseover', clear: 'mouseout' },
    },
    {
      name: 'clicked',
      select: { type: 'point', toggle: 'event.shiftKey' },
    },
  ],

  mark: { type: 'bar', tooltip: true, cursor: 'pointer' },

  encoding: {
    x: {
      field: 'category',
      type: 'nominal',
      axis: { labelAngle: 0, labelFontSize: 13 },
    },
    y: {
      field: 'amount',
      type: 'quantitative',
      axis: { labelFontSize: 13 },
    },
    color: {
      condition: [
        { param: 'clicked', value: 'coral' },
        { param: 'hovered', empty: false, value: 'cornflowerblue' },
      ],
      value: 'steelblue',
    },
    opacity: {
      condition: { param: 'clicked', value: 1 },
      value: 0.85,
    },
  },
} as TopLevelSpec;

// ---------------------------------------------------------------------------
// Animated Vega spec (vega-transitions prototype)
// `enter` is where each item starts, `update` is where it ends up, and the
// `transition` block says how to get there. `key` keeps each bar's identity
// across data changes, so Randomize tweens bars from their current height.
// ---------------------------------------------------------------------------
const stagger = { scale: 'xscale', field: 'category', interval: 80 };

const animatedSpec: VegaSpec = {
  $schema: 'https://vega.github.io/schema/vega/v6.json',
  width: 400,
  height: 280,
  padding: 5,

  data: [{ name: 'table', values: chartData }],

  scales: [
    {
      name: 'xscale',
      type: 'band',
      domain: { data: 'table', field: 'category' },
      range: 'width',
      padding: 0.15,
    },
    {
      name: 'yscale',
      domain: { data: 'table', field: 'amount' },
      nice: true,
      range: 'height',
    },
  ],

  axes: [
    { orient: 'bottom', scale: 'xscale', labelFontSize: 13 },
    { orient: 'left', scale: 'yscale', labelFontSize: 13 },
  ],

  marks: [
    {
      type: 'rect',
      name: 'bars',
      from: { data: 'table' },
      key: 'category',
      encode: {
        enter: {
          x: { scale: 'xscale', field: 'category' },
          width: { scale: 'xscale', band: 1 },
          y: { scale: 'yscale', value: 0 },
          y2: { scale: 'yscale', value: 0 },
          fill: { value: '#d0d7de' },
          tooltip: { signal: "{'Category': datum.category, 'Amount': datum.amount}" },
        },
        update: {
          // y2 is repeated here because Vega derives a rect's height from y/y2
          // within each encode set; with y alone, the bar would have no height.
          y: { scale: 'yscale', field: 'amount' },
          y2: { scale: 'yscale', value: 0 },
          fill: { value: 'steelblue' },
          cursor: { value: 'pointer' },
        },
        hover: {
          fill: { value: 'coral' },
        },
      },
      transition: { duration: 500, stagger, ease: 'cubicOut', colorSpace: 'lab' },
    },
    {
      type: 'text',
      name: 'labels',
      from: { data: 'table' },
      key: 'category',
      encode: {
        enter: {
          x: { scale: 'xscale', field: 'category', band: 0.5 },
          y: { scale: 'yscale', value: 0, offset: -6 },
          text: { signal: '0' },
          align: { value: 'center' },
          baseline: { value: 'bottom' },
          fill: { value: '#555' },
          fontSize: { value: 12 },
        },
        update: {
          y: { scale: 'yscale', field: 'amount', offset: -6 },
          text: { field: 'amount' },
        },
      },
      transition: { duration: 500, stagger, ease: 'cubicOut' },
    },
  ],
};

// ---------------------------------------------------------------------------
// Shared event handler — filters out non-data items (axes, background, etc.)
// ---------------------------------------------------------------------------
function onEvent(source: string, type: string, event: Event, item: vega.Item | null | undefined) {
  const inspectableItem = item as InspectableItem | null | undefined;
  if (!inspectableItem?.datum) return;

  console.log(`[${source}] ${type}`, {
    datum: inspectableItem.datum,
    markType: inspectableItem.mark?.marktype ?? inspectableItem.marktype,
    // pixel bounds of the mark that received the event
    bounds: inspectableItem.bounds
      ? {
          x1: Math.round(inspectableItem.bounds.x1),
          y1: Math.round(inspectableItem.bounds.y1),
          x2: Math.round(inspectableItem.bounds.x2),
          y2: Math.round(inspectableItem.bounds.y2),
        }
      : null,
    // raw DOM event for anything else the caller might want
    nativeEvent: event,
  });
}

// ---------------------------------------------------------------------------
// Spec viewer — tabbed, syntax-highlighted JSON next to each chart
// ---------------------------------------------------------------------------
function highlightJson(json: string): string {
  const escaped = json.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return escaped.replace(
    /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    (match: string, str: string | undefined, colon: string | undefined, literal: string | undefined) => {
      if (str) {
        return colon
          ? `<span class="json-key">${str}</span>${colon}`
          : `<span class="json-string">${str}</span>`;
      }
      return `<span class="json-${literal ? 'literal' : 'number'}">${match}</span>`;
    }
  );
}

// Pretty-print, but keep small flat objects/arrays on one line, e.g.
// { "scale": "yscale", "field": "amount" }, so the marks stay readable.
function formatSpec(spec: unknown): string {
  const collapse = (open: string, close: string) =>
    new RegExp(`\\${open}\\n\\s*([^{}\\[\\]\\n]*(?:\\n\\s*[^{}\\[\\]\\n]*)*)\\n\\s*\\${close}`, 'g');
  const oneLine = (open: string, close: string) => (match: string, body: string): string => {
    const line = `${open} ${body.split('\n').map((s) => s.trim()).join(' ')} ${close}`;
    return line.length <= 90 ? line : match;
  };
  return (JSON.stringify(spec, null, 2) ?? '')
    .replace(collapse('{', '}'), oneLine('{', '}'))
    .replace(collapse('[', ']'), oneLine('[', ']'));
}

function showSpecs(containerId: string, tabs: SpecTab[]): void {
  const container = document.getElementById(containerId);
  if (!container) throw new Error(`Missing spec container #${containerId}`);
  const tabBar = document.createElement('div');
  tabBar.className = 'spec-tabs';
  tabBar.setAttribute('role', 'tablist');
  const pre = document.createElement('pre');
  const code = document.createElement('code');
  pre.append(code);

  const buttons = tabs.map(({ label, spec }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'tab');
    button.textContent = label;
    button.addEventListener('click', () => {
      buttons.forEach((b) => b.setAttribute('aria-selected', String(b === button)));
      code.innerHTML = highlightJson(formatSpec(spec));
      pre.scrollTop = 0;
    });
    return button;
  });

  tabBar.append(...buttons);
  container.append(tabBar, pre);
  buttons[0].click();
}

function requiredElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
async function init() {
  // --- Vega: use the low-level vega.View API directly ---
  const vegaView = new vega.View(vega.parse(vegaSpec), {
    renderer: 'canvas',
    container: '#vega-chart',
    hover: true, // enable hover encoding state transitions
  });

  await vegaView.runAsync();
  showSpecs('vega-spec', [{ label: 'Vega spec', spec: vegaSpec }]);

  requiredElement<HTMLButtonElement>('vega-random').addEventListener('click', () => {
    // const newData = chartData.map(r => ({ category:r.category, amount: Math.floor(Math.random() * 100) }));
    // vegaView.change('table', vega.changeset().remove(() => true).insert(newData));
    const newA = [{ category: 'A', amount: Math.floor(Math.random() * 100) }];
    vegaView.change('table', vega.changeset().remove((d: ChartDatum) => d.category === 'A').insert(newA));
    vegaView.runAsync();
  });

  vegaView.addEventListener('click', (event, item) =>
    onEvent('Vega', 'click', event, item)
  );
  vegaView.addEventListener('mouseover', (event, item) =>
    onEvent('Vega', 'mouseover', event, item)
  );

  // --- Vega-Lite: use vega-embed, which compiles the VL spec to Vega ---
  const { view: vlView } = await embed('#vegalite-chart', vegaLiteSpec, {
    renderer: 'canvas', // vega-embed 7 defaults to SVG; keep canvas to match the Vega chart
    actions: false,
  });
  showSpecs('vegalite-spec', [
    { label: 'Vega-Lite spec', spec: vegaLiteSpec },
    { label: 'Compiled Vega', spec: compileVegaLite(vegaLiteSpec).spec },
  ]);

  vlView.addEventListener('click', (event, item) =>
    onEvent('Vega-Lite', 'click', event, item)
  );
  vlView.addEventListener('mouseover', (event, item) =>
    onEvent('Vega-Lite', 'mouseover', event, item)
  );

  // --- Animated Vega: compile transitions to plain Vega, then attach the clock ---
  const anim = transitions(animatedSpec);
  const animView = new vega.View(vega.parse(anim.spec), {
    renderer: 'canvas',
    container: '#animated-chart',
    hover: true,
  });
  anim.attach(animView);
  await animView.runAsync();
  showSpecs('animated-spec', [
    { label: 'Authoring spec', spec: animatedSpec },
    { label: 'Compiled Vega', spec: anim.spec },
  ]);

  requiredElement<HTMLButtonElement>('animated-random').addEventListener('click', () => {
    animView.change(
      'table',
      vega.changeset().modify(() => true, 'amount', () => Math.floor(Math.random() * 100))
    );
    animView.runAsync();
  });
  requiredElement<HTMLButtonElement>('animated-replay').addEventListener('click', () => anim.replay());

  animView.addEventListener('click', (event, item) =>
    onEvent('Animated', 'click', event, item)
  );
}

init().catch(console.error);
