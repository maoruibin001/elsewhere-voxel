import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const namespaces = new Set(['command', 'levels', 'ui']);
const deterministicGlobals = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame']);
const globals = new Set(['globalThis', 'window', 'self', 'global']);
const nondeterministicMethods = new Set(['Date.now', 'performance.now', 'Math.random']);
const hotMethods = new Set(['map', 'filter', 'forEach']);

export type BoundaryIssue = {
  file: string;
  line: number;
  column: number;
  message: string;
};

function localPath(root: string, path: string): string {
  return relative(root, path).split(sep).join('/');
}

function directoryFor(path: string): string | undefined {
  const [prefix, name, child, ...rest] = path.split('/');
  if (prefix !== 'src' || !name || !child) return undefined;
  if (namespaces.has(name)) return rest.length > 0 ? `src/${name}/${child}` : undefined;
  return `src/${name}`;
}

function loadCapabilityIds(root: string): Set<string> {
  const orders = readFileSync(join(root, 'docs/dispatch/ORDERS.md'), 'utf8');
  const table = orders.split('## 分配总表')[1]?.split(/^---\s*$/m)[0];
  const ids = new Set<string>();
  for (const row of table?.split('\n') ?? []) {
    const capabilityColumn = row.split('|')[3] ?? '';
    for (const [, prefix, start, end] of capabilityColumn.matchAll(/\b([A-Z]{2})-(\d{2})(?:\.\.(\d{2}))?\b/g)) {
      for (let index = Number(start); index <= Number(end ?? start); index++) {
        ids.add(`${prefix}-${String(index).padStart(2, '0')}`);
      }
    }
  }
  if (ids.size === 0) throw new Error('docs/dispatch/ORDERS.md contains no capability IDs in its allocation table');
  return ids;
}

function moduleSpecifier(node: ts.Node): ts.Node | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
    return node.moduleReference.expression;
  }
  if (ts.isImportTypeNode(node)) {
    return ts.isLiteralTypeNode(node.argument) ? node.argument.literal : node.argument;
  }
  if (ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name)) return node.name;
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (callee.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(callee) && callee.text === 'require')) {
      return node.arguments[0] ?? node;
    }
  }
  return undefined;
}

function unwrap(expression: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) ||
         ts.isSatisfiesExpression(expression) || ts.isNonNullExpression(expression) ||
         ts.isTypeAssertionExpression(expression)) {
    expression = expression.expression;
  }
  return expression;
}

function propertyName(name: ts.PropertyName | ts.BindingName | undefined): string | undefined {
  if (name && (ts.isIdentifier(name) || ts.isStringLiteralLike(name))) return name.text;
  if (name && ts.isComputedPropertyName(name) && ts.isStringLiteralLike(name.expression)) return name.expression.text;
  return undefined;
}

function propertyPath(expression: ts.Expression): string[] | undefined {
  expression = unwrap(expression);
  if (ts.isIdentifier(expression)) return [expression.text];
  if (ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression)) {
    const base = propertyPath(expression.expression);
    if (!base) return undefined;
    const name = ts.isPropertyAccessExpression(expression) ? expression.name.text
      : ts.isStringLiteralLike(expression.argumentExpression) ? expression.argumentExpression.text
        : '[computed]';
    return [...base, name];
  }
  return undefined;
}

function globalPath(expression: ts.Expression): string[] {
  const names = propertyPath(expression) ?? [];
  return globals.has(names[0]) ? names.slice(1) : names;
}

function identifierUse(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
  if (ts.isShorthandPropertyAssignment(parent)) return true;
  return !('name' in parent && parent.name === node);
}

function deterministicViolation(node: ts.Node): string | undefined {
  if (ts.isForInStatement(node)) return 'for…in has order-dependent object enumeration';
  if (ts.isIdentifier(node) && deterministicGlobals.has(node.text) && identifierUse(node)) {
    return node.text;
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const path = globalPath(node);
    const method = path.join('.');
    if (nondeterministicMethods.has(method) || (path.length === 1 && deterministicGlobals.has(method))) return method;
    if (path.length === 2 && path[1] === '[computed]' && ['Math', 'Date', 'performance'].includes(path[0])) return method;
  }
  if (ts.isVariableDeclaration(node) && node.initializer && ts.isObjectBindingPattern(node.name)) {
    const API = globalPath(node.initializer).join('.');
    if (node.name.elements.some((item) =>
      nondeterministicMethods.has(`${API}.${propertyName(item.propertyName ?? item.name)}`))) {
      return 'non-deterministic API destructuring';
    }
    if (globals.has(propertyPath(node.initializer)?.join('.') ?? '') &&
        node.name.elements.some((item) => deterministicGlobals.has(propertyName(item.propertyName ?? item.name) ?? ''))) {
      return 'global timer destructuring';
    }
  }
  if (ts.isNewExpression(node) && globalPath(node.expression).join('.') === 'Date' && !node.arguments?.length) return 'new Date()';
  return undefined;
}

