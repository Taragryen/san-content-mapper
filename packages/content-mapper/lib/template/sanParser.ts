import { createRequire } from 'node:module';

// The default San entry disables parser diagnostics under NODE_ENV=production.
// Tooling needs the same syntax checks in editors and production CI builds.
const san: typeof import('san') = createRequire(import.meta.url)('san/dist/san.dev.js');
export const { parseTemplate, ExprType } = san;
