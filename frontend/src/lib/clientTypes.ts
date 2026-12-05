// The five kinds of client, in the order the forms offer them. The names shown
// to people come from the `clientTypes.*` translations (Hogar, Negocio,
// Empresa, Gobierno, Mayorista in Spanish).
import type { TFunction } from 'i18next';

export const CLIENT_TYPES = ['residential', 'business', 'corporate', 'government', 'wholesale'] as const;
export type ClientType = (typeof CLIENT_TYPES)[number];

export function isClientType(value: unknown): value is ClientType {
  return typeof value === 'string' && (CLIENT_TYPES as readonly string[]).includes(value);
}

/** The translated name of a client type; an unknown value is shown as stored. */
export function clientTypeName(t: TFunction, value: string | null | undefined): string {
  if (!value) return '—';
  return isClientType(value) ? t(`clientTypes.${value}.name`) : value;
}

/** A home has no business name, and only people (not companies) have a CURP. */
export function isHousehold(value: string | null | undefined): boolean {
  return !value || value === 'residential';
}
export function mayHaveCurp(value: string | null | undefined): boolean {
  return isHousehold(value) || value === 'business';
}