function hotViolation(node: ts.Node): string | undefined {
  if (ts.isSpreadElement(node) || ts.isSpreadAssignment(node)) return 'spread allocation';
  if (ts.isArrayLiteralExpression(node) || ts.isObjectLiteralExpression(node)) return 'array/object allocation';
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) return 'closure allocation';
  if (ts.isNewExpression(node)) return 'constructor allocation';
  if (ts.isTemplateExpression(node)) return 'string interpolation';
  if (ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.PlusToken || node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken) &&
      [node.left, node.right].some((side) => ts.isStringLiteralLike(unwrap(side)) || ts.isTemplateExpression(unwrap(side)))) {
    return 'string concatenation';
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const path = globalPath(node);
    if (path[0] === 'JSON' || (path[0] === 'Array' && path[1] === 'from')) return path.join('.');
  }
  if (ts.isCallExpression(node)) {
    const names = propertyPath(node.expression);
    if (names && names.length >= 2 && hotMethods.has(names.at(-1)!)) return `.${names.at(-1)}()`;
    if (globalPath(node.expression).join('.') === 'Array') return 'Array() allocation';
  }
  return undefined;
}

function compilerOptions(root: string): ts.CompilerOptions {
  const file = join(root, 'tsconfig.json');
  if (!existsSync(file)) return { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
  const { config, error } = ts.readConfigFile(file, ts.sys.readFile);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  return ts.parseJsonConfigFileContent(config, ts.sys, root).options;
}

export function checkBoundaries(root: string, capabilities = loadCapabilityIds(root)): BoundaryIssue[] {
  const issues: BoundaryIssue[] = [];
  const files = globSync('src/**/*.ts', { cwd: root }).sort();
  const sourceFiles = new Map(files.map((file) => [
    file,
    ts.createSourceFile(join(root, file), readFileSync(join(root, file), 'utf8'), ts.ScriptTarget.Latest, true),
  ]));
  const options = compilerOptions(root);
  const resolutionCache = ts.createModuleResolutionCache(root, (path) => path, options);
  const report = (source: ts.SourceFile, node: ts.Node, message: string) => {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
    issues.push({ file: localPath(root, source.fileName), line: line + 1, column: character + 1, message });
  };

  const modules = new Set<string>();
  for (const file of files) {
    const directory = directoryFor(file);
    if (!directory) report(sourceFiles.get(file)!, sourceFiles.get(file)!, 'source file is outside a module directory');
    else if (!['src/contracts', 'src/kernel'].includes(directory)) modules.add(directory);
  }

  const deterministicModules = new Set<string>();
  const moduleIds = new Map<string, string>();
  for (const directory of modules) {
    const entry = `${directory}/index.ts`;
    const source = sourceFiles.get(entry);
    if (!source) {
      issues.push({ file: entry, line: 1, column: 1, message: 'module requires index.ts exporting exactly one ModuleDef' });
      continue;
    }
    const exported = source.statements.filter((statement) =>
      ts.isExportDeclaration(statement) || ts.isExportAssignment(statement) ||
      (ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)));
    const [statement] = exported;
    const declaration = statement && ts.isVariableStatement(statement) &&
      (statement.declarationList.flags & ts.NodeFlags.Const) &&
      statement.declarationList.declarations.length === 1 ? statement.declarationList.declarations[0] : undefined;
    const value = declaration?.initializer && unwrap(declaration.initializer);
    if (exported.length !== 1 || !declaration || !ts.isIdentifier(declaration.name) ||
        declaration.name.text !== 'module' || declaration.type?.getText(source) !== 'ModuleDef' ||
        !value || !ts.isObjectLiteralExpression(value)) {
      report(source, statement ?? source, 'index.ts must export only `export const module: ModuleDef` with a literal manifest');
      continue;
    }
    const fields = new Map<string, ts.Expression>();
    for (const field of value.properties) {
      const name = propertyName(field.name);
      if (ts.isSpreadAssignment(field) || name === undefined) {
        report(source, field, 'ModuleDef manifest fields must be statically named without spreads');
      } else if (ts.isPropertyAssignment(field)) {
        if (fields.has(name)) report(source, field, `duplicate ModuleDef manifest field: ${name}`);
        fields.set(name, unwrap(field.initializer));
      } else if (['id', 'capabilities', 'deterministic'].includes(name)) {
        report(source, field, `ModuleDef manifest field '${name}' must use a literal initializer`);
      }
    }
    const id = fields.get('id');
    const expected = directory.split('/').at(-1)!;
    if (!id || !ts.isStringLiteralLike(id) || id.text !== expected) {
      report(source, id ?? declaration, `module id must equal its directory name '${expected}'`);
    } else {
      const existing = moduleIds.get(id.text);
      if (existing) report(source, id, `duplicate module id '${id.text}' (also in ${existing})`);
      moduleIds.set(id.text, directory);
    }
    const cap = fields.get('capabilities');
    if (cap && !ts.isArrayLiteralExpression(cap)) {
      report(source, cap, 'module capabilities must be a literal array of known IDs');
    } else if (cap) {
      for (const element of cap.elements) {
        if (!ts.isStringLiteralLike(element) || !capabilities.has(element.text)) {
          report(source, element, `unknown or non-literal module capability ${element.getText(source)}`);
        }
      }
    }
    const deterministic = fields.get('deterministic');
    if (deterministic?.kind === ts.SyntaxKind.TrueKeyword) deterministicModules.add(directory);
    if (deterministic && ![ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(deterministic.kind)) {
      report(source, deterministic, 'deterministic manifest field must be a boolean literal');
    }
  }

  for (const [file, source] of sourceFiles) {
    const directory = directoryFor(file);
    const header = source.text.slice(0, source.statements[0]?.getStart(source) ?? source.text.length);
    const marker = (tag: string) => new RegExp(`^\\s*(?://|/\\*{1,2}|\\*)\\s*@${tag}(?:\\s|$)`, 'm').test(header);
    const deterministic = (directory !== undefined && deterministicModules.has(directory)) || marker('deterministic');
    const fileHot = marker('hot');
    const exceptionLines = new Set<number>();
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, source.text);
    for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
      if (token !== ts.SyntaxKind.SingleLineCommentTrivia) continue;
      const match = scanner.getTokenText().match(/^\/\/\s*@hot-allow(?:\s+(\S.*))?\s*$/);
      if (!match) continue;
      const position = scanner.getTokenStart();
      const { line, character } = source.getLineAndCharacterOfPosition(position);
      if (match[1]) {
        const followsCode = source.text.slice(position - character, position).trim().length > 0;
        exceptionLines.add(followsCode ? line : line + 1);
      } else {
        issues.push({ file, line: line + 1, column: character + 1, message: '@hot-allow requires a reason' });
      }
    }

    function inspectDependency(node: ts.Node) {
      if (!ts.isStringLiteralLike(node)) {
        report(source, node, 'module imports must have a static string specifier');
        return;
      }
      const specifier = node.text;
      const target = ts.resolveModuleName(specifier, source.fileName, options, ts.sys, resolutionCache).resolvedModule;
      if (target?.isExternalLibraryImport) return;
      const repositoryPath = target ? localPath(root, target.resolvedFileName) : undefined;
      if (!repositoryPath) {
        if (specifier.startsWith('.') || isAbsolute(specifier) || specifier.startsWith('src/')) {
          report(source, node, `cannot resolve local dependency '${specifier}'`);
        }
        return;
      }
      const targetDirectory = directoryFor(repositoryPath);
      const kernelIndex = repositoryPath === 'src/kernel/index.ts';
      if (targetDirectory === 'src/contracts') return;
      if (directory === 'src/contracts') {
        report(source, node, `contracts cannot depend on '${repositoryPath}'`);
      } else if (directory === 'src/kernel') {
        if (targetDirectory !== 'src/kernel') report(source, node, `kernel cannot depend on '${repositoryPath}'`);
      } else if (targetDirectory !== directory && !kernelIndex) {
        report(source, node, `cross-boundary dependency '${repositoryPath}'; use a contracts service or src/kernel/index.ts`);
      }
    }

    function visit(node: ts.Node, hot: boolean) {
      const dependency = moduleSpecifier(node);
      if (dependency) inspectDependency(dependency);
      if (deterministic) {
        const violation = deterministicViolation(node);
        if (violation) report(source, node, `non-deterministic operation: ${violation}`);
      }

      if (hot) {
        const violation = hotViolation(node);
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line;
        if (violation && !exceptionLines.has(line)) report(source, node, `hot path operation: ${violation}`);
      }
      const hasHotTag = ts.getJSDocTags(node).some((tag) => tag.tagName.text === 'hot');
      ts.forEachChild(node, (child) => visit(child, hot || hasHotTag));
    }
    visit(source, fileHot);
  }
  return issues;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const issues = checkBoundaries(root);
  for (const issue of issues) console.error(`${issue.file}:${issue.line}:${issue.column}: ${issue.message}`);
  if (issues.length > 0) process.exitCode = 1;
  else console.log('TypeScript module boundaries, manifests, and annotated paths passed');
}
