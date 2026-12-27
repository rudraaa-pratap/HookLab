import { parseWebEnv, type WebEnv } from '@hooklab/shared';

let cachedEnv: WebEnv | null = null;

export function getWebEnv(): WebEnv {
  if (!cachedEnv) {
    cachedEnv = parseWebEnv(process.env);
  }
  return cachedEnv;
}
