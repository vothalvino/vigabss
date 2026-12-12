'use strict';
// The proxy keeps idle connections to the app open. If the app closes them
// first, the proxy sends a request into a closed connection and answers 502.
const fs = require('fs');
const path = require('path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

describe('idle connections between the proxy and the app', () => {
  it('the app keeps an idle connection longer than the proxy does', () => {
    const upstream = read('nginx/nginx.conf').match(/upstream app \{[^}]*\}/)[0];
    const proxyIdle = Number(upstream.match(/keepalive_timeout\s+(\d+)s/)[1]);
    const server = read('src/server.js');
    const appIdle = Number(server.match(/server\.keepAliveTimeout = (\d+) \* 1000/)[1]);
    const headers = Number(server.match(/server\.headersTimeout = (\d+) \* 1000/)[1]);
    expect(appIdle).toBeGreaterThan(proxyIdle);
    expect(headers).toBeGreaterThan(appIdle);
  });
});
