import * as vega from 'vega';
import { transitions, VegaSpec } from '../../src/index.js';

// Based on https://vega.github.io/vega/examples/violin-plot/
// The original transform pipeline and marks are retained; transition blocks add the motion.
const violinSpec: VegaSpec = {
  $schema: 'https://vega.github.io/schema/vega/v6.json',
  description: 'An animated violin plot showing penguin body-mass distributions.',
  width: 500,
  padding: 5,

  config: {
    axisBand: { bandPosition: 1, tickExtra: true, tickOffset: 0 },
  },

  signals: [
    { name: 'plotWidth', value: 60 },
    { name: 'height', update: '(plotWidth + 10) * 3' },
    { name: 'trim', value: true, bind: { input: 'checkbox' } },
    { name: 'bandwidth', value: 0, bind: { input: 'range', min: 0, max: 200, step: 1 } },
  ],

  data: [
    {
      name: 'penguins',
      url: 'https://vega.github.io/vega/data/penguins.json',
      transform: [
        {
          type: 'filter',
          expr: "datum.Species != null && datum['Body Mass (g)'] != null",
        },
      ],
    },
    {
      name: 'density',
      source: 'penguins',
      transform: [
        {
          type: 'kde',
          field: 'Body Mass (g)',
          groupby: ['Species'],
          bandwidth: { signal: 'bandwidth' },
          extent: { signal: 'trim ? null : [2000, 6500]' },
        },
      ],
    },
    {
      name: 'stats',
      source: 'penguins',
      transform: [
        {
          type: 'aggregate',
          groupby: ['Species'],
          fields: ['Body Mass (g)', 'Body Mass (g)', 'Body Mass (g)'],
          ops: ['q1', 'median', 'q3'],
          as: ['q1', 'median', 'q3'],
        },
      ],
    },
  ],

  scales: [
    { name: 'layout', type: 'band', range: 'height', domain: { data: 'penguins', field: 'Species' } },
    {
      name: 'xscale', type: 'linear', range: 'width', round: true,
      domain: { data: 'penguins', field: 'Body Mass (g)' }, domainMin: 2000, zero: false, nice: true,
    },
    { name: 'hscale', type: 'linear', range: [0, { signal: 'plotWidth' }], domain: { data: 'density', field: 'density' } },
    { name: 'color', type: 'ordinal', domain: { data: 'penguins', field: 'Species' }, range: 'category' },
  ],

  axes: [
    { orient: 'bottom', scale: 'xscale', zindex: 1 },
    { orient: 'left', scale: 'layout', tickCount: 5, zindex: 1 },
  ],

  marks: [
    {
      type: 'group',
      from: { facet: { data: 'density', name: 'violin', groupby: 'Species' } },
      encode: {
        enter: {
          yc: { scale: 'layout', field: 'Species', band: 0.5 },
          height: { signal: 'plotWidth' },
          width: { signal: 'width' },
        },
      },
      data: [
        {
          name: 'summary', source: 'stats',
          transform: [{ type: 'filter', expr: 'datum.Species === parent.Species' }],
        },
      ],
      marks: [
        {
          type: 'area', name: 'density-profile', from: { data: 'violin' },
          encode: {
            enter: {
              fill: { scale: 'color', field: { parent: 'Species' } },
              height: { value: 0 },
              fillOpacity: { value: 0.18 },
            },
            update: {
              x: { scale: 'xscale', field: 'value' },
              yc: { signal: 'plotWidth / 2' },
              height: { scale: 'hscale', field: 'density' },
              fillOpacity: { value: 0.72 },
            },
          },
          transition: {
            duration: 850,
            stagger: { scale: 'layout', field: 'Species', interval: 180 },
            ease: 'cubicOut',
            channels: ['height', 'fillOpacity'],
          },
        },
        {
          type: 'rect', name: 'interquartile-range', from: { data: 'summary' },
          encode: {
            enter: {
              fill: { value: 'black' }, height: { value: 2 }, fillOpacity: { value: 0 },
              x: { scale: 'xscale', field: 'q1' }, x2: { scale: 'xscale', field: 'q1' },
            },
            update: {
              x: { scale: 'xscale', field: 'q1' }, x2: { scale: 'xscale', field: 'q3' },
              yc: { signal: 'plotWidth / 2' }, fillOpacity: { value: 1 },
            },
          },
          transition: { duration: 500, delay: 500, stagger: { scale: 'layout', field: 'Species', interval: 180 }, ease: 'cubicOut', channels: ['x2', 'fillOpacity'] },
        },
        {
          type: 'rect', name: 'median-marker', from: { data: 'summary' },
          encode: {
            enter: {
              fill: { value: 'black' }, width: { value: 2 }, height: { value: 0 }, fillOpacity: { value: 0 },
            },
            update: {
              x: { scale: 'xscale', field: 'median' }, yc: { signal: 'plotWidth / 2' },
              height: { value: 8 }, fillOpacity: { value: 1 },
            },
          },
          transition: { duration: 350, delay: 760, stagger: { scale: 'layout', field: 'Species', interval: 180 }, ease: 'cubicOut', channels: ['height', 'fillOpacity'] },
        },
      ],
    },
  ],
};

async function init() {
  const animation = transitions(violinSpec);
  const view = new vega.View(vega.parse(animation.spec), {
    container: '#view',
    renderer: 'canvas',
  });

  animation.attach(view);
  await view.runAsync();

  document.getElementById('replay')?.addEventListener('click', () => animation.replay());
}

init().catch(console.error);
