import { Plugin } from "obsidian";

export default class SheetsPlugin extends Plugin {
  override onload(): void {
    // Plugin view, commands, and settings are registered in subsequent milestones.
  }

  override onunload(): void {
    // Obsidian automatically cleans up registered events, views, and extensions.
  }
}
