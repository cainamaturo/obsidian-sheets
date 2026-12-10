import { App, Menu, Modal, Notice, Setting } from "obsidian";
import { getLocalizedFunctionName } from "../i18n/formulaAliases";
import { getActiveLocale, t, type TranslationKey } from "../i18n/index";
import { colIndexToLabel, coordToAddress } from "../model/address";
import { getColumnMeta } from "../model/document";
import {
  SEMANTIC_COLORS,
  type CellAlign,
  type CellCoord,
  type CellFormat,
  type SemanticColor,
} from "../model/types";
import type { MergeMode, WorkbookStore } from "../state/store";
import type { VirtualGrid } from "./VirtualGrid";

const COLOR_KEYS: Record<SemanticColor, TranslationKey> = {
  red: "clr.red",
  orange: "clr.orange",
  yellow: "clr.yellow",
  green: "clr.green",
  cyan: "clr.cyan",
  blue: "clr.blue",
  purple: "clr.purple",
  pink: "clr.pink",
  muted: "clr.muted",
};

export function openCellContextMenu(
  evt: MouseEvent,
  store: WorkbookStore,
  grid: VirtualGrid,
  coord: CellCoord,
  onCopyMarkdown: () => void,
  onMerge: (mode: MergeMode) => void,
): void {
  const menu = new Menu();

  menu.addItem((item) =>
    item
      .setTitle(t("menu.copy"))
      .setIcon("copy")
      .onClick(() => {
        void grid.copySelectionToClipboard(false);
      }),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("menu.cut"))
      .setIcon("scissors")
      .onClick(() => {
        void grid.copySelectionToClipboard(true);
      }),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("menu.paste"))
      .setIcon("clipboard")
      .onClick(() => {
        void grid.pasteFromClipboard();
      }),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("menu.copyMd"))
      .setIcon("file-text")
      .onClick(onCopyMarkdown),
  );

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle(t("menu.insRowAbove"))
      .setIcon("arrow-up-to-line")
      .onClick(() => store.insertRows(coord.row, 1)),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("menu.insRowBelow"))
      .setIcon("arrow-down-to-line")
      .onClick(() => store.insertRows(coord.row + 1, 1)),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("menu.delRow"))
      .setIcon("trash-2")
      .onClick(() => store.deleteRows(coord.row, 1)),
  );

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle(t("menu.insColLeft"))
      .setIcon("arrow-left-to-line")
      .onClick(() => store.insertCols(coord.col, 1)),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("menu.insColRight"))
      .setIcon("arrow-right-to-line")
      .onClick(() => store.insertCols(coord.col + 1, 1)),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("menu.delCol"))
      .setIcon("trash-2")
      .onClick(() => store.deleteCols(coord.col, 1)),
  );

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle(t("menu.clearVal"))
      .setIcon("eraser")
      .onClick(() => store.clearRange(undefined, { clearStyles: false })),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("menu.clearFmt"))
      .setIcon("remove-formatting")
      .onClick(() => store.updateRangeStyle(() => undefined)),
  );

  const sel = store.getSelection();
  const isMultiCell = sel.start.row !== sel.end.row || sel.start.col !== sel.end.col;
  const hasMerge = store.hasMergeInRange();
  if (isMultiCell || hasMerge) {
    menu.addSeparator();
    const addMerge = (mode: MergeMode, key: TranslationKey) =>
      menu.addItem((item) => item.setTitle(t(key)).onClick(() => onMerge(mode)));
    if (isMultiCell) {
      addMerge("all", "tb.mergeAll");
      if (sel.start.col !== sel.end.col) addMerge("horizontal", "tb.mergeH");
      if (sel.start.row !== sel.end.row) addMerge("vertical", "tb.mergeV");
    }
    if (hasMerge) {
      menu.addItem((item) =>
        item.setTitle(t("tb.unmerge")).onClick(() => store.unmergeRange()),
      );
    }
  }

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
      .setTitle(t("menu.sortAsc", { col: label }))
      .setIcon("arrow-up-a-z")
      .onClick(() => store.sortByColumn(col, "asc")),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("menu.sortDesc", { col: label }))
      .setIcon("arrow-down-z-a")
      .onClick(() => store.sortByColumn(col, "desc")),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("menu.autoFit"))
      .setIcon("move-horizontal")
      .onClick(() => grid.autoFitColumn(col)),
  );

  menu.addSeparator();

  const formats: Array<{ title: string; format: CellFormat | undefined }> = [
    { title: t("menu.fmtPrefix", { label: t("fmt.auto") }), format: undefined },
    {
      title: t("menu.fmtPrefix", { label: t("fmt.num") }),
      format: { type: "number", decimals: defaultDecimals },
    },
    {
      title: t("menu.fmtPrefix", { label: t("fmt.curr", { code: defaultCurrency }) }),
      format: { type: "currency", currency: defaultCurrency, decimals: defaultDecimals },
    },
    {
      title: t("menu.fmtPrefix", { label: t("fmt.pct") }),
      format: { type: "percent", decimals: 1 },
    },
    { title: t("menu.fmtPrefix", { label: t("fmt.date") }), format: { type: "date" } },
    { title: t("menu.fmtPrefix", { label: t("fmt.text") }), format: { type: "text" } },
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
    { title: t("tb.alignL"), align: "left" },
    { title: t("tb.alignC"), align: "center" },
    { title: t("tb.alignR"), align: "right" },
  ];
  for (const a of aligns) {
    menu.addItem((item) =>
      item.setTitle(a.title).onClick(() => store.setColumnAlign(col, a.align)),
    );
  }

  menu.addSeparator();

  const sheet = store.getActiveSheet();
  const sel = store.getSelection();
  const isMultiCols =
    sel.start.row === 0 &&
    sel.end.row === sheet.rowCount - 1 &&
    col >= sel.start.col &&
    col <= sel.end.col;
  const moveStart = isMultiCols ? sel.start.col : col;
  const moveCount = isMultiCols ? sel.end.col - sel.start.col + 1 : 1;

  if (moveStart > 0) {
    menu.addItem((item) =>
      item
        .setTitle(t("menu.moveColLeft"))
        .setIcon("arrow-left")
        .onClick(() => store.moveCols(moveStart, moveCount, moveStart - 1)),
    );
  }
  if (moveStart + moveCount < sheet.colCount) {
    menu.addItem((item) =>
      item
        .setTitle(t("menu.moveColRight"))
        .setIcon("arrow-right")
        .onClick(() =>
          store.moveCols(moveStart, moveCount, moveStart + moveCount + 1),
        ),
    );
  }

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle(t("menu.insColLeft"))
      .setIcon("arrow-left-to-line")
      .onClick(() => store.insertCols(col, 1)),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("menu.insColRight"))
      .setIcon("arrow-right-to-line")
      .onClick(() => store.insertCols(col + 1, 1)),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("menu.delCol"))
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
  const sel = store.getSelection();
  const isMultiRows =
    sel.start.col === 0 &&
    sel.end.col === sheet.colCount - 1 &&
    row >= sel.start.row &&
    row <= sel.end.row;
  const moveStart = isMultiRows ? sel.start.row : row;
  const moveCount = isMultiRows ? sel.end.row - sel.start.row + 1 : 1;

  menu.addItem((item) =>
    item
      .setTitle(t("menu.insRowAbove"))
      .setIcon("arrow-up-to-line")
      .onClick(() => store.insertRows(row, 1)),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("menu.insRowBelow"))
      .setIcon("arrow-down-to-line")
      .onClick(() => store.insertRows(row + 1, 1)),
  );

  if (moveStart > 0 || moveStart + moveCount < sheet.rowCount) {
    menu.addSeparator();
    if (moveStart > 0) {
      menu.addItem((item) =>
        item
          .setTitle(t("menu.moveRowUp"))
          .setIcon("arrow-up")
          .onClick(() => store.moveRows(moveStart, moveCount, moveStart - 1)),
      );
    }
    if (moveStart + moveCount < sheet.rowCount) {
      menu.addItem((item) =>
        item
          .setTitle(t("menu.moveRowDown"))
          .setIcon("arrow-down")
          .onClick(() =>
            store.moveRows(moveStart, moveCount, moveStart + moveCount + 1),
          ),
      );
    }
  }

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle(t("menu.freezeTo", { row: row + 1 }))
      .setIcon("pin")
      .onClick(() => store.setFrozen(row + 1, undefined)),
  );
  if (sheet.frozenRows && sheet.frozenRows > 0) {
    menu.addItem((item) =>
      item
        .setTitle(t("menu.unfreeze"))
        .setIcon("pin-off")
        .onClick(() => store.setFrozen(0, undefined)),
    );
  }

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle(t("menu.delRow"))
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
      .setTitle(t("fmt.auto"))
      .setIcon("sparkles")
      .setChecked(curType === "auto")
      .onClick(() => setFmt(undefined)),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("fmt.num"))
      .setIcon("hash")
      .setChecked(curType === "number")
      .onClick(() => setFmt({ type: "number", decimals: defaultDecimals })),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("fmt.curr", { code: defaultCurrency }))
      .setIcon("coins")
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
      .setTitle(t("fmt.pct"))
      .setIcon("percent")
      .setChecked(curType === "percent")
      .onClick(() => setFmt({ type: "percent", decimals: 1 })),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("fmt.date"))
      .setIcon("calendar")
      .setChecked(curType === "date")
      .onClick(() => setFmt({ type: "date" })),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("fmt.text"))
      .setIcon("type")
      .setChecked(curType === "text")
      .onClick(() => setFmt({ type: "text" })),
  );

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle(t("fmt.incDec"))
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
      .setTitle(t("fmt.decDec"))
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
      .setTitle(t("clr.defBg"))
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
        .setTitle(t(COLOR_KEYS[color]))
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
      .setTitle(t("menu.renameSheet"))
      .setIcon("pencil")
      .onClick(() => {
        new SheetRenameModal(app, sheet.name, (nextName) => {
          store.renameSheet(sheetId, nextName);
        }).open();
      }),
  );
  menu.addItem((item) =>
    item
      .setTitle(t("menu.dupSheet"))
      .setIcon("copy")
      .onClick(() => {
        store.duplicateSheet(sheetId);
      }),
  );

  if (wb.sheets.length > 1) {
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle(t("menu.delSheet"))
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
export function insertAutoSum(
  store: WorkbookStore,
  grid: VirtualGrid,
  localizedFormulas = false,
): void {
  const sheet = store.getActiveSheet();
  const sel = store.getSelection();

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
    const fnName = getLocalizedFunctionName("SUM", getActiveLocale(), localizedFormulas);
    grid.startEdit(active, `=${fnName}(`);
  }
}

