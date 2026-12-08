import type { Diagnostic } from '@codemirror/lint';
import vegaSchema from 'vega/vega-schema.json';
import { DiagnosticSeverity, getLanguageService, TextDocument, type JSONSchema } from 'vscode-json-languageservice';

const easeFamilies = ['quad', 'cubic', 'poly', 'sin', 'exp', 'circle', 'bounce', 'back', 'elastic'];
const easeNames = ['linear', ...easeFamilies.flatMap((family) =>
  ['', 'In', 'Out', 'InOut'].map((variant) => family + variant),
)];
const easeValues = easeNames.flatMap((name) => {
  const capitalized = name[0].toUpperCase() + name.slice(1);
  return [name, capitalized, `ease${capitalized}`];
});

const transition: JSONSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    duration: { type: 'number', minimum: 0 },
    delay: { $ref: '#/definitions/numberOrSignal' },
    ease: { enum: easeValues, errorMessage: 'Unknown easing name. Use a Vega easing such as "linear" or "cubicInOut".' },
    colorSpace: { enum: ['rgb', 'hsl', 'hsl-long', 'lab', 'hcl', 'hcl-long', 'cubehelix', 'cubehelix-long'] },
    channels: { type: 'array', minItems: 1, items: { type: 'string' } },
    stagger: {
      type: 'object',
      additionalProperties: false,
      required: ['scale', 'field', 'interval'],
      properties: {
        scale: { type: 'string' },
        field: { type: 'string' },
        interval: { type: 'number', minimum: 0 },
        by: { enum: ['domain', 'range', 'value'] },
      },
    },
  },
};

// The root spec and nested groups both reference scope. Check transition fields
// alongside the mark union so an animation error doesn't affect mark selection.
const baseSchema = vegaSchema as unknown as JSONSchema & {
  definitions: Record<string, JSONSchema>;
};
const scope = vegaSchema.definitions.scope;
const schema: JSONSchema = {
  ...baseSchema,
  $id: 'vega-animated://schema/vega/v6.json',
  definitions: {
    ...baseSchema.definitions,
    scope: {
      ...baseSchema.definitions.scope,
      properties: {
        ...baseSchema.definitions.scope.properties,
        marks: {
          type: 'array',
          items: {
            ...scope.properties.marks.items,
            properties: { transition },
            dependencies: {
              transition: {
                required: ['encode'],
                properties: { encode: { required: ['update'] } },
              },
            },
          },
        },
      },
    },
  },
};

const languageService = getLanguageService({});
languageService.configure({ allowComments: false });

export async function validateSpec(text: string): Promise<Diagnostic[]> {
  const document = TextDocument.create('vega-animated://playground/spec.json', 'json', 0, text);
  const parsed = languageService.parseJSONDocument(document);
  const problems = await languageService.doValidation(
    document,
    parsed,
    { schemaValidation: 'error', schemaRequest: 'error' },
    schema,
  );

  if (!parsed.root && problems.length === 0) {
    return [{ from: 0, to: text.length, severity: 'error', message: 'Enter a Vega spec as a JSON object.' }];
  }

  return problems.map(({ range, message, severity }) => ({
    from: document.offsetAt(range.start),
    to: document.offsetAt(range.end),
    severity: severity === DiagnosticSeverity.Error ? 'error' : 'warning',
    message: typeof message === 'string' ? message : message.value,
  }));
}
