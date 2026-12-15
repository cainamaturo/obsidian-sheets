export type ExternalReloadAction = "noop" | "apply" | "conflict";

export interface ExternalReloadState {
  clear: boolean;
  hasStore: boolean;
  isDirty: boolean;
  sameAsLastSaved: boolean;
}

/**
 * Decides how `SheetView.setViewData(data, clear)` should handle incoming disk data.
 * Prevents external sync/git edits from silently discarding unsaved local edits.
 */
export function classifyExternalReload(
  state: ExternalReloadState,
): ExternalReloadAction {
  if (!state.clear && state.hasStore && state.sameAsLastSaved) {
    return "noop";
  }
  if (!state.clear && state.hasStore && state.isDirty) {
    return "conflict";
  }
  return "apply";
}
