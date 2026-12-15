// The collections forms ask for the client by name, not by a number nobody knows.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const page = (name: string) => readFileSync(join(__dirname, '..', name), 'utf8');

describe('collections forms choose the client by search', () => {
  it.each(['PaymentPlanList.tsx', 'RefundRequestList.tsx', 'BillingDisputeList.tsx'])('%s uses the client picker', (file) => {
    const source = page(file);
    expect(source).toContain('<ClientPicker');
    expect(source).not.toMatch(/form\.clientId'\)\} \*<\/label>\s*<input[^>]*type="number"/);
  });
});
