// Re-exports for unit.test.ts: everything through the public entry points, so the test also
// proves the package surface (`@degen/sdk/core` and `@degen/sdk`) exports these names.
export * from '../src/core.ts';
export { CHAIN_ERRORS as CHAIN_ERRORS_FOR_TEST } from '../src/generated/errors.ts';
