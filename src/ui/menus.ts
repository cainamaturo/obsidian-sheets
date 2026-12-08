import { App, Menu, Modal, Setting } from "obsidian";
import { colIndexToLabel, coordToAddress } from "../model/address";
import { getColumnMeta } from "../model/document";
import {
  SEMANTIC_COLORS,
  type CellAlign,
  type CellCoord,
  type CellFormat,
  type SemanticColor,
} from "../model/types";
import type { WorkbookStore } from "../state/store";
import type { VirtualGrid } from "./VirtualGrid";

const COLOR_LABELS: Record<SemanticColor, string> = {
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  cyan: "Cyan",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
  muted: "Muted",
};

export function openCellContextMenu(
  evt: MouseEvent,
  store: WorkbookStore,
  grid: VirtualGrid,
  coord: CellCoord,
  onCopyMarkdown: () => void,
): void {
  const menu = new Menu();

  menu.addItem((item) =>
    item
      .setTitle("Copy")
      .setIcon("copy")
      .onClick(() => {
        void grid.copySelectionToClipboard(false);
      }),
  );
  menu.addItem((item) =>
    item
      .setTitle("Cut")
      .setIcon("scissors")
      .onClick(() => {
        void grid.copySelectionToClipboard(true);
      }),
  );
  menu.addItem((item) =>
    item
      .setTitle("Paste")
      .setIcon("clipboard")
      .onClick(() => {
        void grid.pasteFromClipboard();
      }),
  );
  menu.addItem((item) =>
    item
      .setTitle("Copy as Markdown table")
      .setIcon("file-text")
      .onClick(onCopyMarkdown),
  );

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle("Insert row above")
      .setIcon("arrow-up-to-line")
      .onClick(() => store.insertRows(coord.row, 1)),
  );
  menu.addItem((item) =>
    item
      .setTitle("Insert row below")
      .setIcon("arrow-down-to-line")
      .onClick(() => store.insertRows(coord.row + 1, 1)),
  );
  menu.addItem((item) =>
    item
      .setTitle("Delete row")
      .setIcon("trash-2")
      .onClick(() => store.deleteRows(coord.row, 1)),
  );

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle("Insert column left")
      .setIcon("arrow-left-to-line")
      .onClick(() => store.insertCols(coord.col, 1)),
  );
  menu.addItem((item) =>
    item
      .setTitle("Insert column right")
      .setIcon("arrow-right-to-line")
      .onClick(() => store.insertCols(coord.col + 1, 1)),
  );
  menu.addItem((item) =>
    item
      .setTitle("Delete column")
      .setIcon("trash-2")
      .onClick(() => store.deleteCols(coord.col, 1)),
  );

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle("Clear values")
      .setIcon("eraser")
      .onClick(() => store.clearRange(undefined, { clearStyles: false })),
  );
  menu.addItem((item) =>
    item
      .setTitle("Clear formatting")
      .setIcon("remove-formatting")
      .onClick(() => store.updateRangeStyle(() => undefined)),
  );

  menu.showAtMouseEvent(evt);
}

export function openColumnContextMenu(
  evt: MouseEvent,
  store: WorkbookStore,
  grid: VirtualGrid,
  col: number,
  defaultCurrency: string,
  defaultDecimals: number,
): void {
  const menu = new Menu();
  const label = colIndexToLabel(col);

  menu.addItem((item) =>
    item
      .setTitle(`Sort column ${label} ascending`)
      .setIcon("arrow-up-a-z")
      .onClick(() => store.sortByColumn(col, "asc")),
  );
  menu.addItem((item) =>
    item
      .setTitle(`Sort column ${label} descending`)
      .setIcon("arrow-down-z-a")
      .onClick(() => store.sortByColumn(col, "desc")),
  );
  menu.addItem((item) =>
    item
      .setTitle("Auto-fit width")
      .setIcon("move-horizontal")
      .onClick(() => grid.autoFitColumn(col)),
  );

  menu.addSeparator();

  const formats: Array<{ title: string; format: CellFormat | undefined }> = [
    { title: "Format: auto", format: undefined },
    { title: "Format: number", format: { type: "number", decimals: defaultDecimals } },
    {
      title: `Format: currency (${defaultCurrency})`,
      format: { type: "currency", currency: defaultCurrency, decimals: defaultDecimals },
    },
    { title: "Format: percent", format: { type: "percent", decimals: 1 } },
    { title: "Format: date", format: { type: "date" } },
    { title: "Format: plain text", format: { type: "text" } },
  ];

  const curFmt = getColumnMeta(store.getActiveSheet(), col)?.format?.type ?? "auto";
  for (const entry of formats) {
    const entryType = entry.format?.type ?? "auto";
    menu.addItem((item) =>
      item
        .setTitle(entry.title)
        .setChecked(curFmt === entryType)
        .onClick(() => store.setColumnFormat(col, entry.format)),
    );
  }

  menu.addSeparator();

  const aligns: Array<{ title: string; align: CellAlign }> = [
    { title: "Align left", align: "left" },
    { title: "Align center", align: "center" },
    { title: "Align right", align: "right" },
  ];
  for (const a of aligns) {
    menu.addItem((item) =>
      item.setTitle(a.title).onClick(() => store.setColumnAlign(col, a.align)),
    );
  }

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle("Insert column left")
      .setIcon("arrow-left-to-line")
      .onClick(() => store.insertCols(col, 1)),
  );
  menu.addItem((item) =>
    item
      .setTitle("Insert column right")
      .setIcon("arrow-right-to-line")
      .onClick(() => store.insertCols(col + 1, 1)),
  );
  menu.addItem((item) =>
    item
      .setTitle("Delete column")
      .setIcon("trash-2")
      .onClick(() => store.deleteCols(col, 1)),
  );

  menu.showAtMouseEvent(evt);
}

