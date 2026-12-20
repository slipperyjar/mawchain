/** Config values of the documented network for MDX pages: `{v.chainId}`, `{v['url.faucet']}`. */
import { chainInfo } from '@degen/config';
import { configValues } from './cfg.ts';

export const v = configValues(__DOCS_ENV__);

/** Keplr-compatible chain info of the documented network (01 §16), pretty-printed. */
export const chainInfoJson = JSON.stringify(chainInfo(__DOCS_ENV__), null, 2);
