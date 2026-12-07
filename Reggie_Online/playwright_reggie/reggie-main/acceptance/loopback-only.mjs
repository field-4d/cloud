import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';

function assertLoopback(input) {
  const host = typeof input === 'string' ? new URL(input).hostname : input instanceof URL ? input.hostname : input?.hostname || input?.host || 'localhost';
  if (!/^(localhost|127\.0\.0\.1|\[?::1\]?)(:\d+)?$/.test(host)) throw new Error('Synthetic Auth emulator outbound HTTP blocked');
}
for (const protocol of [http, https]) for (const method of ['request', 'get']) {
  const original = protocol[method];
  protocol[method] = function(...args) { assertLoopback(args[0]); return original.apply(this, args); };
}
const originalFetch = globalThis.fetch;
globalThis.fetch = (input, options) => {
  assertLoopback(input instanceof Request ? input.url : input);
  return originalFetch(input, options);
};
syncBuiltinESMExports();
