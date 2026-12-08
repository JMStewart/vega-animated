import type { VegaSpec } from 'vega-animated';

const chartData = [
  { category: 'A', amount: 28 },
  { category: 'B', amount: 55 },
  { category: 'C', amount: 43 },
  { category: 'D', amount: 91 },
  { category: 'E', amount: 81 },
  { category: 'F', amount: 53 },
];

const stagger = { scale: 'xscale', field: 'category', interval: 80 };

export const animatedBarSpec = {
  $schema: 'https://vega.github.io/schema/vega/v6.json',
  width: 500,
  height: 500,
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
} satisfies VegaSpec;
