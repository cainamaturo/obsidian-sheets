import type { App, Component, TFile, View } from "obsidian";

export interface EmbedContextLike {
  app: App;
  containerEl: HTMLElement;
  sourcePath: string;
}

export interface ObsidianEmbedRegistry {
  isExtensionRegistered?: (ext: string) => boolean;
  registerExtension: (
    ext: string,
    creator: (ctx: EmbedContextLike, file: TFile, subpath: string) => Component,
  ) => void;
  unregisterExtension: (ext: string) => void;
}

export interface GraphNodeEntry {
  type: string;
  links: Record<string, boolean>;
}

export interface GraphDataPayload {
  nodes: Record<string, GraphNodeEntry>;
  numLinks?: number;
}

export interface GraphRendererLike {
  setData: (data: GraphDataPayload) => unknown;
}

export interface GraphOptionsLike {
  showAttachments?: boolean;
  hideUnresolved?: boolean;
  showOrphans?: boolean;
  localFile?: string | null;
  localJumps?: number;
  localForelinks?: boolean;
  localBacklinks?: boolean;
}

export interface GraphDataEngineLike {
  options?: GraphOptionsLike;
  fileFilter?: Record<string, boolean>;
  hasFilter?: boolean;
  currentFocusFile?: string | null;
  render?: () => unknown;
}

export interface GraphInternals {
  renderer: GraphRendererLike;
  dataEngine: GraphDataEngineLike;
}

/**
 * Accesses Obsidian's internal `app.embedRegistry` (verified against Obsidian 1.16.0).
 * Returns `null` if unavailable or if expected methods are missing.
 */
export function getEmbedRegistry(app: App): ObsidianEmbedRegistry | null {
  try {
    const maybeApp = app as unknown as { embedRegistry?: Partial<ObsidianEmbedRegistry> };
    const registry = maybeApp?.embedRegistry;
    if (
      !registry ||
      typeof registry.registerExtension !== "function" ||
      typeof registry.unregisterExtension !== "function"
    ) {
      return null;
    }
    return registry as ObsidianEmbedRegistry;
  } catch {
    return null;
  }
}

/**
 * Reads an internal vault config key via `vault.getConfig(key)` (verified against Obsidian 1.16.0).
 * Returns `undefined` when unavailable.
 */
export function getVaultConfig(app: App, key: string): unknown {
  try {
    const vault = app.vault as unknown as {
      getConfig?: (k: string) => unknown;
    };
    if (typeof vault?.getConfig !== "function") return undefined;
    return vault.getConfig(key);
  } catch {
    return undefined;
  }
}

/**
 * Accesses internal `renderer` and `dataEngine` on Obsidian graph/localgraph views
 * (verified against Obsidian 1.16.0). Returns `null` if internals are unavailable.
 */
export function getGraphInternals(view: View): GraphInternals | null {
  try {
    const maybeView = view as unknown as {
      renderer?: Partial<GraphRendererLike>;
      dataEngine?: GraphDataEngineLike;
    };
    const renderer = maybeView?.renderer;
    const dataEngine = maybeView?.dataEngine;
    if (
      !renderer ||
      typeof renderer.setData !== "function" ||
      !dataEngine ||
      typeof dataEngine !== "object"
    ) {
      return null;
    }
    return {
      renderer: renderer as GraphRendererLike,
      dataEngine,
    };
  } catch {
    return null;
  }
}
