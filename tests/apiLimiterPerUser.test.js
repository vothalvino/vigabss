'use strict';
// =============================================================================
// VigaBSS 5.0 — the general request limit is counted per signed-in user
// =============================================================================
// The general limiter counted by address. An office, or the subscribers of a
// carrier-grade NAT, share one address, so one busy screen spent the
// allowance of everyone behind it. A request that carries a valid session now
// spends that person's own budget; everything else is still counted by address.
// =============================================================================

const jsonwebtoken = require('jsonwebtoken');
const config = require('../src/config');
const { apiLimiterKey } = require('../src/middleware/rateLimit');
const { signStaffAccessToken, signPortalAccessToken } = require('../src/utils/accessTokens');

const staff = (sub) => signStaffAccessToken({ sub, email: 'a@b.c', orgId: 1 });
const req = ({ bearer, cookie, ip = '203.0.113.9' } = {}) => ({
  ip,
  headers: bearer ? { authorization: `Bearer ${bearer}` } : {},
  cookies: cookie ? { vigabss_access: cookie } : {},
});

describe('apiLimiterKey', () => {
  it('gives two staff users at one address a budget each', () => {
    expect(apiLimiterKey(req({ bearer: staff(7) }))).toBe('user:7');
    expect(apiLimiterKey(req({ bearer: staff(8) }))).toBe('user:8');
  });

  it('reads the browser session cookie as well as the header', () => {
    expect(apiLimiterKey(req({ cookie: staff(7) }))).toBe('user:7');
  });

  it('follows the user from one address to another', () => {
    expect(apiLimiterKey(req({ bearer: staff(7), ip: '198.51.100.4' }))).toBe('user:7');
  });

  it('keeps portal subscribers apart from each other and from staff with the same id', () => {
    const portal = signPortalAccessToken({ clientId: 7, organizationId: 1 }, 600);
    expect(apiLimiterKey(req({ bearer: portal }))).toBe('client:7');
  });

  it('counts a request with no session by address', () => {
    expect(apiLimiterKey(req())).toBe('ip:203.0.113.9');
  });

  it('counts a whole IPv6 block as one address', () => {
    expect(apiLimiterKey(req({ ip: '2001:db8:1:2:3:4:5:6' }))).toBe(apiLimiterKey(req({ ip: '2001:db8:1:2:9:9:9:9' })));
  });

  // Otherwise anyone could mint a new identity, and a new budget, per request.
  it.each([
    ['a token signed with another key', jsonwebtoken.sign({ sub: 7, type: 'staff' }, 'not-the-secret')],
    ['an expired token', jsonwebtoken.sign({ sub: 7, type: 'staff', exp: Math.floor(Date.now() / 1000) - 60 }, config.jwt.secret)],
    ['a token without the staff claims', jsonwebtoken.sign({ sub: 7 }, config.jwt.secret)],
    ['an API token', 'vbs_0123456789abcdef'],
    ['text that is not a token', 'x.y.z'],
  ])('counts %s by address', (_name, token) => {
    expect(apiLimiterKey(req({ bearer: token }))).toBe('ip:203.0.113.9');
    expect(apiLimiterKey(req({ cookie: token }))).toBe('ip:203.0.113.9');
  });
});

describe('the mounted limiter', () => {
  jest.mock('../src/config/database', () => ({
    query: jest.fn().mockResolvedValue([[]]), queryReplica: jest.fn().mockResolvedValue([[]]), execute: jest.fn().mockResolvedValue([[]]),
    getConnection: jest.fn(), close: jest.fn(), pool: { end: jest.fn() },
  }));
  const request = require('supertest');
  const app = require('../src/app');
  const remaining = (res) => Number(/remaining=(\d+)/.exec(res.headers.ratelimit || '')?.[1]);

  it('one user\'s requests do not spend another user\'s budget, nor the address\'s', async () => {
    const a = staff(9001);
    const first = remaining(await request(app).get('/api/v1/clients').set('Authorization', `Bearer ${a}`));
    await request(app).get('/api/v1/clients').set('Authorization', `Bearer ${a}`);
    const third = remaining(await request(app).get('/api/v1/clients').set('Authorization', `Bearer ${a}`));
    expect(third).toBe(first - 2);

    const other = remaining(await request(app).get('/api/v1/clients').set('Authorization', `Bearer ${staff(9002)}`));
    expect(other).toBe(first);
    const anonymous = remaining(await request(app).get('/api/v1/clients'));
    expect(anonymous).toBeGreaterThanOrEqual(first - 1);
    expect(anonymous).toBeGreaterThan(third);
  });
});
