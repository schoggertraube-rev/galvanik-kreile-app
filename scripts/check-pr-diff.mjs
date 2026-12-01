import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import ts from 'typescript';

const [base, head] = process.argv.slice(2);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const mergeBase = git('merge-base', base, head).trim();
const names = (...flags) => git('diff', '--name-only', '-z', ...flags, mergeBase, head).split('\0').filter(Boolean);
const changed = names('--no-renames');
const removed = new Set(names('--no-renames', '--diff-filter=D'));
const typescript = /\.[cm]?[jt]sx?$/;
const moduleInput = /\.(?:[cm]?[jt]sx?|json|css|scss|svg)$/;
const config = /^(?:package(?:-lock)?\.json|(?:tsconfig|next\.config|vite\.config|vitest\.config)[^/]*|src\/test\/setup\.[^/]*)$/;
const fullProject = changed.some(file => config.test(file) || (removed.has(file) && moduleInput.test(file)));
const input = changed.filter(file => !removed.has(file) && moduleInput.test(file));

function checkTypes() {
  if (!fullProject && !input.some(file => typescript.test(file) || file.endsWith('.json'))) return;
  const configFile = ts.readConfigFile('tsconfig.json', ts.sys.readFile);
  if (configFile.error) return [configFile.error];
  const { fileNames, options, errors } = ts.parseJsonConfigFileContent(
    configFile.config, ts.sys, process.cwd(), { incremental: false }, 'tsconfig.json',
  );
  if (errors.length) return errors;
  const program = ts.createProgram(fileNames, options);
  const key = file => {
    const resolved = path.resolve(file);
    return ts.sys.useCaseSensitiveFileNames ? resolved : resolved.toLowerCase();
  };
  const affected = new Set(input.map(key));
  const sources = program.getSourceFiles().filter(file => !program.isSourceFileFromExternalLibrary(file));
  const globalChange = sources.some(file => affected.has(key(file.fileName)) && (
    file.isDeclarationFile || !ts.isExternalModule(file) || file.statements.some(statement =>
      ts.isModuleDeclaration(statement) && (statement.flags & ts.NodeFlags.GlobalAugmentation) !== 0)
  ));
  if (fullProject || globalChange) return ts.getPreEmitDiagnostics(program);

  const dependents = new Map();
  const resolution = ts.createModuleResolutionCache(process.cwd(), key, options);
  for (const source of sources) {
    const owner = key(source.fileName);
    const { importedFiles } = ts.preProcessFile(source.text, true, true);
    const imported = importedFiles.map(({ fileName }) =>
      ts.resolveModuleName(fileName, source.fileName, options, ts.sys, resolution).resolvedModule?.resolvedFileName);
    const referenced = source.referencedFiles.map(({ fileName }) => path.resolve(path.dirname(source.fileName), fileName));
    for (const dependency of [...imported, ...referenced].filter(Boolean)) {
      const name = key(dependency);
      if (!dependents.has(name)) dependents.set(name, new Set());
      dependents.get(name).add(owner);
    }
  }
  for (const file of affected) {
    for (const dependent of dependents.get(file) ?? []) affected.add(dependent);
  }
  const selected = sources.filter(file => affected.has(key(file.fileName)));
  console.log(`TypeScript: ${selected.length} betroffene Dateien.`);
  return [
    ...program.getOptionsDiagnostics(),
    ...program.getGlobalDiagnostics(),
    ...selected.flatMap(file => [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)]),
  ];
}

const diagnostics = checkTypes() ?? [];
if (diagnostics.length) {
  console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: file => file,
    getCurrentDirectory: ts.sys.getCurrentDirectory,
    getNewLine: () => ts.sys.newLine,
  }));
  process.exit(1);
}

if (fullProject || input.length) {
  const args = fullProject ? ['scripts/run-unit-tests.mjs'] : [
    'node_modules/vitest/vitest.mjs', 'related', '--run', '--reporter=dot', '--passWithNoTests',
    '--exclude', '**/*.integration.test.ts', '--exclude', '**/*.integration.test.tsx',
    ...input.map(file => file.startsWith('-') ? `./${file}` : file),
  ];
  const result = spawnSync(process.execPath, args, { env: { ...process.env, NODE_ENV: 'test' }, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
