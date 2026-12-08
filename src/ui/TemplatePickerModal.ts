import { App, FuzzySuggestModal } from "obsidian";
import { t } from "../i18n/index";
import { SHEET_TEMPLATES, type SheetTemplate } from "../model/templates";

export class TemplatePickerModal extends FuzzySuggestModal<SheetTemplate> {
  constructor(
    app: App,
    private readonly onPick: (template: SheetTemplate) => void,
  ) {
    super(app);
    this.setPlaceholder(t("tpl.ph"));
  }

  override getItems(): SheetTemplate[] {
    return SHEET_TEMPLATES;
  }

  override getItemText(item: SheetTemplate): string {
    return `${item.name} — ${item.description}`;
  }

  override onChooseItem(item: SheetTemplate): void {
    this.onPick(item);
  }
}
