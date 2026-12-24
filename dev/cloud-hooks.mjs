import { registerHooks } from 'node:module';

registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier.endsWith('server/src/app.js') ? new URL('./cloud-app.mjs', import.meta.url).href : specifier, context),
});
