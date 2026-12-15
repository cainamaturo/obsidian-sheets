import type { CellData } from "../../model/types";

export function cloneCell(cell: CellData | undefined): CellData | undefined {
  return cell ? structuredClone(cell) : undefined;
}

export function cellsEqual(
  a: CellData | undefined,
  b: CellData | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

export function detectNumericStep(cells: Array<CellData | undefined>): number | null {
  if (cells.length < 2) return null;
  const nums: number[] = [];
  for (const c of cells) {
    if (!c || c.f !== undefined || typeof c.v !== "number") return null;
    nums.push(c.v);
  }
  const step = nums[1]! - nums[0]!;
  for (let i = 2; i < nums.length; i++) {
    if (Math.abs(nums[i]! - nums[i - 1]! - step) > 1e-9) return null;
  }
  return step;
}
