import { dirname, join, relative, sep } from 'node:path';
import * as ts from 'typescript/ast';
import {
  API,
  type Checker,
  formatDiagnostics,
  IndexKind,
  ModuleKind,
  type ModuleResolver,
  type Program,
  type Snapshot,
  type Symbol as CodeSymbol,
  SymbolFlags,
  type Type,
  TypeFlags,
} from 'typescript/sync';

// Finds violations of the rules of docs/development/rules-and-checks.md in the code of src/, through
// the TypeScript compiler API and its type checker. Each function returns one line per violation, without a line number, so that
// the known ones in source-rules.spec.ts stay valid when code moves within its file.

const ROOT = process.cwd();

export interface Source {
  files: ts.SourceFile[];
  checker: Checker;
  program: Program;
  snapshot: Snapshot;
  resolver: ModuleResolver;
}

/** The compiler: a process of its own, which answers the questions about the code and ends with this one. */
let compiler: API | undefined;

/** The code of src/, with `extra` files (path from the repository root to content) added to it. */
export function loadSource(extra: Record<string, string> = {}, previous?: Source): Source {
  compiler ??= new API({ cwd: ROOT });
  const config = compiler.parseConfigFile(join(ROOT, 'tsconfig.json'));
  if (config.errors.length > 0) throw new Error(formatDiagnostics(config.errors, compiler));
  const files = Object.fromEntries(
    Object.entries(extra).map(([path, text]) => [toPosix(join(ROOT, path)), text]),
  );
  const rootFiles = [
    ...config.fileNames.filter((path) => pathOf(path).startsWith('src/')),
    ...Object.keys(files),
  ];
  const changes = {
    createPrograms: [{ rootFiles, compilerOptions: { ...config.options, noEmit: true } }],
    fileSystem: { kind: 'layer', files },
  } as const;
  const snapshot = previous ? previous.snapshot.update(changes) : compiler.createSnapshot(changes);
  const program = snapshot.operation.createdPrograms[0];
  return {
    snapshot,
    program,
    checker: program.getProject().checker,
    resolver: compiler.createModuleResolver(config.options),
    files: program
      .getSourceFileNames()
      .filter((path) => pathOf(path).startsWith('src/'))
      .map((path) => program.getSourceFile(path)!),
  };
}

const toPosix = (path: string): string => path.split(sep).join('/');
/** A path from the repository root, with forward slashes. */
const pathOf = (path: string): string => toPosix(relative(ROOT, path));

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}

function collect(
  source: Source,
  find: (node: ts.Node, path: string) => string | readonly string[] | undefined,
): string[] {
  const found: string[] = [];
  for (const file of source.files) {
    const path = pathOf(file.fileName);
    walk(file, (node) => found.push(...[find(node, path) ?? []].flat()));
  }
  return found.sort();
}

// ---------------------------------------------------------------------------------------- layers

/** The module a node names: an import or re-export, with or without `type`, a dynamic import, an import type or a `require`. */
function moduleOf(node: ts.Node): string | undefined {
  let name: ts.Node | undefined;
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) name = node.moduleSpecifier;
  else if (ts.isExternalModuleReference(node)) name = node.expression;
  else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
    name = node.argument.literal;
  else if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      node.expression.getText() === 'require')
  )
    name = node.arguments[0];
  return name && ts.isStringLiteralLikeNode(name) ? name.text : undefined;
}

