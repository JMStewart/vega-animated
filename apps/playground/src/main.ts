import { json } from '@codemirror/lang-json';
import { lintGutter, setDiagnostics } from '@codemirror/lint';
import { basicSetup, EditorView } from 'codemirror';
import * as vega from 'vega';
import { transitions, type TransitionController, type VegaSpec } from 'vega-animated';
import { animatedBarSpec } from './default-spec';
import { validateSpec } from './spec-validation';
import './style.css';

const editorHost = document.querySelector<HTMLDivElement>('#editor')!;
const preview = document.querySelector<HTMLDivElement>('#preview')!;
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const replay = document.querySelector<HTMLButtonElement>('#replay')!;

const debounceMs = 350;
let timer: number | undefined;
let revision = 0;
let active: { animation: TransitionController; view: vega.View } | undefined;

function report(message: string, isError = false) {
  status.textContent = message;
  status.classList.toggle('error', isError);
}

function reportError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  report(active ? `${message} Showing the last valid preview.` : message, true);
}

async function render(text: string, requestedRevision: number) {
  let animation: TransitionController | undefined;
  let view: vega.View | undefined;
  try {
    const diagnostics = await validateSpec(text);
    if (requestedRevision !== revision) return;
    editor.dispatch(setDiagnostics(editor.state, diagnostics));
    const errorsFound = diagnostics.filter(({ severity }) => severity === 'error');
    if (errorsFound.length) {
      const first = errorsFound[0];
      const line = editor.state.doc.lineAt(first.from).number;
      const remaining = errorsFound.length - 1;
      const more = remaining ? ` (${remaining} more in the editor)` : '';
      reportError(`Line ${line}: ${first.message}${more}`);
      return;
    }
    const spec = JSON.parse(text) as VegaSpec;

    // Render offscreen so a failed or superseded edit cannot replace the chart.
    const chart = document.createElement('div');
    const logger = vega.logger();
    const errors: string[] = [];
    animation = transitions(spec);
    view = new vega.View(vega.parse(animation.spec), {
      renderer: 'svg',
      container: chart,
      hover: true,
      logger: {
        ...logger,
        error(...args: unknown[]) {
          errors.push(args.map(String).join(' '));
          return logger;
        },
      },
    });
    animation.attach(view);
    await view.runAsync();
    if (requestedRevision !== revision) return;
    if (errors.length) throw new Error(errors[0]);

    active?.animation.destroy();
    active?.view.finalize();
    preview.replaceChildren(chart);
    active = { animation, view };
    animation = undefined;
    view = undefined;
    replay.disabled = false;
    report('Preview up to date');
  } catch (error) {
    if (requestedRevision === revision) reportError(error);
  } finally {
    animation?.destroy();
    view?.finalize();
  }
}

const initialText = JSON.stringify(animatedBarSpec, null, 2);

const editor = new EditorView({
  parent: editorHost,
  doc: initialText,
  extensions: [
    basicSetup,
    json(),
    lintGutter(),
    EditorView.contentAttributes.of({ 'aria-label': 'Vega JSON spec', spellcheck: 'false' }),
    EditorView.updateListener.of((update) => {
      if (!update.docChanged) return;
      window.clearTimeout(timer);
      const requestedRevision = ++revision;
      report('Updating preview…');
      timer = window.setTimeout(() => {
        void render(update.state.doc.toString(), requestedRevision);
      }, debounceMs);
    }),
  ],
});

replay.addEventListener('click', async () => {
  const current = active;
  try {
    await current?.animation.replay();
  } catch (error) {
    if (current === active) reportError(error);
  }
});

void render(initialText, revision);
