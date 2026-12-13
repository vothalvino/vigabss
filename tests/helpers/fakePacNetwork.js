// Stands in for the PAC's HTTPS endpoint so no test reaches the network.
// Queue answers with reply(); with nothing queued the connection is refused,
// which is what an unreachable PAC looks like. Call it after
// jest.resetAllMocks(), which would otherwise wipe the stub.
const https = require('https');
const { EventEmitter } = require('events');

function fakePacNetwork() {
  const calls = [];
  const replies = [];
  jest.spyOn(https, 'request').mockImplementation((opts, onResponse) => {
    const req = new EventEmitter();
    let body = '';
    req.write = (chunk) => { body += chunk; };
    req.destroy = (err) => req.emit('error', err);
    req.end = () => {
      calls.push({ host: opts.hostname, path: opts.path, method: opts.method, headers: opts.headers, body });
      const answer = replies.shift();
      process.nextTick(() => {
        if (!answer) {
          req.emit('error', Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
          return;
        }
        const res = new EventEmitter();
        res.statusCode = answer.statusCode;
        onResponse(res);
        res.emit('data', answer.body);
        res.emit('end');
      });
    };
    return req;
  });
  return {
    calls,
    reply(body, statusCode = 200) {
      replies.push({ body: typeof body === 'string' ? body : JSON.stringify(body), statusCode });
    },
  };
}

module.exports = { fakePacNetwork };