/** Imports that a layer may not have: the layer, and what it may not import, with a slash at its end. */
const FORBIDDEN_IMPORTS: ReadonlyArray<readonly [layer: RegExp, imported: RegExp]> = [
  [/^src\/domain\//, /^src\/(?!domain\/)|^@nestjs\/|^pg\//],
  // The configuration and the shared helpers are below every other layer but the domain.
  [/^src\/config\//, /^src\/(?!config\/|domain\/)/],
  [/^src\/common\//, /^src\/(?!common\/|config\/|domain\/)/],
  [/^src\/infrastructure\//, /^src\/api\//],
  [/^src\/auth\//, /^src\/infrastructure\/db\//],
  [/^src\/infrastructure\/db\//, /^src\/auth\//],
];

export function forbiddenImports(source: Source): string[] {
  return collect(source, (node, path) => {
    const module = moduleOf(node);
    if (module === undefined) return undefined;
    const target = module.startsWith('.') ? pathOf(join(ROOT, dirname(path), module)) : module;
    return FORBIDDEN_IMPORTS.some(
      ([layer, imported]) => layer.test(path) && imported.test(`${target}/`),
    )
      ? `${path} imports ${target}`
      : undefined;
  });
}

/**
 * What a module of src/ loads when it runs, directly and through what it loads: the files of the
 * repository, as paths from its root, and the packages, as their specifiers. An import that is only
 * of types is left out, as the compilers leave it out: `import type`, `export type … from`, an
 * import type node, and an import or re-export whose bindings are all types, by a `type` of their
 * own or because what they name is no value. A value that a module imports and uses only as a type
 * counts as loaded, though the compilers leave that import out too: write `import type` for it.
 */
export function loadedModules(source: Source, entry: string): string[] {
  const { checker, program, resolver, snapshot } = source;
  const isType = (binding: ts.ImportSpecifier | ts.ExportSpecifier | ts.ImportClause): boolean => {
    if (!ts.isImportClause(binding) && binding.isTypeOnly) return true;
    const symbol = binding.name && checker.getSymbolAtLocation(binding.name);
    const target =
      symbol && symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    return target !== undefined && (target.flags & SymbolFlags.Value) === 0;
  };
  const onlyTypes = (node: ts.Node): boolean => {
    if (ts.isImportTypeNode(node)) return true;
    if (ts.isExternalModuleReference(node))
      return ts.isImportEqualsDeclaration(node.parent) && node.parent.isTypeOnly;
    if (ts.isExportDeclaration(node))
      return (
        node.isTypeOnly ||
        (node.exportClause !== undefined &&
          ts.isNamedExports(node.exportClause) &&
          node.exportClause.elements.every(isType))
      );
    if (!ts.isImportDeclaration(node) || !node.importClause) return false;
    const clause = node.importClause;
    if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return true;
    const bindings = clause.namedBindings;
    return (
      (!clause.name || isType(clause)) &&
      (!bindings || (ts.isNamedImports(bindings) && bindings.elements.every(isType)))
    );
  };
  /** The file a relative module names, as Node's `require` finds it. */
  const fileOf = (module: string, from: string): string | undefined => {
    const { resolvedModule } = resolver.resolveModuleName(
      module,
      dirname(join(ROOT, from)),
      ModuleKind.CommonJS,
      { snapshot },
    );
    return resolvedModule && pathOf(resolvedModule.resolvedFileName);
  };

  const loaded = new Set<string>([entry]);
  const work = [entry];
  for (let path = work.pop(); path !== undefined; path = work.pop()) {
    const file = program.getSourceFile(join(ROOT, path));
    if (!file) throw new Error(`${path} is not in the program`);
    walk(file, (node) => {
      const module = moduleOf(node);
      if (module === undefined || onlyTypes(node)) return;
      if (!module.startsWith('.')) {
        loaded.add(module);
        return;
      }
      const target = fileOf(module, path);
      if (target === undefined) loaded.add(`${module} (not found from ${path})`);
      else if (!loaded.has(target)) {
        loaded.add(target);
        work.push(target);
      }
    });
  }
  return [...loaded].sort();
}

// ------------------------------------------------------------------------------------------- SQL

/** The repositories, and the adapters that hold SQL without being called a repository. */
const SQL_FILES =
  /^src\/(infrastructure|validation\/shacl)\/(.*\/)?[^/]+\.repository\.ts$|^src\/infrastructure\/db\/database\.service\.ts$|^src\/validation\/shacl\/core-dataset\.ts$/;
/**
 * A statement, or a part of one with a quoted name, in a text with single spaces. In upper case
 * anywhere in the text; in lower case, where English has the same words, only at its start, and so
 * are the statements of a transaction, which a message may name.
 */
const SQL =
  /(^|[\s(;])(SELECT |INSERT INTO |UPDATE (\S+ ){1,3}SET |DELETE FROM |MERGE INTO |TRUNCATE |LOCK TABLE |(CREATE|ALTER|DROP) [A-Z]+ |SET (LOCAL |ROLE |\w+ (=|TO) )|WITH (RECURSIVE )?"|(FROM|JOIN|INTO|WHERE|AND|ON|ORDER BY|GROUP BY) ")|\bpg_\w+\(|^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|START TRANSACTION)\b|^(select |insert into |update \S+ set |delete from |truncate )/;

/** The text of a literal, a template (`…` for what it fills in) or a concatenation of them. */
function textOf(node: ts.Node): string {
  if (ts.isStringLiteralLikeNode(node)) return node.text;
  if (ts.isTemplateExpression(node))
    return node.head.text + node.templateSpans.map((span) => '…' + span.literal.text).join('');
  if (isConcatenation(node)) return textOf(node.left) + textOf(node.right);
  return '…';
}
const isConcatenation = (node: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const start = (text: string): string => oneLine(text).slice(0, 70);

/** The text of a whole literal, template or concatenation that is SQL. */
function sqlOf(node: ts.Node): string | undefined {
  if (
    !(ts.isStringLiteralLikeNode(node) || ts.isTemplateExpression(node) || isConcatenation(node)) ||
    isConcatenation(node.parent)
  )
    return undefined;
  const text = textOf(node);
  return SQL.test(oneLine(text)) ? text : undefined;
}

export function sqlOutsideAdapters(source: Source): string[] {
  return collect(source, (node, path) => {
    const text = SQL_FILES.test(path) ? undefined : sqlOf(node);
    return text === undefined ? undefined : `${path}: ${start(text)}`;
  });
}

/**
 * The methods, functions and constants of src/ that hold SQL or call `query()`, each once:
 * `Class.method`, or the name of what is declared outside a class.
 */
export function sqlHolders(source: Source): string[] {
  const nameOf = (node: ts.Node): string | undefined => {
    let name: string | undefined;
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (ts.isClassElement(parent))
        name = ts.getNameOfDeclaration(parent)?.getText() ?? 'constructor';
      else if (ts.isClassDeclaration(parent)) return `${parent.name?.text}.${name}`;
      else if (
        (ts.isFunctionDeclaration(parent) || ts.isVariableDeclaration(parent)) &&
        (ts.isSourceFile(parent.parent) || ts.isSourceFile(parent.parent.parent.parent))
      )
        return parent.name?.getText();
    }
    return undefined;
  };
  return [
    ...new Set(
      collect(source, (node, path) => {
        const runs =
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'query';
        return runs || sqlOf(node) !== undefined
          ? (nameOf(node) ?? `${path}: ${start(node.getText())}`)
          : undefined;
      }),
    ),
  ].sort();
}

// ------------------------------------------------------------------------------------- injection

const decoratorsOf = (node: ts.Node): string[] =>
  (ts.canHaveDecorators(node) ? (node.modifiers ?? []) : [])
    .flatMap((modifier) => (ts.isDecorator(modifier) ? [modifier.expression] : []))
    .map((expression) =>
      (ts.isCallExpression(expression) ? expression.expression : expression).getText(),
    );

/** Whether Nest fills the parameters of a constructor. */
const isInjectable = (constructor: ts.ConstructorDeclaration): boolean =>
  decoratorsOf(constructor.parent).length > 0 ||
  constructor.parameters.some((parameter) => decoratorsOf(parameter).includes('Inject'));

/** Constructor parameters of an injectable that may be undefined or have a default, without `@Optional()`: Nest always fills them or fails. */
export function optionalInjections(source: Source): string[] {
  return collect(source, (node, path) => {
    if (!ts.isConstructorDeclaration(node) || !isInjectable(node)) return undefined;
    return node.parameters
      .filter(
        (parameter) =>
          !decoratorsOf(parameter).includes('Optional') &&
          (parameter.questionToken ||
            parameter.initializer ||
            hasFlag(source.checker.getTypeAtLocation(parameter), TypeFlags.Undefined)),
      )
      .map(
        (parameter) =>
          `${path}: ${(ts.isClassLikeDeclaration(node.parent) && node.parent.name?.text) || 'class'}.${parameter.name.getText()}`,
      );
  });
}

/** The members of a union, or the type itself. */
const partsOf = (type: Type): readonly Type[] => (type.isUnionType() ? type.getTypes() : [type]);
const hasFlag = (type: Type, flag: TypeFlags): boolean =>
  partsOf(type).some((part) => (part.flags & flag) !== 0);

function unwrap(node: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(node) ||
    ts.isAssertionExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isAwaitExpression(node)
    ? unwrap(node.expression)
    : node;
}

/**
 * `x as Partial<…>` where x is an injected collaborator: a constructor parameter of an injectable, or
 * a constant that holds one. It asks whether a method exists that the injected class always has. The
 * same cast of anything else is a type guard: the socket, the stream or the server that a library
 * hands over is typed wider than what it may be.
 */
export function probedCollaborators(source: Source): string[] {
  const injected = (node: ts.Expression): boolean => {
    const expression = unwrap(node);
    const declaration = source.checker
      .getSymbolAtLocation(ts.isPropertyAccessExpression(expression) ? expression.name : expression)
      ?.valueDeclaration?.resolve();
    if (!declaration) return false;
    if (ts.isParameterDeclaration(declaration))
      return ts.isConstructorDeclaration(declaration.parent) && isInjectable(declaration.parent);
    return (
      ts.isVariableDeclaration(declaration) &&
      declaration.initializer !== undefined &&
      injected(declaration.initializer)
    );
  };
  return collect(source, (node, path) =>
    ts.isAssertionExpression(node) &&
    /\bPartial</.test(node.type.getText()) &&
    injected(node.expression)
      ? `${path}: ${node.getText()}`
      : undefined,
  );
}

// ------------------------------------------------------------------------------------- constants

/** Each place in a string, template, number or bigint of src/ where `pattern` matches, with the text it matched. */
export function literals(source: Source, pattern: RegExp): string[] {
  return collect(source, (node, path) => {
    const literal =
      ts.isStringLiteralLikeNode(node) ||
      ts.isNumericLiteral(node) ||
      ts.isBigIntLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddleOrTemplateTail(node);
    if (!literal) return undefined;
    // TypeScript writes a number without separators and in decimal, whatever the source has, except a hexadecimal bigint.
    const text = ts.isBigIntLiteral(node) ? String(BigInt(node.text.slice(0, -1))) : node.text;
    return [...text.matchAll(pattern)].map(([match]) => `${path}: ${match}`);
  });
}

/**
 * Each regular expression, string or template of src/ outside `home` that holds the text of one of
 * `patterns` without its anchors (`^`, `$`): a copy of a lexical form that its declaration in
 * `home` should give. A template is read as it is cooked, where an ordinary template's `\\d` is
 * `\d`, and as it is written, as a `String.raw` template gives it. One line per copy: the file and
 * the name of the pattern.
 */
export function patternCopies(
  source: Source,
  patterns: Readonly<Record<string, RegExp>>,
  home: string,
): string[] {
  const bodies = Object.entries(patterns).map(
    ([name, pattern]) => [name, pattern.source.replace(/^\^|\$$/g, '')] as const,
  );
  return collect(source, (node, path) => {
    if (path === home) return undefined;
    let texts: string[];
    if (ts.isRegularExpressionLiteral(node))
      texts = [node.text.slice(1, node.text.lastIndexOf('/'))];
    else if (ts.isStringLiteral(node)) texts = [node.text];
    else if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateLiteralToken(node))
      texts = [node.text, node.getText()];
    else return undefined;
    return bodies
      .filter(([, body]) => texts.some((text) => text.includes(body)))
      .map(([name]) => `${path}: ${name}`);
  });
}

// ------------------------------------------------------------------------------------ line width

/**
 * Lines of src/ longer than `width` characters that are long for more than a string, a template
 * (with its substitutions) or a regular expression, which the formatter leaves as they are: those
 * that are longer also without the characters of those, and those with a comment that ends beyond
 * the width. What is left is a comment or code the formatter did not format. One line per
 * violation: the file and the start of the line.
 */
export function longLines(source: Source, width: number): string[] {
  return source.files.flatMap((file) => longLinesOf(file, width)).sort();
}

function longLinesOf(file: ts.SourceFile, width: number): string[] {
  const found: string[] = [];
  const spans: Array<[number, number]> = [];
  walk(file, (node) => {
    if (
      ts.isStringLiteralLikeNode(node) ||
      ts.isTemplateExpression(node) ||
      ts.isRegularExpressionLiteral(node)
    ) {
      const [from, to] = [node.getStart(file), node.getEnd()];
      // A literal inside a substitution of a template is already counted with the template.
      const outer = spans.at(-1);
      if (outer && from < outer[1]) outer[1] = Math.max(outer[1], to);
      else spans.push([from, to]);
    }
  });
  // Comments lie between tokens, also between those that are no node of their own, such as a comma.
  const comments = new Map<number, number>();
  const comment = (from: number, to: number) => void comments.set(from, to);
  const tokens = (node: ts.Node): void => {
    for (const child of node.getChildren(file)) {
      if (child.kind >= ts.SyntaxKind.FirstJSDocNode && child.kind <= ts.SyntaxKind.LastJSDocNode)
        continue;
      if (child.kind >= ts.SyntaxKind.FirstToken && child.kind <= ts.SyntaxKind.LastToken) {
        ts.forEachLeadingCommentRange(file.text, child.pos, comment);
        ts.forEachTrailingCommentRange(file.text, child.end, comment);
      } else tokens(child);
    }
  };
  tokens(file);
  let start = 0;
  for (const line of file.text.split('\n')) {
    const end = start + line.length;
    if (line.length > width) {
      const literal = spans.reduce(
        (sum, [from, to]) => sum + Math.max(0, Math.min(to, end) - Math.max(from, start)),
        0,
      );
      const commentBeyond = [...comments].some(
        ([from, to]) => from < end && to > start && Math.min(to, end) - start > width,
      );
      if (line.length - literal > width || commentBeyond)
        found.push(`${pathOf(file.fileName)}: ${line.trim().slice(0, 60)}`);
    }
    start = end + 1;
  }
  return found;
}

// ----------------------------------------------------------------------------- spreads into push

/**
 * The spread arguments of the calls of `push` in src/: such a call gets each element of the list as
 * an argument, and V8 refuses a call with more than about 125,000 arguments (#300). One line per
 * spread: the file and the start of what it spreads.
 */
export function spreadsIntoPush(source: Source): string[] {
  return collect(source, (node, path) =>
    ts.isSpreadElement(node) &&
    ts.isCallExpression(node.parent) &&
    ts.isPropertyAccessExpression(node.parent.expression) &&
    node.parent.expression.name.text === 'push'
      ? `${path}: ${start(node.getText())}`
      : undefined,
  );
}

// ------------------------------------------------------------------------------------------ logs

const LOG_METHODS = new Set(['log', 'info', 'warn', 'error', 'debug', 'verbose', 'trace', 'fatal']);
const LOGGERS = new Set(['Logger', 'ConsoleLogger', 'LoggerService', 'Console']);
const ESCAPING = new Set(['escapeLogText', 'stackForLog']);
const LOG_TEXT = 'src/common/log-text.ts';

/** The parameters of the functions entered so far, with the error texts each one holds, and those it gives when it is written as text. */
type Scope = ReadonlyMap<CodeSymbol, { held: string[]; written: string[] }>;

/**
 * Logger calls that receive the text of an error without `escapeLogText` or `stackForLog`: its
 * message, its stack, or the error itself as text; one line per call, with every such text. The text
 * is followed through constants, assignments, `push`, the results of functions in src/ and of
 * callbacks, and parameters to the calls that fill them, also a callback that a function passes on
 * to another. An object literal is followed as a whole, not by the property that is read from it.
 */
export function unescapedErrorsInLogs(source: Source): string[] {
  const { checker } = source;
  // The search asks the same of a node many times, and each question is a request to the compiler's process.
  const remember = <N extends ts.Node, T>(ask: (node: N) => T): ((node: N) => T) => {
    const answers = new Map<N, T>();
    return (node) => {
      if (!answers.has(node)) answers.set(node, ask(node));
      return answers.get(node)!;
    };
  };
  const symbolOf = remember((node: ts.Node): CodeSymbol | undefined => {
    const symbol = checker.getSymbolAtLocation(node);
    return symbol && symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  });
  /** What an assignment to `node` fills: its symbol or, as every key of an index signature has the same one, that and the key. */
  const targetOf = (node: ts.Node): CodeSymbol | string | undefined => {
    const symbol = symbolOf(node);
    return symbol?.escapedName === ts.InternalSymbolName.Index &&
      ts.isPropertyAccessExpression(node)
      ? `${symbol.id}.${node.name.text}`
      : symbol;
  };

  const calls = new Map<CodeSymbol, ts.CallExpression[]>();
  /** The calls that a value is an argument of, by name, and at which position. */
  const passed = new Map<CodeSymbol, [call: ts.CallExpression, index: number][]>();
  const assignments = new Map<CodeSymbol | string, ts.Expression[]>();
  const add = <K, T>(map: Map<K, T[]>, key: K | undefined, ...items: T[]) =>
    key && map.set(key, [...(map.get(key) ?? []), ...items]);
  for (const file of source.files) {
    walk(file, (node) => {
      if (ts.isCallExpression(node)) add(calls, symbolOf(node.expression), node);
      if (ts.isCallExpression(node))
        node.arguments.forEach((argument, index) => {
          if (ts.isIdentifier(argument)) add(passed, symbolOf(argument), [node, index]);
        });
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'push'
      )
        add(assignments, targetOf(node.expression.expression), ...node.arguments);
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      )
        add(assignments, targetOf(node.left), node.right);
    });
  }

  /** An `Error`, a list of them, or a value that may be one because its type says nothing about it. */
  const mayBeError = remember((node: ts.Node): boolean =>
    [node, unwrap(node as ts.Expression)].some((expression) => {
      const type = checker.getTypeAtLocation(expression);
      return [type, checker.getIndexTypeOfType(type, IndexKind.Number) ?? type].some(
        (one) =>
          hasFlag(one, TypeFlags.Any | TypeFlags.Unknown) ||
          partsOf(one).some((part) =>
            ['name', 'message', 'stack'].every((property) =>
              checker.getPropertyOfType(part, property),
            ),
          ),
      );
    }),
  );

  /** The function of src/ that an expression is or names. */
  const functionOf = (node: ts.Node): ts.FunctionLikeDeclaration | undefined => {
    for (const declaration of ts.isFunctionLike(node)
      ? [node]
      : (symbolOf(node)?.declarations ?? []).map((handle) => handle.resolve())) {
      const candidate =
        declaration &&
        (ts.isVariableDeclaration(declaration) || ts.isPropertyDeclaration(declaration))
          ? declaration.initializer
          : declaration;
      if (
        candidate &&
        ts.isFunctionLikeDeclaration(candidate) &&
        candidate.body &&
        pathOf(candidate.getSourceFile().fileName).startsWith('src/')
      )
        return candidate;
    }
    return undefined;
  };
  const functionName = (fn: ts.FunctionLikeDeclaration): ts.Node | undefined =>
    ts.isArrowFunction(fn) || ts.isConstructorDeclaration(fn) ? undefined : fn.name;
  const resultsOf = (fn: ts.FunctionLikeDeclaration): ts.Expression[] => {
    if (!fn.body) return [];
    if (!ts.isBlock(fn.body)) return [fn.body];
    const results: ts.Expression[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isFunctionLike(node)) return;
      if (ts.isReturnStatement(node) && node.expression) results.push(node.expression);
      node.forEachChild(visit);
    };
    visit(fn.body);
    return results;
  };
  /** What fills a parameter whose function was not entered through a call: the arguments of every call of it. */
  const argumentsFor = (parameter: ts.ParameterDeclaration): ts.Expression[] => {
    const fn = parameter.parent as ts.FunctionLikeDeclaration;
    const index = fn.parameters.indexOf(parameter);
    const name =
      ts.isVariableDeclaration(fn.parent) || ts.isPropertyDeclaration(fn.parent)
        ? fn.parent.name
        : functionName(fn);
    const callers = name ? (calls.get(symbolOf(name)!) ?? []) : [];
    // A callback given to a function of src/: the calls of the parameter that holds it there.
    if (ts.isCallExpression(fn.parent)) {
      const holder = functionOf(fn.parent.expression)?.parameters[
        fn.parent.arguments.indexOf(fn as unknown as ts.Expression)
      ];
      if (holder) callers.push(...callsOf(holder, new Set()));
    }
    return callers.flatMap((call) => call.arguments[index] ?? []);
  };
  /** The calls of a parameter that holds a callback, and of those it is passed on to in src/. */
  const callsOf = (
    holder: ts.ParameterDeclaration,
    seen: Set<ts.ParameterDeclaration>,
  ): ts.CallExpression[] => {
    if (seen.has(holder)) return [];
    seen.add(holder);
    const symbol = symbolOf(holder.name)!;
    return [
      ...(calls.get(symbol) ?? []),
      ...(passed.get(symbol) ?? []).flatMap(([call, index]) => {
        const next = functionOf(call.expression)?.parameters[index];
        return next ? callsOf(next, seen) : [];
      }),
    ];
  };

  const visiting = new Set<ts.Node>();
  const all = (
    nodes: ReadonlyArray<ts.Expression | undefined>,
    find: (node: ts.Expression) => string[],
  ): string[] => nodes.flatMap((node) => (node ? find(node) : []));
  /** The unescaped error texts that become part of a line when `node` is written as text. */
  const written = (node: ts.Expression, scope: Scope): string[] => {
    const entered = scope.get(symbolOf(unwrap(node))!);
    if (entered) return entered.written;
    const held = errorTexts(node, scope);
    return held.length > 0 || !mayBeError(node) ? held : [node.getText()];
  };

  /** The unescaped error texts that `node` holds, as the code that takes them from the error. */
  const errorTexts = (expression: ts.Expression, scope: Scope): string[] => {
    const node = unwrap(expression);
    if (visiting.has(node) || !hasText(node)) return [];
    visiting.add(node);
    try {
      if (ts.isPropertyAccessExpression(node)) {
        if (['message', 'stack'].includes(node.name.text) && mayBeError(node.expression))
          return [node.getText()];
        return all(assignments.get(targetOf(node)!) ?? [], (value) => errorTexts(value, scope));
      }
      if (ts.isTemplateExpression(node))
        return all(
          node.templateSpans.map((span) => span.expression),
          (span) => written(span, scope),
        );
      if (isConcatenation(node))
        return all([node.left, node.right], (side) => written(side, scope));
      if (ts.isBinaryExpression(node))
        return all([node.left, node.right], (side) => errorTexts(side, scope));
      if (ts.isConditionalExpression(node))
        return all([node.whenTrue, node.whenFalse], (branch) => errorTexts(branch, scope));
      if (ts.isArrayLiteralExpression(node))
        return all(
          node.elements.map((element) =>
            ts.isSpreadElement(element) ? element.expression : element,
          ),
          (element) => written(element, scope),
        );
      if (ts.isObjectLiteralExpression(node)) {
        return all(
          node.properties.map((property) =>
            ts.isPropertyAssignment(property)
              ? property.initializer
              : ts.isShorthandPropertyAssignment(property)
                ? (property.name as ts.Identifier)
                : ts.isSpreadAssignment(property)
                  ? property.expression
                  : undefined,
          ),
          (value) => written(value, scope),
        );
      }
      if (ts.isCallExpression(node)) return resultOf(node, scope);
      return ts.isIdentifier(node) ? valueOf(node, scope) : [];
    } finally {
      visiting.delete(node);
    }
  };
  const hasText = remember((node: ts.Expression): boolean => {
    const type = checker.getTypeAtLocation(node);
    return !partsOf(type).every(
      (part) =>
        part.flags &
        (TypeFlags.NumberLike |
          TypeFlags.BooleanLike |
          TypeFlags.BigIntLike |
          TypeFlags.Undefined |
          TypeFlags.Null),
    );
  });
  /** What a function of src/ returns for parameters with these values. With a second argument, escapeLogText keeps line breaks; that of stackForLog is the bound of its first line. */
  const enter = (
    fn: ts.FunctionLikeDeclaration,
    argumentCount: number,
    values: ReadonlyArray<{ held: string[]; written: string[] }>,
    scope: Scope,
  ): string[] => {
    const name = functionName(fn)?.getText() ?? '';
    if (
      (argumentCount === 1 || name === 'stackForLog') &&
      ESCAPING.has(name) &&
      pathOf(fn.getSourceFile().fileName) === LOG_TEXT
    )
      return [];
    const inner = new Map(scope);
    values.forEach((value, index) => {
      const symbol = fn.parameters[index] && symbolOf(fn.parameters[index].name);
      if (symbol) inner.set(symbol, value);
    });
    return all(resultsOf(fn), (result) => errorTexts(result, inner));
  };
  const resultOf = (call: ts.CallExpression, scope: Scope): string[] => {
    const fn = functionOf(call.expression);
    if (fn) {
      return enter(
        fn,
        call.arguments.length,
        fn.parameters.map((parameter, index) => {
          const given = call.arguments.slice(
            index,
            parameter.dotDotDotToken ? undefined : index + 1,
          );
          return {
            held: all(given, (argument) => errorTexts(argument, scope)),
            written: all(given, (argument) => written(argument, scope)),
          };
        }),
        scope,
      );
    }
    // A function of a library, such as String(error), text.slice(…) or errors.map(…), which gives its callback what the list holds.
    const receiver = ts.isPropertyAccessExpression(call.expression) ? call.expression : undefined;
    const held = receiver ? written(receiver.expression, scope) : [];
    const callbacks = call.arguments.flatMap((argument) => functionOf(argument) ?? []);
    return [
      ...(callbacks.length > 0 && ['map', 'flatMap'].includes(receiver?.name.text ?? '')
        ? []
        : held),
      ...callbacks.flatMap((callback) => enter(callback, 1, [{ held, written: held }], scope)),
      ...all(call.arguments, (argument) => written(argument, scope)),
    ];
  };
  const valueOf = (node: ts.Identifier, scope: Scope): string[] => {
    const symbol = ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : symbolOf(node);
    const declaration = symbol?.valueDeclaration?.resolve();
    if (!symbol || !declaration) return [];
    const entered = scope.get(symbol);
    if (entered) return entered.held;
    if (ts.isBindingElement(declaration)) {
      const name = (declaration.propertyName ?? declaration.name)?.getText() ?? '';
      const pattern = declaration.parent;
      const holder = (ts.hasInitializer(pattern.parent) && pattern.parent.initializer) || pattern;
      return ['message', 'stack'].includes(name) && mayBeError(holder)
        ? [`${holder.getText()}.${name}`]
        : [];
    }
    const list =
      ts.isVariableDeclaration(declaration) && ts.isForOfStatement(declaration.parent.parent)
        ? declaration.parent.parent.expression
        : undefined;
    const values = [
      ...(assignments.get(symbol) ?? []),
      ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined,
      list,
      ...(ts.isParameterDeclaration(declaration) ? argumentsFor(declaration) : []),
    ];
    return all(values, (value) => errorTexts(value, scope));
  };

  return collect(source, (node, path) => {
    if (
      !ts.isCallExpression(node) ||
      !ts.isPropertyAccessExpression(node.expression) ||
      !LOG_METHODS.has(node.expression.name.text)
    )
      return undefined;
    const receiver = checker.getNonNullableType(
      checker.getTypeAtLocation(node.expression.expression),
    );
    if (!LOGGERS.has(receiver.getSymbol()?.name ?? '')) return undefined;
    const texts = all(node.arguments, (argument) => [...new Set(written(argument, new Map()))]);
    if (texts.length === 0) return undefined;
    const line = textOf(node.arguments[0]!);
    return `${path}: "${start(line === '…' ? node.arguments[0]!.getText() : line)}" with ${texts.join(', ')}`;
  });
}
