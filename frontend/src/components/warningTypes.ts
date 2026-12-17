/** urgent = act now (red), warning = needs fixing (amber), info = good to know. */
export type WarningLevel = 'urgent' | 'warning' | 'info';

export interface Warning {
  id: string;
  level: WarningLevel;
  title?: string;
  text: string;
  /** Left out when the person is already on the page that fixes it. */
  action?: { to: string; label: string };
}
