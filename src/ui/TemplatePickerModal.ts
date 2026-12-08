import { App, FuzzySuggestModal } from "obsidian";
import { SHEET_TEMPLATES, type SheetTemplate } from "../model/templates";

export class TemplatePickerModal extends FuzzySuggestModal<SheetTemplate> {
  constructor(
    app: App,
    private readonly onPick: (template: SheetTemplate) => void,
  ) {
    super(app);
    this.setPlaceholder("Choose a spreadsheet template...");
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
