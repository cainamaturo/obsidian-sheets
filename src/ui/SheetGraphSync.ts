import { App, Component, TAbstractFile, TFile, WorkspaceLeaf } from "obsidian";
import { extractWorkbookLinks } from "../model/links";
import { parseWorkbookJson } from "../model/schema";

interface GraphNodeEntry {
  type: string;
  links: Record<string, boolean>;
}

interface GraphDataPayload {
  nodes: Record<string, GraphNodeEntry>;
  numLinks?: number;
}

interface GraphRendererLike {
  setData?: (data: GraphDataPayload) => unknown;
}

interface GraphOptionsLike {
  showAttachments?: boolean;
  hideUnresolved?: boolean;
  showOrphans?: boolean;
  localFile?: string | null;
  localJumps?: number;
  localForelinks?: boolean;
  localBacklinks?: boolean;
}

interface GraphDataEngineLike {
  options?: GraphOptionsLike;
  fileFilter?: Record<string, boolean>;
  hasFilter?: boolean;
  currentFocusFile?: string | null;
  render?: () => unknown;
}

interface GraphViewLike {
  renderer?: GraphRendererLike;
  dataEngine?: GraphDataEngineLike;
}

interface PatchedRendererRecord {
  renderer: GraphRendererLike;
  originalSetData: (data: GraphDataPayload) => unknown;
  wrappedSetData: (data: GraphDataPayload) => unknown;
}

/**
 * Integrates `.sheet` files into Obsidian's Global Graph View, Local Graph View,
 * and `metadataCache` link graph so spreadsheets appear as first-class nodes
 * (even when "Attachments" is toggled off) with full incoming & outgoing links.
 */
export class SheetGraphSync extends Component {
  private readonly sheetResolved = new Map<string, Record<string, number>>();
  private readonly sheetUnresolved = new Map<string, Record<string, number>>();
  private readonly patchedRenderers = new Map<GraphRendererLike, PatchedRendererRecord>();
  private refreshTimer: number | null = null;
  private isRefreshing = false;

  constructor(private readonly app: App) {
    super();
  }

