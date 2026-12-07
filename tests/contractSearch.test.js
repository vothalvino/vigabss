// The Contracts list's free-text search.
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../src/routes/contracts.js'), 'utf8');
const start = src.indexOf('const CONTRACT_SORTABLE');
const route = src.slice(start, src.indexOf("router.get('/:id'", start));

describe('GET /contracts?search=', () => {
  it('leaves the plain list to the generic controller', () => {
    expect(route).toContain("requirePermission('contracts.view')");
    expect(route).toMatch(/if \(!term\) \{\s*delete req\.query\.search;\s*return ctrl\.list\(req, res, next\);/);
  });

  it('stays inside the caller\'s organization, on every table it reads', () => {
    expect(route).toContain("'ct.organization_id <=> ?'");
    expect(route).toContain('c.organization_id <=> ct.organization_id');
    expect(route).toContain('r.organization_id <=> ct.organization_id');
    expect(route).toContain("'ct.deleted_at IS NULL'");
  });

  it('binds the term and never puts it in the SQL text', () => {
    expect(route).not.toMatch(/\$\{term\}[^%`]/);
    expect(route).toContain('const params = [req.orgId ?? null, like, like, like, like, like, term, term, like];');
    expect(route).toContain('CONTRACT_SORTABLE.includes(order_by)');
  });

  it('searches the client, the plan, the PPPoE user, the address and the numbers', () => {
    for (const piece of ['c.name LIKE ?', 'c.phone LIKE ?', 'c.email LIKE ?', 'p.name LIKE ?', 'ct.ip_address LIKE ?', 'CAST(ct.id AS CHAR) = ?', 'CAST(ct.client_id AS CHAR) = ?', 'r.username LIKE ?']) {
      expect(route).toContain(piece);
    }
  });

  it('treats % and _ in the term as plain characters', () => {
    const escape = (term) => `%${term.replace(/[\\%_]/g, '\\$&')}%`;
    expect(route).toContain("term.replace(/[\\\\%_]/g, '\\\\$&')");
    expect(escape('50%_a')).toBe('%50\\%\\_a%');
  });
});
