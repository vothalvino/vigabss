// The page fallback must serve the app for every page address and leave the
// API, metrics and health addresses alone.
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
const match = source.match(/SPA fallback[\s\S]*?app\.get\((\/\^.*\/), \(req, res, next\)/);

describe('page fallback', () => {
  test('the rule is found in app.js', () => {
    expect(match).not.toBeNull();
  });
  // eslint-disable-next-line no-eval
  const rule = match ? eval(match[1]) : /$^/;

  test.each(['/', '/clients', '/api-tokens', '/health-check-page', '/metrics-view', '/apiary'])('serves the app for %s', (p) => {
    expect(rule.test(p)).toBe(true);
  });
  test.each(['/api', '/api/', '/api/v1/clients', '/metrics', '/metrics/x', '/health', '/healthz'])('leaves %s alone', (p) => {
    expect(rule.test(p)).toBe(false);
  });
});
