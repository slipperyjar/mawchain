/**
 * Client addresses: the IP allowlist of the internal API and the client IP behind reverse proxies.
 * Shared with the faucet (P09): the implementation lives in `@degen/service-shared/net`.
 */
export { clientIp, ipAllowlist, proxyTrust } from '@degen/service-shared';
