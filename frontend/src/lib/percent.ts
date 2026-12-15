// A rate is stored as a fraction (0.16) and typed by staff as a percentage (16).

/** The percentage to show in a form for a stored fraction; '' when there is none. */
export function fractionToPercent(fraction: number | string | null | undefined): string {
  if (fraction === null || fraction === undefined || fraction === '') return '';
  const n = Number(fraction);
  // toFixed then parseFloat drops float noise (0.16 * 100 = 16.000000000000004) and trailing zeros.
  return Number.isNaN(n) ? '' : String(parseFloat((n * 100).toFixed(4)));
}

/** The fraction to store for a typed percentage. */
export function percentToFraction(percent: number | string): number {
  return Number((Number(percent) / 100).toFixed(6));
}
