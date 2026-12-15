// =============================================================================
// VigaBSS 5.0 — staff names beside user ids in a list
// =============================================================================
// A list row that records who did something carries a user id (opened_by,
// requested_by …). The page should show a name. `attachUserNames` reads the
// names of exactly the users in the rows it is given and adds
// `<field>_name` to each row; `withUserNames` does the same to a list
// response's `data` array.
// =============================================================================

const db = require('../config/database');

async function attachUserNames(rows, fields) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const ids = [...new Set(rows.flatMap((r) => fields.map((f) => r && r[f])).filter((id) => Number.isInteger(id)))];
  if (ids.length === 0) return rows;
  const [users] = await db.query(
    `/* org-scoped by: the ids come from rows already read for this organization */ /* includes deleted rows: a record keeps naming its user after the account is removed */
     SELECT id, TRIM(CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, ''))) AS name, email
       FROM users WHERE id IN (${ids.map(() => '?').join(', ')})`,
    ids,
  );
  const names = new Map((Array.isArray(users) ? users : []).map((u) => [u.id, u.name || u.email || null]));
  for (const row of rows) {
    for (const f of fields) {
      if (row && Object.prototype.hasOwnProperty.call(row, f)) row[`${f}_name`] = names.get(row[f]) ?? null;
    }
  }
  return rows;
}

// Express middleware: adds the names to `body.data` of the list response.
function withUserNames(...fields) {
  return (req, res, next) => {
    const send = res.json.bind(res);
    res.json = (body) => {
      if (!body || !Array.isArray(body.data) || res.statusCode >= 400) return send(body);
      attachUserNames(body.data, fields).then(() => send(body), () => send(body));
      return res;
    };
    next();
  };
}

module.exports = { attachUserNames, withUserNames };