  override onload(): void {
    this.app.workspace.onLayoutReady(() => {
      void this.rebuildAllSheetLinks().then(() => {
        this.patchAllGraphViews();
        this.refreshOpenGraphViews();
      });
    });

    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.patchAllGraphViews();
      }),
    );

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.patchAllGraphViews();
      }),
    );

    this.registerEvent(
      this.app.vault.on("create", (file: TAbstractFile) => {
        if (file instanceof TFile && file.extension === "sheet") {
          void this.indexSheetFile(file).then(() => this.scheduleGraphRefresh());
        }
      }),
    );

    this.registerEvent(
      this.app.vault.on("modify", (file: TAbstractFile) => {
        if (file instanceof TFile && file.extension === "sheet") {
          void this.indexSheetFile(file).then(() => this.scheduleGraphRefresh());
        }
      }),
    );

    this.registerEvent(
      this.app.vault.on("rename", (file: TAbstractFile, oldPath: string) => {
        if (file instanceof TFile && file.extension === "sheet") {
          this.removeSheetFromCache(oldPath);
          void this.indexSheetFile(file).then(() => this.scheduleGraphRefresh());
        } else if (file instanceof TFile) {
          // A target note may have been renamed; re-resolve existing .sheet links
          void this.rebuildAllSheetLinks().then(() => this.scheduleGraphRefresh());
        }
      }),
    );

    this.registerEvent(
      this.app.vault.on("delete", (file: TAbstractFile) => {
        if (file instanceof TFile && file.extension === "sheet") {
          this.removeSheetFromCache(file.path);
          this.scheduleGraphRefresh();
        }
      }),
    );

    this.registerEvent(
      this.app.metadataCache.on("resolved", () => {
        this.syncMapsToMetadataCache();
        this.scheduleGraphRefresh();
      }),
    );
  }

  override onunload(): void {
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }

    // Restore every patched graph renderer cleanly
    for (const rec of this.patchedRenderers.values()) {
      if (rec.renderer.setData === rec.wrappedSetData) {
        rec.renderer.setData = rec.originalSetData;
      }
    }
    this.patchedRenderers.clear();

    // Remove synthetic .sheet entries from metadataCache
    for (const path of this.sheetResolved.keys()) {
      delete this.app.metadataCache.resolvedLinks[path];
    }
    for (const path of this.sheetUnresolved.keys()) {
      delete this.app.metadataCache.unresolvedLinks[path];
    }
    this.sheetResolved.clear();
    this.sheetUnresolved.clear();
    this.refreshOpenGraphViews();
  }

  private async rebuildAllSheetLinks(): Promise<void> {
    const existingPaths = new Set(this.sheetResolved.keys());
    const sheetFiles = this.app.vault
      .getFiles()
      .filter((f) => f.extension === "sheet");

    for (const file of sheetFiles) {
      existingPaths.delete(file.path);
      await this.indexSheetFile(file);
    }

    for (const stalePath of existingPaths) {
      this.removeSheetFromCache(stalePath);
    }
  }

  private async indexSheetFile(file: TFile): Promise<void> {
    try {
      const raw = await this.app.vault.cachedRead(file);
      const parsed = parseWorkbookJson(raw);
      const resolved: Record<string, number> = {};
      const unresolved: Record<string, number> = {};

      if (parsed.ok) {
        const links = extractWorkbookLinks(parsed.workbook);
        for (const linkpath of links) {
          const dest = this.app.metadataCache.getFirstLinkpathDest(
            linkpath,
            file.path,
          );
          if (dest) {
            resolved[dest.path] = (resolved[dest.path] ?? 0) + 1;
          } else {
            unresolved[linkpath] = (unresolved[linkpath] ?? 0) + 1;
          }
        }
      }

      this.sheetResolved.set(file.path, resolved);
      this.sheetUnresolved.set(file.path, unresolved);
      this.app.metadataCache.resolvedLinks[file.path] = resolved;
      this.app.metadataCache.unresolvedLinks[file.path] = unresolved;
    } catch {
      // Ignore transient file read errors during sync
    }
  }

  private removeSheetFromCache(path: string): void {
    this.sheetResolved.delete(path);
    this.sheetUnresolved.delete(path);
    delete this.app.metadataCache.resolvedLinks[path];
    delete this.app.metadataCache.unresolvedLinks[path];
  }

  private syncMapsToMetadataCache(): void {
    for (const [path, links] of this.sheetResolved) {
      this.app.metadataCache.resolvedLinks[path] = links;
    }
    for (const [path, links] of this.sheetUnresolved) {
      this.app.metadataCache.unresolvedLinks[path] = links;
    }
  }

  private scheduleGraphRefresh(): void {
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      this.patchAllGraphViews();
      this.refreshOpenGraphViews();
    }, 150);
  }

  private getGraphLeaves(): WorkspaceLeaf[] {
    return [
      ...this.app.workspace.getLeavesOfType("graph"),
      ...this.app.workspace.getLeavesOfType("localgraph"),
    ];
  }

  private patchAllGraphViews(): void {
    for (const leaf of this.getGraphLeaves()) {
      const view = leaf.view as unknown as GraphViewLike;
      const renderer = view?.renderer;
      const dataEngine = view?.dataEngine;
      if (!renderer || typeof renderer.setData !== "function" || !dataEngine) {
        continue;
      }
      if (this.patchedRenderers.has(renderer)) {
        continue;
      }

      const originalSetData = renderer.setData.bind(renderer);
      const wrappedSetData = (data: GraphDataPayload): unknown => {
        try {
          this.augmentGraphData(data, dataEngine);
        } catch {
          // Never block native Graph View rendering if internals change
        }
        return originalSetData(data);
      };

      renderer.setData = wrappedSetData;
      this.patchedRenderers.set(renderer, {
        renderer,
        originalSetData,
        wrappedSetData,
      });

      // Immediately re-render newly opened graph leaf so .sheet nodes appear right away
      if (typeof dataEngine.render === "function") {
        dataEngine.render();
      }
    }
  }

  private refreshOpenGraphViews(): void {
    if (this.isRefreshing) return;
    this.isRefreshing = true;
    try {
      for (const leaf of this.getGraphLeaves()) {
        const view = leaf.view as unknown as GraphViewLike;
        view?.dataEngine?.render?.();
      }
    } finally {
      this.isRefreshing = false;
    }
  }

  private augmentGraphData(
    data: GraphDataPayload,
    dataEngine: GraphDataEngineLike,
  ): void {
    if (!data || typeof data.nodes !== "object" || data.nodes === null) return;
    const opts = dataEngine.options ?? {};
    const sheetFiles = this.app.vault
      .getFiles()
      .filter((f) => f.extension === "sheet");
    if (sheetFiles.length === 0) return;

    const sheetPaths = new Set(sheetFiles.map((f) => f.path));
    const resolvedAll = this.app.metadataCache.resolvedLinks;
    const unresolvedAll = this.app.metadataCache.unresolvedLinks;

    const passesFilter = (path: string): boolean => {
      if (!dataEngine.hasFilter) return true;
      const ff = dataEngine.fileFilter;
      if (!ff) return true;
      return Object.prototype.hasOwnProperty.call(ff, path) ? Boolean(ff[path]) : false;
    };

    // Handle Local Graph mode
    if (opts.localFile) {
      this.augmentLocalGraph(data, opts, sheetPaths, passesFilter, resolvedAll);
      return;
    }

    // Global Graph mode: ensure every passing .sheet file is a first-class node (type: "")
    for (const path of sheetPaths) {
      if (!passesFilter(path)) continue;
      const existing = data.nodes[path];
      if (existing) {
        if (existing.type === "attachment") {
          existing.type = "";
        }
      } else {
        data.nodes[path] = { type: "", links: {} };
      }
    }

    // Wire incoming links from existing nodes (e.g. Markdown embeds/links -> .sheet)
    for (const [srcPath, srcNode] of Object.entries(data.nodes)) {
      const targets = resolvedAll[srcPath];
      if (!targets) continue;
      for (const targetPath of Object.keys(targets)) {
        if (sheetPaths.has(targetPath) && data.nodes[targetPath]) {
          srcNode.links[targetPath] = true;
        }
      }
    }

    // Wire outgoing links from .sheet nodes -> other vault notes / sheets
    for (const sheetPath of sheetPaths) {
      const sheetNode = data.nodes[sheetPath];
      if (!sheetNode) continue;

      const targets = this.sheetResolved.get(sheetPath) ?? resolvedAll[sheetPath];
      if (targets) {
        for (const dstPath of Object.keys(targets)) {
          if (data.nodes[dstPath]) {
            sheetNode.links[dstPath] = true;
          }
        }
      }

      if (!opts.hideUnresolved) {
        const unres = this.sheetUnresolved.get(sheetPath) ?? unresolvedAll[sheetPath];
        if (unres) {
          for (const missingName of Object.keys(unres)) {
            if (!data.nodes[missingName]) {
              data.nodes[missingName] = { type: "unresolved", links: {} };
            }
            sheetNode.links[missingName] = true;
          }
        }
      }
    }

    // Honor "Orphans" toggle cleanly for .sheet nodes
    if (opts.showOrphans === false) {
      const connected = new Set<string>();
      for (const [srcPath, node] of Object.entries(data.nodes)) {
        for (const dstPath of Object.keys(node.links)) {
          if (data.nodes[dstPath]) {
            connected.add(srcPath);
            connected.add(dstPath);
          }
        }
      }
      for (const sheetPath of sheetPaths) {
        if (data.nodes[sheetPath] && !connected.has(sheetPath)) {
          delete data.nodes[sheetPath];
        }
      }
    }

    // Preserve focused node highlight
    if (dataEngine.currentFocusFile && data.nodes[dataEngine.currentFocusFile]) {
      data.nodes[dataEngine.currentFocusFile]!.type = "focused";
    }
  }

  private augmentLocalGraph(
    data: GraphDataPayload,
    opts: GraphOptionsLike,
    sheetPaths: Set<string>,
    passesFilter: (path: string) => boolean,
    resolvedAll: Record<string, Record<string, number>>,
  ): void {
    const root = opts.localFile;
    if (!root) return;

    const maxDepth = Math.max(1, opts.localJumps ?? 1);
    const includeFore = opts.localForelinks !== false;
    const includeBack = opts.localBacklinks !== false;

    // Build reverse adjacency map once for local traversal
    const backlinks = new Map<string, string[]>();
    for (const [src, targets] of Object.entries(resolvedAll)) {
      for (const dst of Object.keys(targets)) {
        const list = backlinks.get(dst);
        if (list) list.push(src);
        else backlinks.set(dst, [src]);
      }
    }

    // BFS from localFile so both `.sheet` local graphs and notes linking to `.sheet` work
    const visited = new Set<string>([root]);
    const queue: Array<{ path: string; depth: number }> = [{ path: root, depth: 0 }];
    const edges: Array<[string, string]> = [];

    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur.depth >= maxDepth) continue;

      if (includeFore) {
        const fwd = resolvedAll[cur.path];
        if (fwd) {
          for (const dst of Object.keys(fwd)) {
            if (!sheetPaths.has(cur.path) && !sheetPaths.has(dst)) continue;
            if (!passesFilter(dst) && dst !== root) continue;
            edges.push([cur.path, dst]);
            if (!visited.has(dst)) {
              visited.add(dst);
              queue.push({ path: dst, depth: cur.depth + 1 });
            }
          }
        }
      }

      if (includeBack) {
        const bwd = backlinks.get(cur.path);
        if (bwd) {
          for (const src of bwd) {
            if (!sheetPaths.has(cur.path) && !sheetPaths.has(src)) continue;
            if (!passesFilter(src) && src !== root) continue;
            edges.push([src, cur.path]);
            if (!visited.has(src)) {
              visited.add(src);
              queue.push({ path: src, depth: cur.depth + 1 });
            }
          }
        }
      }
    }

    if (sheetPaths.has(root) && !data.nodes[root]) {
      data.nodes[root] = { type: "focused", links: {} };
    }

    for (const p of visited) {
      const existingNode = data.nodes[p];
      if (!existingNode) {
        data.nodes[p] = { type: p === root ? "focused" : "", links: {} };
      } else if (sheetPaths.has(p) && existingNode.type === "attachment") {
        existingNode.type = p === root ? "focused" : "";
      }
    }

    for (const [src, dst] of edges) {
      const srcNode = data.nodes[src];
      if (srcNode && data.nodes[dst]) {
        srcNode.links[dst] = true;
      }
    }
  }
}