export function openRowContextMenu(
  evt: MouseEvent,
  store: WorkbookStore,
  row: number,
): void {
  const menu = new Menu();
  const sheet = store.getActiveSheet();

  menu.addItem((item) =>
    item
      .setTitle("Insert row above")
      .setIcon("arrow-up-to-line")
      .onClick(() => store.insertRows(row, 1)),
  );
  menu.addItem((item) =>
    item
      .setTitle("Insert row below")
      .setIcon("arrow-down-to-line")
      .onClick(() => store.insertRows(row + 1, 1)),
  );

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle(`Freeze up to row ${row + 1}`)
      .setIcon("pin")
      .onClick(() => store.setFrozen(row + 1, undefined)),
  );
  if (sheet.frozenRows && sheet.frozenRows > 0) {
    menu.addItem((item) =>
      item
        .setTitle("Unfreeze rows")
        .setIcon("pin-off")
        .onClick(() => store.setFrozen(0, undefined)),
    );
  }

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle("Delete row")
      .setIcon("trash-2")
      .onClick(() => store.deleteRows(row, 1)),
  );

  menu.showAtMouseEvent(evt);
}

export function openFormatMenu(
  evt: MouseEvent,
  store: WorkbookStore,
  defaultCurrency: string,
  defaultDecimals: number,
): void {
  const menu = new Menu();
  const active = store.getActiveCell();
  const curFmt = store.getCellData(active.row, active.col)?.s?.format;
  const curType = curFmt?.type ?? "auto";

  const setFmt = (format: CellFormat | undefined): void => {
    store.updateRangeStyle((s) => {
      const next = { ...(s ?? {}) };
      if (format) next.format = format;
      else delete next.format;
      return next;
    });
  };

  menu.addItem((item) =>
    item
      .setTitle("Automatic")
      .setChecked(curType === "auto")
      .onClick(() => setFmt(undefined)),
  );
  menu.addItem((item) =>
    item
      .setTitle("Number")
      .setChecked(curType === "number")
      .onClick(() => setFmt({ type: "number", decimals: defaultDecimals })),
  );
  menu.addItem((item) =>
    item
      .setTitle(`Currency (${defaultCurrency})`)
      .setChecked(curType === "currency")
      .onClick(() =>
        setFmt({
          type: "currency",
          currency: defaultCurrency,
          decimals: defaultDecimals,
        }),
      ),
  );
  menu.addItem((item) =>
    item
      .setTitle("Percent")
      .setChecked(curType === "percent")
      .onClick(() => setFmt({ type: "percent", decimals: 1 })),
  );
  menu.addItem((item) =>
    item
      .setTitle("Date")
      .setChecked(curType === "date")
      .onClick(() => setFmt({ type: "date" })),
  );
  menu.addItem((item) =>
    item
      .setTitle("Plain text")
      .setChecked(curType === "text")
      .onClick(() => setFmt({ type: "text" })),
  );

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle("Increase decimal places")
      .setIcon("plus")
      .onClick(() => {
        store.updateRangeStyle((s) => {
          const base = s?.format ?? { type: "number", decimals: defaultDecimals };
          const dec = Math.min(6, (base.decimals ?? defaultDecimals) + 1);
          return { ...(s ?? {}), format: { ...base, decimals: dec } };
        });
      }),
  );
  menu.addItem((item) =>
    item
      .setTitle("Decrease decimal places")
      .setIcon("minus")
      .onClick(() => {
        store.updateRangeStyle((s) => {
          const base = s?.format ?? { type: "number", decimals: defaultDecimals };
          const dec = Math.max(0, (base.decimals ?? defaultDecimals) - 1);
          return { ...(s ?? {}), format: { ...base, decimals: dec } };
        });
      }),
  );

  menu.showAtMouseEvent(evt);
}

