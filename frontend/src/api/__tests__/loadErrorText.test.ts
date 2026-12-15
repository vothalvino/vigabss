import { describe, it, expect } from 'vitest';
import { LoadError, loadErrorText } from '@/api/errors';

const t = (key: string) => key;

describe('loadErrorText', () => {
  it('says "not found" only when the server said so, or the record is absent', () => {
    expect(loadErrorText(new LoadError(404), 'Device not found.', t)).toBe('Device not found.');
    expect(loadErrorText(new LoadError(403), 'Device not found.', t)).toBe('Device not found.');
    expect(loadErrorText(null, 'Device not found.', t)).toBe('Device not found.');
  });

  it('a busy or failing server does not read as a missing record', () => {
    expect(loadErrorText(new LoadError(429), 'Device not found.', t)).toBe('common.tooManyRequests');
    expect(loadErrorText(new LoadError(500), 'Device not found.', t)).toBe('common.loadFailedRetry');
    expect(loadErrorText(new Error('network'), 'Device not found.', t)).toBe('common.loadFailedRetry');
  });
});
