// <html lang> follows the language the app is showing.
import { describe, it, expect, afterAll } from 'vitest';
import i18n from '@/i18n';

describe('document language', () => {
  afterAll(async () => { await i18n.changeLanguage('en'); });

  it('sets <html lang> when the language changes', async () => {
    await i18n.changeLanguage('es');
    expect(document.documentElement.lang).toBe('es');
    await i18n.changeLanguage('pt-BR');
    expect(document.documentElement.lang).toBe('pt-BR');
    await i18n.changeLanguage('en');
    expect(document.documentElement.lang).toBe('en');
  });
});
