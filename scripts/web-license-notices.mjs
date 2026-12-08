import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const projectLicense = new URL('../LICENSE', import.meta.url);
const engineNotices = new URL('../packages/vega-animated/THIRD_PARTY_NOTICES.txt', import.meta.url);
const noticeFilename = /^(licen[cs]e|notice|copying|copyright)([._-]|$)/i;

function dependencyRoot(moduleId) {
  const path = moduleId.replaceAll('\\', '/').split('?')[0];
  const marker = '/node_modules/';
  const start = path.lastIndexOf(marker);
  if (start === -1 || path.startsWith('\0')) return;
  const [name, scopedName] = path.slice(start + marker.length).split('/');
  return path.slice(0, start + marker.length) + (name.startsWith('@') ? `${name}/${scopedName}` : name);
}

async function packageNotice(root) {
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const files = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && noticeFilename.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  const title = `${manifest.name}@${manifest.version} (${manifest.license ?? 'see license text'})`;
  if (!files.length) throw new Error(`No license or notice file found for bundled dependency ${title}`);

  const notices = await Promise.all(files.map(async (file) => {
    return `${file}\n\n${(await readFile(join(root, file), 'utf8')).trim()}`;
  }));
  return `${title}\n\n${notices.join('\n\n')}`;
}

export function webLicenseNotices() {
  let viteRoot;
  return {
    name: 'web-license-notices',
    apply: 'build',
    configResolved(config) {
      const require = createRequire(join(config.root, 'package.json'));
      viteRoot = dirname(require.resolve('vite/package.json'));
    },
    async generateBundle(_outputOptions, bundle) {
      // Vite supplies a virtual module for the module-preload polyfill.
      const roots = new Set([viteRoot]);
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;
        for (const [id, module] of Object.entries(output.modules)) {
          if (!module.renderedLength) continue;
          const root = dependencyRoot(id);
          if (root) roots.add(root);
        }
      }

      const notices = await Promise.all([...roots].map(packageNotice));
      this.emitFile({
        type: 'asset',
        fileName: 'THIRD_PARTY_NOTICES.txt',
        source: [(await readFile(engineNotices, 'utf8')).trim(), ...new Set(notices.sort())]
          .join('\n\n--------------------------------------------------------------------------------\n\n') + '\n',
      });
      this.emitFile({
        type: 'asset',
        fileName: 'LICENSE.txt',
        source: await readFile(projectLicense, 'utf8'),
      });
    },
  };
}
