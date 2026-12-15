import {
  DEFAULT_COL_WIDTH,
  getColumnMeta,
  getRowMeta,
} from "../../model/document";
import type { CellCoord, SheetData } from "../../model/types";

export const ROW_HEADER_WIDTH = 44;
export const COL_HEADER_HEIGHT = 28;
export const ADD_BTN_COL_WIDTH = 34;
export const ADD_BTN_ROW_HEIGHT = 30;
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2.0;
export const ZOOM_STEP = 0.1;

/**
 * Pure prefix-sum geometry, zoom state, and hit-testing math for VirtualGrid.
 * Keeps no DOM or Obsidian dependencies so all calculations are unit-testable.
 */
export class GridMetrics {
  colOffsets = new Float64Array(0);
  rowOffsets = new Float64Array(0);
  totalWidth = 0;
  totalHeight = 0;
  private zoom = 1;

  getZoom(): number {
    return this.zoom;
  }

  snapZoom(nextZoom: number): number {
    return Math.round(clampMetric(nextZoom, MIN_ZOOM, MAX_ZOOM) * 10) / 10;
  }

  setZoomValue(snappedZoom: number): void {
    this.zoom = this.snapZoom(snappedZoom);
  }

  getRowHeaderWidth(visible: boolean): number {
    return visible ? Math.round(ROW_HEADER_WIDTH * this.zoom) : 0;
  }

  getColHeaderHeight(visible: boolean): number {
    return visible ? Math.round(COL_HEADER_HEIGHT * this.zoom) : 0;
  }

  rebuild(sheet: SheetData, baseRowHeight: number): void {
    const z = this.zoom;

    this.colOffsets = new Float64Array(sheet.colCount + 1);
    let x = 0;
    for (let c = 0; c < sheet.colCount; c++) {
      this.colOffsets[c] = x;
      x += Math.round((getColumnMeta(sheet, c)?.width ?? DEFAULT_COL_WIDTH) * z);
    }
    this.colOffsets[sheet.colCount] = x;
    this.totalWidth = x;

    this.rowOffsets = new Float64Array(sheet.rowCount + 1);
    let y = 0;
    for (let r = 0; r < sheet.rowCount; r++) {
      this.rowOffsets[r] = y;
      y += Math.round((getRowMeta(sheet, r)?.height ?? baseRowHeight) * z);
    }
    this.rowOffsets[sheet.rowCount] = y;
    this.totalHeight = y;
  }

  adjustColumnPreviewWidth(col: number, previewWidth: number): number {
    const prevWidth = this.getColWidth(col);
    const scaledNext = Math.round(previewWidth * this.zoom);
    const diff = scaledNext - prevWidth;
    if (diff === 0) return 0;

    for (let c = col + 1; c < this.colOffsets.length; c++) {
      this.colOffsets[c] = (this.colOffsets[c] ?? 0) + diff;
    }
    this.totalWidth += diff;
    return diff;
  }

  adjustRowPreviewHeight(row: number, previewHeight: number): number {
    const prevHeight = this.getRowHeight(row);
    const scaledNext = Math.round(previewHeight * this.zoom);
    const diff = scaledNext - prevHeight;
    if (diff === 0) return 0;

    for (let r = row + 1; r < this.rowOffsets.length; r++) {
      this.rowOffsets[r] = (this.rowOffsets[r] ?? 0) + diff;
    }
    this.totalHeight += diff;
    return diff;
  }

  getColLeft(col: number): number {
    return this.colOffsets[col] ?? 0;
  }

  getColWidth(col: number): number {
    return (this.colOffsets[col + 1] ?? 0) - (this.colOffsets[col] ?? 0);
  }

  getRowTop(row: number): number {
    return this.rowOffsets[row] ?? 0;
  }

  getRowHeight(row: number): number {
    return (this.rowOffsets[row + 1] ?? 0) - (this.rowOffsets[row] ?? 0);
  }

  nearestColBoundary(contentX: number, colCount: number): number {
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let c = 0; c <= colCount; c++) {
      const d = Math.abs((this.colOffsets[c] ?? 0) - contentX);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    return best;
  }

  nearestRowBoundary(contentY: number, rowCount: number): number {
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let r = 0; r <= rowCount; r++) {
      const d = Math.abs((this.rowOffsets[r] ?? 0) - contentY);
      if (d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
    return best;
  }

  findRowAtOffset(offsetY: number): number {
    return lowerBound(this.rowOffsets, offsetY);
  }

  findColAtOffset(offsetX: number): number {
    return lowerBound(this.colOffsets, offsetX);
  }

  coordFromContentPoint(
    contentX: number,
    contentY: number,
    rowCount: number,
    colCount: number,
  ): CellCoord {
    const col = clampMetric(
      lowerBound(this.colOffsets, Math.max(0, contentX)),
      0,
      colCount - 1,
    );
    const row = clampMetric(
      lowerBound(this.rowOffsets, Math.max(0, contentY)),
      0,
      rowCount - 1,
    );
    return { row, col };
  }
}

/**
 * Binary search returning the largest index i where offsets[i] <= target.
 */
export function lowerBound(offsets: Float64Array, target: number): number {
  let lo = 0;
  let hi = Math.max(0, offsets.length - 2);
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if ((offsets[mid] ?? 0) <= target) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

export function clampMetric(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}
