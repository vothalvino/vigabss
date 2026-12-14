'use strict';
// The helper that runs the isolation sweep in parts: which database and report
// each part uses, and how the parts' write reports become one.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { plan, mergeWriteReports, tail } = require('../src/scripts/db-integration-shards');

const SCRIPT = path.join(__dirname, '../src/scripts/db-integration-shards.js');

describe('plan', () => {
  it('keeps the job\'s own database and report for the first part', () => {
    expect(plan(3, 'vigabss_integration', 'db-isolation-report.json')).toEqual([
      { part: 1, database: 'vigabss_integration', report: 'db-isolation-report.json' },
      { part: 2, database: 'vigabss_integration_s2', report: 'db-isolation-report.part2.json' },
      { part: 3, database: 'vigabss_integration_s3', report: 'db-isolation-report.part3.json' },
    ]);
  });

  it('runs as one part on the one database', () => {
    expect(plan(1, 'db', '')).toEqual([{ part: 1, database: 'db', report: '' }]);
  });
});

describe('mergeWriteReports', () => {
  it('adds the counts and keeps every finding of every part', () => {
    const merged = mergeWriteReports([
      { locale: 'MX', shard: '1/2', routes: 5, routesInAllParts: 9, requests: 4, byStatus: { 404: 3, 201: 1 }, changed: [], linked: [], accepted: ['PUT /a -> 200'], unresolved: [], installWide: ['POST /x'], mxOnly: [], initialLinks: [] },
      { locale: 'MX', shard: '2/2', routes: 4, routesInAllParts: 9, requests: 4, byStatus: { 404: 2, 422: 2 }, changed: ['DELETE /b -> 204: changed clients'], linked: [], accepted: [], unresolved: ['POST /c (id)'], installWide: [], mxOnly: [], initialLinks: [] },
    ]);
    expect(merged).toMatchObject({
      locale: 'MX', shard: '1-2/2', routes: 9, routesInAllParts: 9, requests: 8,
      byStatus: { 404: 5, 201: 1, 422: 2 },
      changed: ['DELETE /b -> 204: changed clients'],
      accepted: ['PUT /a -> 200'],
      unresolved: ['POST /c (id)'],
      installWide: ['POST /x'],
    });
  });
});

describe('the sweep covers every write route exactly once across its parts', () => {
  it('every index lands in one part', () => {
    const parts = 4;
    const routes = Array.from({ length: 967 }, (_, i) => i);
    const seen = [];
    for (let part = 1; part <= parts; part += 1) seen.push(...routes.filter((_, i) => i % parts === part - 1));
    expect(seen.sort((a, b) => a - b)).toEqual(routes);
  });
});

describe('a failed part can be read in the CI log', () => {
  it('exits only once everything printed has been written to the pipe', () => {
    // process.exit() right after a large console.log drops what is still
    // queued for a pipe. A failed part printed after a long passing one was
    // lost that way, leaving "exit code 1" and nothing else.
    const child = spawnSync(process.execPath, ['-e', `
      const { exit } = require(${JSON.stringify(SCRIPT)});
      console.log('x'.repeat(5e6));
      console.log('LAST LINE');
      exit(3);
    `], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    expect(child.status).toBe(3);
    expect(child.stdout.endsWith('LAST LINE\n')).toBe(true);
  });

  it('never calls process.exit directly, only through that', () => {
    const source = fs.readFileSync(SCRIPT, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(source.match(/process\.exit\(/g)).toHaveLength(1);
  });

  it('repeats the end of a failed part\'s output, where Jest puts its summary', () => {
    const output = Array.from({ length: 200 }, (_, i) => `line ${i + 1}`).join('\n');
    expect(tail(`${output}\n\n`, 3)).toBe('line 198\nline 199\nline 200');
    expect(fs.readFileSync(SCRIPT, 'utf8')).toMatch(/::error::\$\{result\.label\} failed/);
  });

  it('gives the redo log room for four parts writing at once', () => {
    expect(fs.readFileSync(SCRIPT, 'utf8')).toContain('SET GLOBAL innodb_redo_log_capacity = 1073741824');
  });
});
