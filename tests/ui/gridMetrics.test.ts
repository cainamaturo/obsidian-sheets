import { describe, expect, it } from "vitest";
import {
  createEmptySheet,
  DEFAULT_COL_WIDTH,
  setColumnMeta,
  setRowMeta,
} from "../../src/model/document";
import {
  COL_HEADER_HEIGHT,
  GridMetrics,
  lowerBound,
  MAX_ZOOM,
  MIN_ZOOM,
  ROW_HEADER_WIDTH,
} from "../../src/ui/grid/GridMetrics";

describe("GridMetrics", () => {
  it("computes prefix-sum column and row offsets and scales with zoom", () => {
    const sheet = createEmptySheet("Metrics", { rowCount: 4, colCount: 3 });
    setColumnMeta(sheet, 1, { width: 200 });
    setRowMeta(sheet, 2, { height: 50 });

    const metrics = new GridMetrics();
    metrics.rebuild(sheet, 32);

    expect(metrics.getColLeft(0)).toBe(0);
    expect(metrics.getColWidth(0)).toBe(DEFAULT_COL_WIDTH);
    expect(metrics.getColLeft(1)).toBe(DEFAULT_COL_WIDTH);
    expect(metrics.getColWidth(1)).toBe(200);
    expect(metrics.totalWidth).toBe(DEFAULT_COL_WIDTH * 2 + 200);

    expect(metrics.getRowTop(0)).toBe(0);
    expect(metrics.getRowHeight(0)).toBe(32);
    expect(metrics.getRowTop(2)).toBe(64);
    expect(metrics.getRowHeight(2)).toBe(50);
    expect(metrics.totalHeight).toBe(32 * 3 + 50);

    expect(metrics.getRowHeaderWidth(true)).toBe(ROW_HEADER_WIDTH);
    expect(metrics.getRowHeaderWidth(false)).toBe(0);
    expect(metrics.getColHeaderHeight(true)).toBe(COL_HEADER_HEIGHT);
    expect(metrics.getColHeaderHeight(false)).toBe(0);

    metrics.setZoomValue(1.5);
    metrics.rebuild(sheet, 32);
    expect(metrics.getZoom()).toBe(1.5);
    expect(metrics.getColWidth(1)).toBe(300);
    expect(metrics.getRowHeight(2)).toBe(75);
    expect(metrics.getRowHeaderWidth(true)).toBe(Math.round(ROW_HEADER_WIDTH * 1.5));
  });

  it("clamps and snaps zoom values accurately", () => {
    const metrics = new GridMetrics();
    expect(metrics.snapZoom(0.1)).toBe(MIN_ZOOM);
    expect(metrics.snapZoom(5)).toBe(MAX_ZOOM);
    expect(metrics.snapZoom(1.24)).toBe(1.2);
    expect(metrics.snapZoom(1.26)).toBe(1.3);
  });

  it("finds nearest boundaries, binary-searches offsets, and maps content coordinates", () => {
    const sheet = createEmptySheet("Hit", { rowCount: 5, colCount: 4 });
    setColumnMeta(sheet, 0, { width: 100 });
    setColumnMeta(sheet, 1, { width: 150 });
    setRowMeta(sheet, 0, { height: 30 });
    setRowMeta(sheet, 1, { height: 40 });

    const metrics = new GridMetrics();
    metrics.rebuild(sheet, 30);

    expect(lowerBound(new Float64Array([0, 100, 250, 370]), 0)).toBe(0);
    expect(lowerBound(new Float64Array([0, 100, 250, 370]), 100)).toBe(1);
    expect(lowerBound(new Float64Array([0, 100, 250, 370]), 249)).toBe(1);
    expect(lowerBound(new Float64Array([0, 100, 250, 370]), 999)).toBe(2);

    expect(metrics.nearestColBoundary(95, 4)).toBe(1);
    expect(metrics.nearestColBoundary(240, 4)).toBe(2);
    expect(metrics.nearestRowBoundary(32, 5)).toBe(1);

    expect(metrics.coordFromContentPoint(120, 35, 5, 4)).toEqual({ row: 1, col: 1 });
    expect(metrics.coordFromContentPoint(-50, -10, 5, 4)).toEqual({ row: 0, col: 0 });
    expect(metrics.coordFromContentPoint(9999, 9999, 5, 4)).toEqual({ row: 4, col: 3 });
  });

  it("updates prefix sums in-place during live column and row resize previews", () => {
    const sheet = createEmptySheet("Preview", { rowCount: 3, colCount: 3 });
    const metrics = new GridMetrics();
    metrics.rebuild(sheet, 30);
    const origWidth = metrics.totalWidth;
    const diffW = metrics.adjustColumnPreviewWidth(0, DEFAULT_COL_WIDTH + 40);
    expect(diffW).toBe(40);
    expect(metrics.getColWidth(0)).toBe(DEFAULT_COL_WIDTH + 40);
    expect(metrics.getColLeft(1)).toBe(DEFAULT_COL_WIDTH + 40);
    expect(metrics.totalWidth).toBe(origWidth + 40);

    const origHeight = metrics.totalHeight;
    const diffH = metrics.adjustRowPreviewHeight(0, 50);
    expect(diffH).toBe(20);
    expect(metrics.getRowHeight(0)).toBe(50);
    expect(metrics.getRowTop(1)).toBe(50);
    expect(metrics.totalHeight).toBe(origHeight + 20);
  });
});
