// The index identifies a physical color, including when automatic values
// are explicitly reassigned. All monetary operations share this mapping.
export const ALLOWED_SCALES = [100, 1000];
export const DENOMS = [1, 5, 25, 100, 500, 1000];
export const COLOR_VALUES = [5000, 10000, 20000, 50000, 100000];
export const INITIAL_INVENTORY = [100, 150, 100, 100, 25, 25];

export type Config = {
  caseId?: 1 | 2;
  autoValues?: boolean;
  chipValues?: number[];
  equivalence?: 'auto' | 'manual';
  buyIn: number;
  players: number;
  bb: 50 | 100;
  automatic: boolean;
  small: number;
  big: number;
  pointValue: number;
  mode: 'minimum' | 'balanced';
  inventory: number[];
};

export function chipValues(config: Config): number[] {
  return config.caseId === 2
    ? config.chipValues ?? COLOR_VALUES
    : DENOMS.map(d => d * config.pointValue);
}

export function blinds(config: Config) {
  if (!config.automatic) return { small: config.small, big: config.big };
  const big = config.buyIn / config.bb;
  return { small: big / 2, big };
}

export const count = (row: number[]) => row.reduce((sum, n) => sum + n, 0);
export const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;

export function compare(a: number[], b: number[]) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