export function runMergeWithConfirm(
  app: App,
  store: WorkbookStore,
  mode: MergeMode,
  onDone?: () => void,
): void {
  const status = store.checkMergeRange(mode);
  if (status === "noop") {
    onDone?.();
    return;
  }
  if (status === "frozen-seam") {
    new Notice(t("ntc.mergeFrozen"));
    onDone?.();
    return;
  }
  if (status === "ok") {
    store.mergeRange(mode);
    onDone?.();
    return;
  }
  new MergeConfirmModal(
    app,
    () => {
      store.mergeRange(mode);
    },
    onDone,
  ).open();
}

class MergeConfirmModal extends Modal {
  constructor(
    app: App,
    private readonly onConfirm: () => void,
    private readonly onDone?: () => void,
  ) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.setTitle(t("dlg.mergeWarnTitle"));
    contentEl.createEl("p", { text: t("dlg.mergeWarnDesc") });

    new Setting(contentEl)
      .addButton((btn) =>
        btn
          .setButtonText(t("tb.merge"))
          .setClass("mod-warning")
          .onClick(() => {
            this.onConfirm();
            this.close();
          }),
      )
      .addButton((btn) =>
        btn.setButtonText(t("menu.cancel")).onClick(() => this.close()),
      );
  }

  override onClose(): void {
    this.contentEl.empty();
    this.onDone?.();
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
    this.setTitle(t("menu.renameSheet"));

    new Setting(contentEl).setName(t("menu.sheetName")).addText((text) => {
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
          .setButtonText(t("menu.save"))
          .setCta()
          .onClick(() => this.submit()),
      )
      .addButton((btn) =>
        btn.setButtonText(t("menu.cancel")).onClick(() => this.close()),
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
