// Lets Node run HD from its TypeScript sources: `npm run dev`, and the validation process when HD
// runs from the sources (`node -r ./scripts/register-typescript.cts <file>.ts`). Each `.ts` file is
// compiled with SWC as it is loaded, with the settings of tsconfig.json that matter at run time.
// Node's own type stripping refuses the decorators, and a runner based on esbuild emits no decorator
// metadata, so the ValidationPipe would find no DTO. It checks no types: `npm run typecheck` does.
const { readFileSync } = require('node:fs') as typeof import('node:fs');
const { transformSync } = require('@swc/core') as typeof import('@swc/core');
const { compilerOptions } = require('../tsconfig.json') as typeof import('../tsconfig.json');

type Compiled = NodeJS.Module & { _compile(code: string, filename: string): void };

process.setSourceMapsEnabled(true);

require.extensions['.ts'] = (module: NodeJS.Module, filename: string) => {
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    configFile: false,
    swcrc: false,
    sourceMaps: 'inline',
    module: { type: 'commonjs' },
    jsc: {
      target: compilerOptions.target.toLowerCase() as import('@swc/core').JscTarget,
      parser: { syntax: 'typescript', decorators: compilerOptions.experimentalDecorators },
      transform: {
        legacyDecorator: compilerOptions.experimentalDecorators,
        decoratorMetadata: compilerOptions.emitDecoratorMetadata,
      },
      keepClassNames: true,
    },
  });
  (module as Compiled)._compile(code, filename);
};
