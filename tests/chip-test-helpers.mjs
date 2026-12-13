import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import ts from 'typescript';

// Run the actual TS modules on the project's full Node 22+ range, including
// releases where native type stripping and extensionless imports are unavailable.
function load(name, expose = '') {
  const filename = new URL('../lib/' + name + '.ts', import.meta.url);
  const source = readFileSync(filename, 'utf8') + expose;
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  });
  const exports = {};
  compileFunction(outputText, ['exports', 'require'], {filename: filename.pathname})(
    exports, path => load(path)
  );
  return exports;
}

export const calculator = load('chip-calculator', '\nexport { createEngine };');
export const preferences = load('chip-denomination-preferences');
export const bank = load('chip-bank');

export const tables = [
  [10000, 100, 200], [20000, 100, 200], [20000, 200, 400],
  [25000, 250, 500], [30000, 300, 600], [50000, 500, 1000],
  [100000, 500, 1000], [100000, 1000, 2000],
  [500000, 5000, 10000], [1000000, 5000, 10000],
];