export function openColorMenu(evt: MouseEvent, store: WorkbookStore): void {
  const menu = new Menu();
  const active = store.getActiveCell();
  const curBg = store.getCellData(active.row, active.col)?.s?.bg;

  menu.addItem((item) =>
    item
      .setTitle("Default background")
      .setChecked(curBg === undefined)
      .onClick(() => {
        store.updateRangeStyle((s) => {
          const next = { ...(s ?? {}) };
          delete next.bg;
          return next;
        });
      }),
  );

  menu.addSeparator();

  for (const color of SEMANTIC_COLORS) {
    menu.addItem((item) =>
      item
        .setTitle(COLOR_LABELS[color])
        .setChecked(curBg === color)
        .onClick(() => {
          store.updateRangeStyle((s) => ({ ...(s ?? {}), bg: color }));
        }),
    );
  }

  menu.showAtMouseEvent(evt);
}

export function openSheetTabMenu(
  evt: MouseEvent,
  app: App,
  store: WorkbookStore,
  sheetId: string,
): void {
  const wb = store.getWorkbook();
  const sheet = wb.sheets.find((s) => s.id === sheetId);
  if (!sheet) return;

  const menu = new Menu();
  menu.addItem((item) =>
    item
      .setTitle("Rename sheet")
      .setIcon("pencil")
      .onClick(() => {
        new SheetRenameModal(app, sheet.name, (nextName) => {
          store.renameSheet(sheetId, nextName);
        }).open();
      }),
  );
  menu.addItem((item) =>
    item
      .setTitle("Duplicate sheet")
      .setIcon("copy")
      .onClick(() => {
        store.duplicateSheet(sheetId);
      }),
  );

  if (wb.sheets.length > 1) {
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle("Delete sheet")
        .setIcon("trash-2")
        .onClick(() => {
          store.deleteSheet(sheetId);
        }),
    );
  }

  menu.showAtMouseEvent(evt);
}

/**
 * Inserts a smart =SUM(...) formula for the contiguous numeric cells above
 * the active cell (or below the selected range if multiple rows are selected).
 */
export function insertAutoSum(store: WorkbookStore, grid: VirtualGrid): void {
  const sheet = store.getActiveSheet();
  const sel = store.getSelection();

  // If user selected multiple rows in a column, place SUM right below the selection
  if (sel.end.row > sel.start.row) {
    const targetRow = sel.end.row + 1;
    for (let c = sel.start.col; c <= sel.end.col; c++) {
      const startAddr = coordToAddress(sel.start.row, c);
      const endAddr = coordToAddress(sel.end.row, c);
      store.setCellRaw(targetRow, c, `=SUM(${startAddr}:${endAddr})`);
    }
    store.setSelection({ row: targetRow, col: sel.start.col });
    grid.scrollCellIntoView({ row: targetRow, col: sel.start.col });
    return;
  }

  // Otherwise scan upward for contiguous numeric cells above active cell
  const active = store.getActiveCell();
  let top = active.row - 1;
  while (top >= 0 && typeof store.getEvaluatedValue(top, active.col, sheet) === "number") {
    top--;
  }
  const firstNumRow = top + 1;

  if (firstNumRow <= active.row - 1) {
    const startAddr = coordToAddress(firstNumRow, active.col);
    const endAddr = coordToAddress(active.row - 1, active.col);
    store.setCellRaw(active.row, active.col, `=SUM(${startAddr}:${endAddr})`);
  } else {
    // No numbers above yet — open formula editor ready for user to pick range
    grid.startEdit(active, "=SUM(");
  }
}

export class SheetRenameModal extends Modal {
  private value: string;

  constructor(
    app: App,
    currentName: string,
    private readonly onSubmit: (nextName: string) => void,
  ) {
    super(app);
    this.value = currentName;
  }

  override onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.setTitle("Rename sheet");

    new Setting(contentEl).setName("Sheet name").addText((text) => {
      text.setValue(this.value).onChange((v) => {
        this.value = v;
      });
      text.inputEl.addEventListener("keydown", (evt) => {
        if (evt.key === "Enter") {
          evt.preventDefault();
          this.submit();
        }
      });
      window.setTimeout(() => {
        text.inputEl.focus();
        text.inputEl.select();
      }, 10);
    });

    new Setting(contentEl)
      .addButton((btn) =>
        btn
          .setButtonText("Save")
          .setCta()
          .onClick(() => this.submit()),
      )
      .addButton((btn) =>
        btn.setButtonText("Cancel").onClick(() => this.close()),
      );
  }

  private submit(): void {
    const trimmed = this.value.trim();
    if (trimmed) {
      this.onSubmit(trimmed);
    }
    this.close();
  }
}
