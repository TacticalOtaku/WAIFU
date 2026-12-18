import { ACCENT_OPTIONS, MODULE_ID, THEME_OPTIONS } from "../constants.mjs";
import {
  compareAuditReports,
  formatReportHtml,
  formatReportHtmlBody,
  formatReportJournalHtml,
  formatReportJson,
  formatReportMarkdown
} from "../core/report.mjs";
import {
  reconcileChatPruned,
  reconcileCombatsCleaned,
  reconcileFlagIgnore,
  reconcileSceneIgnore,
  reconcileSettingIgnore,
  reconcileUuidIgnore
} from "../core/report-sync.mjs";
import { escapeHtml, formatBytes } from "../core/utils.mjs";
import {
  archiveAndPruneChatMessages,
  cleanupStaleCombats,
  downloadStorageBackup,
  focusSceneOnCanvas
} from "../foundry/auto-fixer.mjs";
import {
  buildCandidateCatalog,
  readLastAuditReport,
  runWorldAudit,
  saveLastAuditReport,
  setIgnoreRules,
  toggleIgnoreRule
} from "../foundry/world-audit-runner.mjs";
import {
  runAutofixQueue,
  runCleanupAllOrphans,
  runFlagGroupsDeletion,
  runRestoreBackup,
  runScenesDisableLightAnims,
  runScenesOrphanTokenCleanup,
  runScenesWallCleanup,
  runSettingsDeletion,
  runUuidBatchPatch,
  runWebpConversion
} from "./audit-actions.mjs";
import {
  archiveChatDialog,
  inspectFlagGroupDialog,
  inspectSettingDialog,
  manageIgnoreRulesDialog,
  openManualUuidPickerDialog,
  openModuleSettingsDialog
} from "./audit-dialogs.mjs";
import {
  buildAuditViewContext,
  canReplace,
  canUnlink,
  isUnmatchedLink,
  readThresholdEdits
} from "./audit-view-model.mjs";
import { WaifuBaseApp, yieldToUi } from "./base-app.mjs";
import { WaifuEntityAuditApp } from "./entity-audit-app.mjs";
import { EntityAuditController } from "./entity-audit-controller.mjs";

const TEXT_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * Foundry v14 ApplicationV2 diagnostic report workspace for world auditing and safe auto-fixes.
 */
export class WaifuAuditApp extends WaifuBaseApp {
  constructor(options = {}) {
    super(options);
    this._report = options.report ?? readLastAuditReport() ?? null;
    this._customComparison = null;
    this._activeTab = "hub";
    this._drawerSceneId = null;
    this._autofixChecked = new Set();
    this._autofixQueueStamp = null;
    this._autofixBackupFirst = true;
    this._reportMode = "visual";
    this._reportRevision = 0;
    this._previewCache = new Map();
    this._catalogCache = null;
    this._previewRenderSeq = 0;
    this._tabSeq = 0;
    this._updateUuidLabel = false;
    this._appearanceOpen = false;
    this._filters = {
      scenesQuery: "",
      scenesTag: "all",
      uuidsQuery: "",
      uuidsTag: "all",
      storageQuery: "",
      storageTag: "all"
    };
    this._selection = {
      scenes: new Set(),
      uuids: new Set(),
      settings: new Set(),
      flags: new Set()
    };
    this._lastCheckedIndex = {};
    this._initialAuditScheduled = false;
    this._sortState = {};
    this._scrollState = {};
    this._docClickListener = null;
    this._entityAudit = new EntityAuditController(this, {
      getContainer: () => this.element?.querySelector('[data-panel="entities"]') ?? null,
      showPopout: true
    });
  }

  static DEFAULT_OPTIONS = {
    id: "waifu-audit-window",
    tag: "div",
    classes: ["waifu-window", "waifu-root"],
    window: {
      title: "WAIFU.WindowTitle",
      icon: "fa-solid fa-stethoscope",
      resizable: true,
      minimizable: true
    },
    position: {
      width: 1180,
      height: 820
    },
    actions: {
      ...WaifuBaseApp.BASE_ACTIONS,
      ...EntityAuditController.ACTIONS,
      openEntityAuditWindow: () => WaifuEntityAuditApp.openWindow(),
      runAudit: WaifuAuditApp.#onRunAudit,
      selectTab: WaifuAuditApp.#onSelectTab,
      drillDown: WaifuAuditApp.#onDrillDown,
      resetFilters: WaifuAuditApp.#onResetFilters,
      openSceneDrawer: WaifuAuditApp.#onOpenSceneDrawer,
      closeSceneDrawer: WaifuAuditApp.#onCloseSceneDrawer,
      closeDrawerBackdrop: WaifuAuditApp.#onCloseDrawerBackdrop,
      toggleAutofixItem: WaifuAuditApp.#onToggleAutofixItem,
      toggleAutofixBackupFirst: WaifuAuditApp.#onToggleAutofixBackupFirst,
      executeSelectedAutofixes: WaifuAuditApp.#onExecuteSelectedAutofixes,
      saveInlineThresholds: WaifuAuditApp.#onSaveInlineThresholds,
      openFoundrySettings: WaifuAuditApp.#onOpenFoundrySettings,
      setReportMode: WaifuAuditApp.#onSetReportMode,
      toggleAppearanceMenu: WaifuAuditApp.#onToggleAppearanceMenu,
      setTheme: WaifuAuditApp.#onSetTheme,
      setAccent: WaifuAuditApp.#onSetAccent,
      openModuleSettings: WaifuAuditApp.#onOpenModuleSettings,
      setSceneFilter: WaifuAuditApp.#onSetFilter,
      setUuidFilter: WaifuAuditApp.#onSetFilter,
      setStorageFilter: WaifuAuditApp.#onSetFilter,
      sortTable: WaifuAuditApp.#onSortTable,
      convertSingleAsset: WaifuAuditApp.#onConvertSingleAsset,
      batchConvertWebp: WaifuAuditApp.#onBatchConvertWebp,
      dedupeSceneWalls: WaifuAuditApp.#onDedupeSceneWalls,
      batchDedupeWalls: WaifuAuditApp.#onBatchDedupeWalls,
      dedupeNearWalls: WaifuAuditApp.#onDedupeNearWalls,
      batchDedupeNearWalls: WaifuAuditApp.#onBatchDedupeNearWalls,
      cleanOrphanTokens: WaifuAuditApp.#onCleanOrphanTokens,
      batchCleanOrphanTokens: WaifuAuditApp.#onBatchCleanOrphanTokens,
      disableSceneLightAnims: WaifuAuditApp.#onDisableSceneLightAnims,
      focusSceneCanvas: WaifuAuditApp.#onFocusSceneCanvas,
      toggleUpdateUuidLabel: WaifuAuditApp.#onToggleUpdateUuidLabel,
      applySingleUuid: WaifuAuditApp.#onApplySingleUuid,
      pickUuidManual: WaifuAuditApp.#onPickUuidManual,
      unlinkSingleUuid: WaifuAuditApp.#onUnlinkSingleUuid,
      batchApplyExactUuids: WaifuAuditApp.#onBatchApplyExactUuids,
      batchUnlinkNoMatch: WaifuAuditApp.#onBatchUnlinkNoMatch,
      inspectSetting: WaifuAuditApp.#onInspectSetting,
      deleteSingleSetting: WaifuAuditApp.#onDeleteSingleSetting,
      deleteAllOrphanSettings: WaifuAuditApp.#onDeleteAllOrphanSettings,
      inspectFlagGroup: WaifuAuditApp.#onInspectFlagGroup,
      deleteFlagGroup: WaifuAuditApp.#onDeleteFlagGroup,
      deleteAllOrphanFlags: WaifuAuditApp.#onDeleteAllOrphanFlags,
      cleanupAllOrphans: WaifuAuditApp.#onCleanupAllOrphans,
      fixAllRecommended: WaifuAuditApp.#onFixAllRecommended,
      backupStorage: WaifuAuditApp.#onBackupStorage,
      restoreBackup: WaifuAuditApp.#onRestoreBackup,
      compareReportFile: WaifuAuditApp.#onCompareReportFile,
      clearComparison: WaifuAuditApp.#onClearComparison,
      toggleIgnoreItem: WaifuAuditApp.#onToggleIgnoreItem,
      manageIgnoreRules: WaifuAuditApp.#onManageIgnoreRules,
      archiveChatMessages: WaifuAuditApp.#onArchiveChatMessages,
      cleanStaleCombats: WaifuAuditApp.#onCleanStaleCombats,
      exportHtml: WaifuAuditApp.#onExportHtml,
      exportMarkdown: WaifuAuditApp.#onExportMarkdown,
      exportJson: WaifuAuditApp.#onExportJson,
      copyMarkdown: WaifuAuditApp.#onCopyMarkdown,
      saveJournalReport: WaifuAuditApp.#onSaveJournalReport,
      openDocumentSheet: WaifuAuditApp.#onOpenDocumentSheet,
      clearSelection: WaifuAuditApp.#onClearSelection,
      ignoreSelectedItems: WaifuAuditApp.#onIgnoreSelectedItems,
      deleteSelectedSettings: WaifuAuditApp.#onDeleteSelectedSettings,
      deleteSelectedFlagGroups: WaifuAuditApp.#onDeleteSelectedFlagGroups,
      replaceSelectedUuids: WaifuAuditApp.#onReplaceSelectedUuids,
      unlinkSelectedUuids: WaifuAuditApp.#onUnlinkSelectedUuids,
      convertSelectedScenesWebp: WaifuAuditApp.#onConvertSelectedScenesWebp,
      dedupeSelectedScenesWalls: WaifuAuditApp.#onDedupeSelectedScenesWalls,
      dedupeSelectedScenesNearWalls: WaifuAuditApp.#onDedupeSelectedScenesNearWalls,
      cleanSelectedScenesTokens: WaifuAuditApp.#onCleanSelectedScenesTokens,
      disableSelectedScenesLightAnims: WaifuAuditApp.#onDisableSelectedScenesLightAnims
    }
  };

  static PARTS = {
    masthead: {
      template: `modules/${MODULE_ID}/templates/masthead.hbs`
    },
    main: {
      template: `modules/${MODULE_ID}/templates/main.hbs`,
      scrollable: [".waifu-panel"]
    }
  };

  /**
   * Ensure singleton window opens cleanly, restoring the last persisted audit or triggering the first automatic scan.
   * @param {Object | null} initialReport
   * @returns {WaifuAuditApp}
   */
  static openWindow(initialReport = null) {
    const existing = foundry.applications.instances.get(WaifuAuditApp.DEFAULT_OPTIONS.id);
    if (existing) {
      const next = initialReport ?? existing._report ?? readLastAuditReport();
      if (next !== existing._report || initialReport) {
        existing._report = next;
        existing._customComparison = null;
        existing._drawerSceneId = null;
        existing._autofixQueueStamp = null;
        existing.#clearAllSelections();
        existing.#invalidateReportPreviewCache();
      }
      existing.render({ force: true });
      return existing;
    }
    const app = new WaifuAuditApp({ report: initialReport });
    if (!app._report) {
      app._initialAuditScheduled = true;
      queueMicrotask(() => app.executeAudit());
    }
    app.render({ force: true });
    return app;
  }

  async _prepareContext(options) {
    const baseContext = await super._prepareContext(options);
    return buildAuditViewContext(this, baseContext, options);
  }

  _preRender(context, options) {
    super._preRender?.(context, options);
    if (!this.element || (options?.parts && !options.parts.includes("main"))) return;
    for (const panel of this.element.querySelectorAll("[data-panel]")) {
      if (panel.hidden) continue;
      this._scrollState[`panel:${panel.dataset.panel}`] = panel.scrollTop;
    }
    for (const wrap of this.element.querySelectorAll(".waifu-table-wrap")) {
      if (wrap.closest("[data-panel]")?.hidden) continue;
      const tbl = wrap.querySelector("table[data-waifu-table]");
      if (tbl) {
        this._scrollState[`table:${tbl.dataset.waifuTable}`] = {
          top: wrap.scrollTop,
          left: wrap.scrollLeft
        };
      }
    }
  }

  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    if (!this._report && !this._busy && !this._initialAuditScheduled) {
      this._initialAuditScheduled = true;
      queueMicrotask(() => this.executeAudit({ silent: true }));
    }
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this._applyRootThemeAttributes();

    if (options?.parts && !options.parts.includes("main")) return;
    this.#bindTabKeyboard();
    this._bindWorkspaceShortcuts(() => WaifuAuditApp.#onCloseSceneDrawer.call(this));
    this.#bindMenuDismiss();
    this.#bindPanel();
  }

  #bindPanel() {
    if (this._activeTab === "entities") this._entityAudit.bindDom();
    if (["scenes", "uuids", "storage"].includes(this._activeTab)) {
      this.#bindFilterInputs();
      this.#bindSelectionControls();
      this.#reapplySortState();
      this.#applyDomFilters();
    }
    this.#restoreScrollState();
    if (this._drawerSceneId) this.#focusDrawer();
  }

  async close(options = {}) {
    this._drawerSceneId = null;
    this._tabSeq += 1;
    this._previewRenderSeq += 1;
    if (this._docClickListener) {
      document.removeEventListener("pointerdown", this._docClickListener);
      this._docClickListener = null;
    }
    return super.close(options);
  }

  #bindFilterInputs() {
    for (const input of this.element.querySelectorAll("[data-filter-input]")) {
      if (input.dataset.waifuBound) continue;
      input.dataset.waifuBound = "1";
      input.addEventListener("input", (event) => {
        const kind = event.currentTarget.dataset.filterInput;
        const val = event.currentTarget.value ?? "";
        this._filters[`${kind}Query`] = val;
        this.#applyDomFilters();
      });
    }
  }

  #bindTabKeyboard() {
    const tablist = this.element.querySelector('[role="tablist"]');
    if (!tablist || tablist.dataset.waifuBound) return;
    tablist.dataset.waifuBound = "1";

    tablist.addEventListener("keydown", (event) => {
      const tabs = [...tablist.querySelectorAll('[role="tab"]')];
      const currentIdx = tabs.indexOf(document.activeElement);
      if (currentIdx < 0) return;

      let nextIdx = -1;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        nextIdx = (currentIdx + 1) % tabs.length;
      } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
      } else if (event.key === "Home") {
        nextIdx = 0;
      } else if (event.key === "End") {
        nextIdx = tabs.length - 1;
      }
      if (nextIdx < 0) return;

      event.preventDefault();
      const targetTab = tabs[nextIdx];
      void this.#switchTab(targetTab.dataset.tab);
    });
  }

  #bindMenuDismiss() {
    if (this._docClickListener) {
      document.removeEventListener("pointerdown", this._docClickListener);
    }
    this._docClickListener = (event) => {
      if (!this._appearanceOpen) return;
      const wrap = this.element.querySelector(".waifu-menu-wrap");
      if (wrap && !wrap.contains(event.target)) {
        this._appearanceOpen = false;
        this.render({ parts: ["masthead"] });
      }
    };
    document.addEventListener("pointerdown", this._docClickListener);
  }

  async #switchTab(tabId) {
    if (this._busy || this._drawerSceneId || !this.element) return;
    const panels = [...this.element.querySelectorAll("[data-panel]")];
    const panel = panels.find((p) => p.dataset.panel === tabId);
    if (!panel || this._activeTab === tabId) return;
    const seq = ++this._tabSeq;
    this._activeTab = tabId;

    for (const tab of this.element.querySelectorAll(".waifu-pill-tab")) {
      const selected = tab.dataset.tab === tabId;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected) {
        tab.focus({ preventScroll: true });
        tab.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }
    for (const item of panels) item.hidden = item !== panel;

    const host = panel.querySelector(".waifu-panel-inner");
    if (!host.childElementCount) {
      panel.setAttribute("aria-busy", "true");
      try {
        const context = await this._prepareContext({ parts: ["main"], deferPreview: true });
        const template = context.drillPills.find((tab) => tab.id === tabId).template;
        const html = await foundry.applications.handlebars.renderTemplate(template, context);
        if (seq !== this._tabSeq || !panel.isConnected) return;
        host.innerHTML = html;
        this.#bindPanel();
      } catch (error) {
        if (seq !== this._tabSeq || !panel.isConnected) return;
        console.warn("WAIFU | Rendering active panel through ApplicationV2", error);
        await this.render({ parts: ["main"] });
        return;
      } finally {
        panel.removeAttribute("aria-busy");
      }
    }
    if (tabId === "report") void this.#scheduleDeferredReportPreview();
  }

  #invalidateReportPreviewCache() {
    this._charts = null;
    this._catalogCache = null;
    this._previewRenderSeq += 1;
    this._reportRevision += 1;
    this._previewCache.clear();
  }

  _buildReportPreviewPayload(report = this._report, mode = this._reportMode, lang = this._getLang()) {
    if (!report) {
      return {
        visualReportHtml: "",
        markdownPreview: "",
        journalPreviewHtml: "",
        hasReportPreview: false
      };
    }

    const normalizedMode = ["visual", "markdown", "journal"].includes(mode) ? mode : "visual";
    const cacheKey = `${this._reportRevision}:${normalizedMode}:${lang}`;
    const cached = this._previewCache.get(cacheKey);
    if (cached) return cached;

    const payload = {
      visualReportHtml: normalizedMode === "visual" ? formatReportHtmlBody(report, { lang }) : "",
      markdownPreview: normalizedMode === "markdown" ? formatReportMarkdown(report, lang) : "",
      journalPreviewHtml: normalizedMode === "journal" ? formatReportJournalHtml(report, lang) : "",
      hasReportPreview: true
    };
    this._previewCache.set(cacheKey, payload);
    return payload;
  }

  #applyPreviewPayloadToHost(host, mode, payload) {
    if (!host) return;
    host.textContent = "";
    if (mode === "markdown") {
      const pre = document.createElement("pre");
      pre.className = "waifu-report-pre";
      pre.textContent = payload.markdownPreview;
      host.appendChild(pre);
    } else if (mode === "journal") {
      const box = document.createElement("div");
      box.className = "waifu-journal-preview";
      box.innerHTML = payload.journalPreviewHtml;
      host.appendChild(box);
    } else {
      const scroll = document.createElement("div");
      scroll.className = "waifu-report-scroll";
      scroll.innerHTML = payload.visualReportHtml;
      host.appendChild(scroll);
    }
    host.dataset.previewRev = String(this._reportRevision);
    host.dataset.previewMode = mode;
  }

  async #scheduleDeferredReportPreview() {
    const root = this.element;
    if (!root) return;
    for (const btn of root.querySelectorAll('[data-action="setReportMode"]')) {
      btn.setAttribute("aria-pressed", btn.dataset.mode === this._reportMode ? "true" : "false");
    }

    const host = root.querySelector("[data-report-preview-body]");
    if (!host || !this._report) return;

    const seq = ++this._previewRenderSeq;
    const mode = this._reportMode;
    const revStr = String(this._reportRevision);
    if (host.dataset.previewRev === revStr && host.dataset.previewMode === mode) return;

    const lang = this._getLang();
    const cacheKey = `${this._reportRevision}:${mode}:${lang}`;
    const cached = this._previewCache.get(cacheKey);
    if (cached) {
      this.#applyPreviewPayloadToHost(host, mode, cached);
      return;
    }

    host.dataset.previewRev = "";
    host.innerHTML = `<div class="waifu-preview-loading"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i><span>${escapeHtml(this._t("WAIFU.Report.PreviewLoading"))}</span></div>`;

    await yieldToUi();
    if (seq !== this._previewRenderSeq || this._activeTab !== "report" || !this.rendered || !this._report) {
      return;
    }

    const currentHost = this.element?.querySelector("[data-report-preview-body]");
    if (!currentHost) return;
    const payload = this._buildReportPreviewPayload(this._report, mode, this._getLang());
    this.#applyPreviewPayloadToHost(currentHost, mode, payload);
  }

  #applyDomFilters() {
    const kind = this._activeTab;
    const panel = this.element.querySelector(`[data-panel="${kind}"]`);
    const query = this._filters[`${kind}Query`].trim().toLowerCase();
    const chips = [...panel.querySelectorAll("[data-filter]")];
    const key = `${kind}Tag`;
    if (!chips.some((chip) => chip.dataset.filter === this._filters[key])) this._filters[key] = "all";
    const tag = this._filters[key];
    for (const chip of chips) chip.setAttribute("aria-pressed", String(chip.dataset.filter === tag));

    const rows = panel.querySelectorAll("[data-waifu-row]");
    let visible = 0;
    for (const row of rows) {
      const matches = (!query || row.dataset.search.includes(query)) &&
        (tag === "all" || row.dataset.category.split(" ").includes(tag));
      if (matches) visible += 1;
      const hidden = !matches;
      if (row.hidden !== hidden) row.hidden = hidden;
    }
    const status = panel.querySelector("[data-filter-count]");
    status.textContent = this._t("WAIFU.Filters.Results", { visible, total: rows.length });
    panel.querySelector("[data-action='resetFilters']").hidden = !query && tag === "all";
    panel.querySelector("[data-filter-empty]").hidden = !rows.length || visible > 0;
    this._lastCheckedIndex = {};
    for (const group of kind === "storage" ? ["settings", "flags"] : [kind]) {
      this.#syncSelectionUi(group);
    }
  }

  #bindSelectionControls() {
    const panel = this.element.querySelector(`[data-panel="${this._activeTab}"]`);
    for (const cb of panel.querySelectorAll("input[data-select-row]")) {
      if (cb.dataset.waifuBound) continue;
      cb.dataset.waifuBound = "1";
      cb.addEventListener("click", (event) => {
        const kind = cb.dataset.selectRow;
        const id = cb.dataset.selectId;
        if (!kind || !id || !this._selection[kind]) return;

        const visibleBoxes = [
          ...this.element.querySelectorAll(`input[data-select-row="${CSS.escape(kind)}"]`)
        ].filter((el) => !el.closest("tr")?.hidden);
        const idx = visibleBoxes.indexOf(cb);
        const lastIdx = this._lastCheckedIndex[kind];

        if (event.shiftKey && Number.isInteger(lastIdx) && lastIdx >= 0 && idx >= 0) {
          const start = Math.min(lastIdx, idx);
          const end = Math.max(lastIdx, idx);
          const targetChecked = Boolean(cb.checked);
          for (let i = start; i <= end; i += 1) {
            const box = visibleBoxes[i];
            box.checked = targetChecked;
            const boxId = box.dataset.selectId;
            if (boxId) {
              if (targetChecked) this._selection[kind].add(boxId);
              else this._selection[kind].delete(boxId);
            }
          }
        } else if (cb.checked) {
          this._selection[kind].add(id);
        } else {
          this._selection[kind].delete(id);
        }

        this._lastCheckedIndex[kind] = idx >= 0 ? idx : null;
        this.#syncSelectionUi(kind);
      });
    }

    for (const selectAll of panel.querySelectorAll("input[data-select-all]")) {
      if (selectAll.dataset.waifuBound) continue;
      selectAll.dataset.waifuBound = "1";
      selectAll.addEventListener("change", () => {
        const kind = selectAll.dataset.selectAll;
        if (!kind || !this._selection[kind]) return;
        const targetChecked = Boolean(selectAll.checked);
        const visibleBoxes = [
          ...this.element.querySelectorAll(`input[data-select-row="${CSS.escape(kind)}"]`)
        ].filter((el) => !el.closest("tr")?.hidden);

        for (const box of visibleBoxes) {
          box.checked = targetChecked;
          const id = box.dataset.selectId;
          if (!id) continue;
          if (targetChecked) this._selection[kind].add(id);
          else this._selection[kind].delete(id);
        }
        this._lastCheckedIndex[kind] = null;
        this.#syncSelectionUi(kind);
      });
    }

    for (const sel of panel.querySelectorAll("select[data-uuid-select]")) {
      if (sel.dataset.waifuBound) continue;
      sel.dataset.waifuBound = "1";
      sel.addEventListener("change", () => {
        if (this._selection.uuids.size > 0) this.#syncSelectionUi("uuids");
      });
    }
  }

  #getAllReportScenes() {
    if (!this._report?.scenes) return [];
    return [...(this._report.scenes.items ?? []), ...(this._report.scenes.ignoredItems ?? [])];
  }

  #getAllReportUuids() {
    if (!this._report?.uuids) return [];
    return [...(this._report.uuids.items ?? []), ...(this._report.uuids.ignoredItems ?? [])];
  }

  #getAllReportSettings() {
    if (!this._report?.settings) return [];
    return [...(this._report.settings.items ?? []), ...(this._report.settings.ignoredItems ?? [])];
  }

  #getAllReportFlagGroups() {
    if (!this._report?.flags) return [];
    return [...(this._report.flags.groups ?? []), ...(this._report.flags.ignoredGroups ?? [])];
  }

  #pruneSelection() {
    const sceneIds = new Set(this.#getAllReportScenes().map((s) => s.id));
    const uuidIds = new Set(this.#getAllReportUuids().map((u) => u.id));
    const settingKeys = new Set(this.#getAllReportSettings().map((s) => s.key));
    const flagIds = new Set(this.#getAllReportFlagGroups().map((g) => g.id));

    for (const id of [...this._selection.scenes]) if (!sceneIds.has(id)) this._selection.scenes.delete(id);
    for (const id of [...this._selection.uuids]) if (!uuidIds.has(id)) this._selection.uuids.delete(id);
    for (const id of [...this._selection.settings]) if (!settingKeys.has(id)) this._selection.settings.delete(id);
    for (const id of [...this._selection.flags]) if (!flagIds.has(id)) this._selection.flags.delete(id);
  }

  #clearAllSelections() {
    this._selection.scenes.clear();
    this._selection.uuids.clear();
    this._selection.settings.clear();
    this._selection.flags.clear();
    this._lastCheckedIndex = {};
  }

  #uuidChoices() {
    const choices = new Map();
    for (const select of this.element?.querySelectorAll?.("select[data-uuid-select]") ?? []) {
      choices.set(select.dataset.uuidSelect, select.value);
    }
    return choices;
  }

  #getCatalog() {
    this._catalogCache ??= buildCandidateCatalog();
    return this._catalogCache;
  }

  #syncSelectionUi(targetKind = null) {
    if (!this.element) return;
    const kinds = targetKind ? [targetKind] : ["settings", "flags", "uuids", "scenes"];

    for (const kind of kinds) {
      const selectedSet = this._selection[kind];
      if (!selectedSet) continue;

      const allBoxes = [
        ...this.element.querySelectorAll(`input[data-select-row="${CSS.escape(kind)}"]`)
      ];
      const visibleBoxes = [];
      for (const box of allBoxes) {
        const row = box.closest("tr");
        const id = box.dataset.selectId;
        const isSelected = Boolean(id && selectedSet.has(id));
        if (box.checked !== isSelected) box.checked = isSelected;
        row?.classList.toggle("is-selected", isSelected);
        if (row && !row.hidden) visibleBoxes.push(box);
      }

      const selectAllEl = this.element.querySelector(
        `input[data-select-all="${CSS.escape(kind)}"]`
      );
      const checkedVisible = visibleBoxes.filter((b) => b.checked).length;
      if (selectAllEl) {
        selectAllEl.disabled = visibleBoxes.length === 0;
        selectAllEl.checked = visibleBoxes.length > 0 && checkedVisible === visibleBoxes.length;
        selectAllEl.indeterminate = checkedVisible > 0 && checkedVisible < visibleBoxes.length;
      }

      const bar = this.element.querySelector(`[data-selection-bar="${CSS.escape(kind)}"]`);
      if (!bar) continue;
      const count = selectedSet.size;
      bar.hidden = count === 0;

      const countBadge = bar.querySelector(`[data-selection-count="${CSS.escape(kind)}"]`);
      if (countBadge) {
        countBadge.textContent = this._selectionLabel(count, checkedVisible);
      }

      const setBtn = (btnKey, labelText, btnCount, forceDisable = false) => {
        const btn = bar.querySelector(`[data-sel-btn="${CSS.escape(btnKey)}"]`);
        if (!btn) return;
        const labelSpan = btn.querySelector("[data-sel-label]");
        if (labelSpan) labelSpan.textContent = `${labelText} (${btnCount})`;
        btn.disabled = Boolean(this._busy || forceDisable || btnCount === 0);
      };

      if (!count) continue;
      if (kind === "settings" || kind === "flags") {
        setBtn("delete", this._t("WAIFU.Selection.DeleteSelected"), count);
        setBtn("ignore", this._t("WAIFU.Selection.IgnoreSelected"), count);
      } else if (kind === "uuids") {
        const choices = this.#uuidChoices();
        const selected = this.#getAllReportUuids().filter((u) => selectedSet.has(u.id));
        const replaceableCount = selected.filter(
          (u) => canReplace(u) && (choices.get(u.id) || u.bestCandidate?.uuid)
        ).length;
        setBtn("replace", this._t("WAIFU.Selection.ReplaceSelected"), replaceableCount);
        setBtn("unlink", this._t("WAIFU.Selection.UnlinkSelected"), selected.filter(canUnlink).length);
        setBtn("ignore", this._t("WAIFU.Selection.IgnoreSelected"), count);
      } else if (kind === "scenes") {
        const selectedScenes = this.#getAllReportScenes().filter((s) => selectedSet.has(s.id));
        const assetsCount = selectedScenes.reduce(
          (sum, sc) => sum + (sc.assets ?? []).filter((a) => a.canAutoConvert).length,
          0
        );
        const wallsCount = selectedScenes.reduce((sum, sc) => sum + (sc.redundantWallIds?.length ?? 0), 0);
        const nearWallsCount = selectedScenes.reduce((sum, sc) => sum + (sc.nearDuplicateWallIds?.length ?? 0), 0);
        const tokensCount = selectedScenes.reduce((sum, sc) => sum + (sc.orphanedTokenIds?.length ?? 0), 0);
        const lightsCount = selectedScenes.reduce((sum, sc) => sum + (sc.animatedLightIds?.length ?? 0), 0);
        setBtn("webp", this._t("WAIFU.Selection.WebpSelected"), assetsCount);
        setBtn("walls", this._t("WAIFU.Selection.DedupeWallsSelected"), wallsCount);
        setBtn("near-walls", this._t("WAIFU.Selection.NearWallsSelected"), nearWallsCount);
        setBtn("tokens", this._t("WAIFU.Selection.OrphanTokensSelected"), tokensCount);
        setBtn("lights", this._t("WAIFU.Selection.StopLightAnimsSelected"), lightsCount);
        setBtn("ignore", this._t("WAIFU.Selection.IgnoreSelected"), count);
      }
    }
  }

  async #commitLocalMutation() {
    this.#pruneSelection();
    this._lastCheckedIndex = {};
    this.#invalidateReportPreviewCache();
    if (this.element) this.element.dataset.busy = "true";
    try {
      if (this._report) {
        await saveLastAuditReport(this._report);
      }
      if (this.rendered) {
        await this.render({ parts: ["masthead", "main"] });
      }
    } finally {
      if (this.element && !this._busy) delete this.element.dataset.busy;
    }
  }

  #commitFn = () => this.#commitLocalMutation();

  #restoreScrollState() {
    if (!this.element || !this._scrollState) return;
    for (const panel of this.element.querySelectorAll("[data-panel]")) {
      if (panel.hidden) continue;
      const top = this._scrollState[`panel:${panel.dataset.panel}`];
      if (Number.isFinite(top) && top > 0) panel.scrollTop = top;
    }
    for (const wrap of this.element.querySelectorAll(".waifu-table-wrap")) {
      if (wrap.closest("[data-panel]")?.hidden) continue;
      const tbl = wrap.querySelector("table[data-waifu-table]");
      const saved = tbl ? this._scrollState[`table:${tbl.dataset.waifuTable}`] : null;
      if (saved) {
        if (saved.top > 0) wrap.scrollTop = saved.top;
        if (saved.left > 0) wrap.scrollLeft = saved.left;
      }
    }
  }

  #sortTableElement(table, colIndex, direction, type = "string") {
    const tbody = table?.tBodies?.[0];
    const headerRow = table?.tHead?.rows?.[0];
    if (!tbody || !headerRow || !headerRow.cells?.[colIndex]) return;
    for (const header of headerRow.cells) {
      header.removeAttribute("aria-sort");
    }
    headerRow.cells[colIndex].setAttribute("aria-sort", direction);

    const factor = direction === "ascending" ? 1 : -1;
    const rows = [...tbody.rows];
    const readVal = (row) => {
      const cell = row.cells[colIndex];
      return cell?.dataset?.value ?? cell?.textContent?.trim() ?? "";
    };

    const values = new Map(rows.map((row) => [row, readVal(row)]));
    const sorted = rows.toSorted((rowA, rowB) => {
      const valA = values.get(rowA);
      const valB = values.get(rowB);
      if (type === "number") {
        return factor * ((Number(valA) || 0) - (Number(valB) || 0));
      }
      return factor * TEXT_COLLATOR.compare(String(valA), String(valB));
    });

    for (const row of sorted) {
      if (typeof tbody.moveBefore === "function") tbody.moveBefore(row, null);
      else tbody.appendChild(row);
    }
    this._lastCheckedIndex = {};
  }

  #reapplySortState() {
    if (!this.element) return;
    for (const [tableKey, state] of Object.entries(this._sortState ?? {})) {
      if (!state) continue;
      const table = this.element.querySelector(`[data-panel]:not([hidden]) table[data-waifu-table="${CSS.escape(tableKey)}"]`);
      if (table) {
        this.#sortTableElement(table, state.colIndex, state.direction, state.type);
      }
    }
  }

  #reconcileIgnoreChange(category, ids, added) {
    if (!this._report) return;
    if (category === "scenes") reconcileSceneIgnore(this._report, ids, added);
    else if (category === "settings") reconcileSettingIgnore(this._report, ids, added);
    else if (category === "flags") reconcileFlagIgnore(this._report, ids, added);
    else if (category === "uuids") reconcileUuidIgnore(this._report, ids, added);
  }

  async executeAudit({ silent = false } = {}) {
    if (this._busy) return this._report;

    const result = await this._runBusyTask(
      {
        label: this._t("WAIFU.Progress.Scanning"),
        detail: this._t("WAIFU.Progress.PreparingQueue"),
        initialPercent: 5,
        cancellable: true
      },
      async ({ signal, update }) => {
        try {
          this._report = await runWorldAudit({}, {
            signal,
            onProgress: (info) => {
              if (info.phase === "media" && info.total > 0) {
                const pct = 10 + Math.round((info.completed / info.total) * 70);
                update(
                  pct,
                  `${this._t("WAIFU.Progress.ProbingMedia")} (${info.completed}/${info.total})`,
                  info.detail || ""
                );
              } else if (info.phase === "uuids") {
                update(85, this._t("WAIFU.Progress.ScanningUuids"), info.detail || "");
              } else if (info.phase === "storage") {
                update(95, this._t("WAIFU.Progress.ScanningStorage"), info.detail || "");
              }
            }
          });
          const msg = this._t("WAIFU.Notifications.AuditComplete", {
            duration: this._report.meta.durationMs,
            issues: this._report.summary.totalIssues
          });
          this._customComparison = null;
          this._drawerSceneId = null;
          this.#clearAllSelections();
          this.#invalidateReportPreviewCache();
          this._statusMessage = msg;
          if (!silent) ui.notifications.info(msg);
        } catch (error) {
          if (error?.name === "AbortError") {
            ui.notifications.info(this._t("WAIFU.Notifications.Cancelled"));
          } else {
            console.error("WAIFU | Audit failed", error);
            ui.notifications.error(error?.message || "WAIFU audit failed");
          }
        }
        return this._report;
      }
    );
    if (this.rendered) {
      await this.render({ parts: ["masthead", "main"] });
    }
    return result;
  }

  // ── Action Handlers ──────────────────────────────────────────────────

  static async #onRunAudit() {
    await this.executeAudit();
  }

  static #onSelectTab(_event, target) {
    return this.#switchTab(target.dataset.tab);
  }

  static #onDrillDown(event, target) {
    if (event.target.closest("button, a, input, select, summary, label")) return;
    return this.#switchTab(target.dataset.tab);
  }

  #focusDrawer() {
    const close = this.element.querySelector('[data-action="closeSceneDrawer"]');
    if (!close) {
      this._drawerSceneId = null;
      return;
    }
    for (const section of this.element.querySelectorAll(".waifu-panels, .waifu-pill-nav")) section.inert = true;
    close.focus();
  }

  static async #onOpenSceneDrawer(_event, target) {
    const sceneId = target.dataset.sceneId;
    if (!sceneId || this._busy || this._drawerSceneId) return;
    this._drawerSceneId = sceneId;
    const main = this.element.querySelector(".waifu-main");
    try {
      const context = await this._prepareContext({ parts: ["drawer"] });
      const html = await foundry.applications.handlebars.renderTemplate(
        `modules/${MODULE_ID}/templates/partials/scene-drawer.hbs`,
        context
      );
      if (!main.isConnected || this._drawerSceneId !== sceneId) return;
      main.insertAdjacentHTML("beforeend", html);
      this.#focusDrawer();
    } catch (error) {
      this._drawerSceneId = null;
      throw error;
    }
  }

  static #onCloseSceneDrawer() {
    if (!this._drawerSceneId) return;
    const id = this._drawerSceneId;
    this._drawerSceneId = null;
    this.element.querySelector(".waifu-drawer-backdrop")?.remove();
    for (const section of this.element.querySelectorAll(".waifu-panels, .waifu-pill-nav")) section.inert = false;
    this.element.querySelector(`[data-panel]:not([hidden]) [data-action="openSceneDrawer"][data-scene-id="${CSS.escape(id)}"]`)?.focus();
  }

  static #onCloseDrawerBackdrop(event, target) {
    if (event.target === target) WaifuAuditApp.#onCloseSceneDrawer.call(this);
  }

  static #onToggleAutofixItem(_event, target) {
    const id = target.dataset.autofixId;
    if (!id || this._busy) return;
    if (target.checked) this._autofixChecked.add(id);
    else this._autofixChecked.delete(id);

    const queue = target.closest(".waifu-card");
    const selected = this._autofixChecked.size;
    const total = queue.querySelectorAll("[data-autofix-id]").length;
    queue.querySelector("[data-autofix-count]").textContent =
      this._t("WAIFU.Autofix.SelectedCount", { selected, total });
    queue.querySelector("[data-autofix-number]").textContent = String(selected);
    queue.querySelector('[data-action="executeSelectedAutofixes"]').disabled = !selected;
  }

  static #onToggleAutofixBackupFirst(_event, target) {
    this._autofixBackupFirst = Boolean(target.checked);
  }

  static async #onExecuteSelectedAutofixes() {
    if (!this._report || this._busy) return;
    const selected = new Set(this._autofixChecked);
    if (!selected.size) {
      ui.notifications.info(this._t("WAIFU.Notifications.NothingToFix"));
      return;
    }
    await runAutofixQueue(this, selected, {
      title: `${this._t("WAIFU.Autofix.ApplySelected")} (${selected.size})`,
      withBackupOption: false,
      backupFirst: this._autofixBackupFirst,
      onCommit: this.#commitFn
    });
  }

  static async #onFixAllRecommended() {
    if (!this._report || this._busy) return;
    if (!this._report.summary.totalFixable) {
      ui.notifications.info(this._t("WAIFU.Notifications.NothingToFix"));
      return;
    }
    const safeIds = new Set([
      "convert-scene-webp",
      "dedupe-walls",
      "apply-exact-uuids",
      "cleanup-orphaned-storage"
    ]);
    await runAutofixQueue(this, safeIds, {
      title: `${this._t("WAIFU.Rail.ActionFixAllSafeSub")} (${this._report.summary.totalFixable})`,
      withBackupOption: true,
      backupFirst: true,
      onCommit: this.#commitFn
    });
  }

  static #onOpenFoundrySettings() {
    game.settings.sheet.render(true);
  }

  static async #onSaveInlineThresholds() {
    if (this._busy) return;
    const container = this.element?.querySelector("[data-thresholds-studio]");
    if (!container) return;
    const values = readThresholdEdits((name) =>
      container.querySelector(`[data-threshold-field="${name}"]`)
    );
    if (!values) return;
    for (const [k, v] of Object.entries(values)) {
      await game.settings.set(MODULE_ID, k, v);
    }
    await this.executeAudit();
  }

  static #onSetReportMode(_event, target) {
    const mode = target.dataset.mode;
    if (!["visual", "markdown", "journal"].includes(mode) || this._reportMode === mode) return;
    this._reportMode = mode;
    if (this.element?.querySelector("[data-report-preview-body]")) {
      void this.#scheduleDeferredReportPreview();
    } else {
      this.render({ parts: ["main"] });
    }
  }

  static #onToggleAppearanceMenu() {
    this._appearanceOpen = !this._appearanceOpen;
    this.render({ parts: ["masthead"] });
  }

  static async #onSetTheme(_event, target) {
    const theme = target.dataset.themeVal;
    if (!THEME_OPTIONS.includes(theme)) return;
    await game.settings.set(MODULE_ID, "theme", theme);
    this.element.dataset.theme = theme;
    this.render({ parts: ["masthead"] });
  }

  static async #onSetAccent(_event, target) {
    const accent = target.dataset.accentVal;
    if (!ACCENT_OPTIONS.includes(accent)) return;
    await game.settings.set(MODULE_ID, "accent", accent);
    this.element.dataset.accent = accent;
    this.render({ parts: ["masthead"] });
  }

  static async #onOpenModuleSettings() {
    await openModuleSettingsDialog(this);
  }

  static #onResetFilters() {
    const input = this.element.querySelector("[data-panel]:not([hidden]) [data-filter-input]");
    if (!input) return;
    input.value = "";
    this._filters[`${this._activeTab}Query`] = "";
    this._filters[`${this._activeTab}Tag`] = "all";
    this.#applyDomFilters();
    input.focus();
  }

  static #onSetFilter(_event, target) {
    this._filters[`${this._activeTab}Tag`] = target.dataset.filter || "all";
    this.#applyDomFilters();
  }

  static #onSortTable(_event, target) {
    const th = target.closest("th");
    const table = target.closest("table");
    if (!th || !table) return;

    const direction = th.getAttribute("aria-sort") === "ascending" ? "descending" : "ascending";
    const colIndex = th.cellIndex;
    const type = th.dataset.type || "string";
    const tableKey = table.dataset.waifuTable;
    if (tableKey) {
      this._sortState[tableKey] = { colIndex, direction, type };
    }

    this.#sortTableElement(table, colIndex, direction, type);
    this._announceStatus(`${target.textContent.trim()} (${direction})`);
  }

  static async #onConvertSingleAsset(_event, target) {
    if (!this._report || this._busy) return;
    const { sceneId, assetSrc } = target.dataset;
    const matchingAssets = this._report.scenes.convertibleAssets.filter(
      (a) => a.sceneId === sceneId && a.src === assetSrc
    );
    if (!matchingAssets.length) return;
    await runWebpConversion(this, matchingAssets, this.#commitFn);
  }

  static async #onBatchConvertWebp() {
    if (!this._report || this._busy) return;
    const assets = this._report.scenes.convertibleAssets;
    if (!assets.length) {
      ui.notifications.info(this._t("WAIFU.Notifications.NothingToFix"));
      return;
    }
    const previewLines = [...new Set(assets.map((a) => `${a.sceneName}: ${a.src}`))];
    const res = await this._confirmAction(
      this._t("WAIFU.Dialogs.ConfirmWebpBatch", { count: assets.length }),
      { previewLines }
    );
    if (!res?.confirmed) return;
    await runWebpConversion(this, assets, this.#commitFn);
  }

  static async #onDedupeSceneWalls(_event, target) {
    if (!this._report || this._busy) return;
    const scene = this.#getAllReportScenes().find((s) => s.id === target.dataset.sceneId);
    if (!scene?.redundantWallIds?.length) return;
    await runScenesWallCleanup(this, [scene], "redundant", this.#commitFn);
  }

  static async #onBatchDedupeWalls() {
    if (!this._report || this._busy) return;
    await runScenesWallCleanup(this, this._report.scenes.items, "redundant", this.#commitFn);
  }

  static async #onDedupeNearWalls(_event, target) {
    if (!this._report || this._busy) return;
    const scene = this.#getAllReportScenes().find((s) => s.id === target.dataset.sceneId);
    if (!scene?.nearDuplicateWallIds?.length) return;
    await runScenesWallCleanup(this, [scene], "near", this.#commitFn);
  }

  static async #onBatchDedupeNearWalls() {
    if (!this._report || this._busy) return;
    await runScenesWallCleanup(this, this._report.scenes.items, "near", this.#commitFn);
  }

  static async #onCleanOrphanTokens(_event, target) {
    if (!this._report || this._busy) return;
    const scene = this.#getAllReportScenes().find((s) => s.id === target.dataset.sceneId);
    if (!scene?.orphanedTokenIds?.length) return;
    await runScenesOrphanTokenCleanup(this, [scene], this.#commitFn);
  }

  static async #onBatchCleanOrphanTokens() {
    if (!this._report || this._busy) return;
    await runScenesOrphanTokenCleanup(this, this._report.scenes.items, this.#commitFn);
  }

  static async #onFocusSceneCanvas(_event, target) {
    const sceneId = target.dataset.sceneId;
    if (!sceneId) return;
    const scene = this.#getAllReportScenes().find((s) => s.id === sceneId);
    const firstWallId = scene?.redundantWallIds?.[0] ?? scene?.nearDuplicateWallIds?.[0];
    await focusSceneOnCanvas(sceneId, { wallId: firstWallId });
  }

  static #onToggleUpdateUuidLabel(_event, target) {
    this._updateUuidLabel = Boolean(target.checked);
  }

  static async #onDisableSceneLightAnims(_event, target) {
    if (!this._report || this._busy) return;
    const scene = this.#getAllReportScenes().find((s) => s.id === target.dataset.sceneId);
    if (!scene?.animatedLightIds?.length) return;
    await runScenesDisableLightAnims(this, [scene], this.#commitFn);
  }

  static async #onApplySingleUuid(_event, target) {
    if (!this._report || this._busy) return;
    const occId = target.dataset.occId;
    const occurrence = this.#getAllReportUuids().find((item) => item.id === occId);
    if (!occurrence || !canReplace(occurrence)) return;

    const selectEl = this.element?.querySelector(`select[data-uuid-select="${CSS.escape(occId)}"]`);
    const chosenUuid = selectEl?.value || occurrence.bestCandidate?.uuid;
    if (!chosenUuid) return;

    const matchedCandidate = occurrence.candidates?.find((c) => c.uuid === chosenUuid);
    const newLabel =
      this._updateUuidLabel && occurrence.reason !== "missing-anchor"
        ? matchedCandidate?.name
        : undefined;
    await runUuidBatchPatch(
      this,
      [{ occurrence, action: { mode: "replace", newUuid: chosenUuid, newLabel } }],
      { singleMessageKey: "WAIFU.Notifications.UuidReplaced", onCommit: this.#commitFn }
    );
  }

  static async #onPickUuidManual(_event, target) {
    if (!this._report || this._busy) return;
    const occId = target.dataset.occId;
    const occurrence = this.#getAllReportUuids().find((item) => item.id === occId);
    if (!occurrence || !canReplace(occurrence)) return;

    const chosen = await openManualUuidPickerDialog(this, occurrence, this.#getCatalog());
    if (!chosen?.uuid) return;
    await runUuidBatchPatch(
      this,
      [
        {
          occurrence,
          action: {
            mode: "replace",
            newUuid: chosen.uuid,
            newLabel:
              this._updateUuidLabel && occurrence.reason !== "missing-anchor"
                ? chosen.name
                : undefined
          }
        }
      ],
      { singleMessageKey: "WAIFU.Notifications.UuidReplaced", onCommit: this.#commitFn }
    );
  }

  static async #onUnlinkSingleUuid(_event, target) {
    if (!this._report || this._busy) return;
    const occId = target.dataset.occId;
    const occurrence = this.#getAllReportUuids().find((item) => item.id === occId);
    if (!occurrence || !canUnlink(occurrence)) return;

    await runUuidBatchPatch(
      this,
      [{ occurrence, action: { mode: "unlink" } }],
      { singleMessageKey: "WAIFU.Notifications.UuidUnlinked", onCommit: this.#commitFn }
    );
  }

  static async #onBatchApplyExactUuids() {
    if (!this._report || this._busy) return;
    const minConfidence = Number(this._report.thresholds?.uuidMinAutoConfidence) || 1.0;
    const autoItems = this._report.uuids.items.filter(
      (item) =>
        canReplace(item) &&
        item.bestCandidate &&
        (item.bestCandidate.confidence === "exact" ||
          (Number(item.bestCandidate.score) || 0) >= minConfidence)
    );
    if (!autoItems.length) {
      ui.notifications.info(this._t("WAIFU.Notifications.NothingToFix"));
      return;
    }

    const res = await this._confirmAction(
      this._t("WAIFU.Dialogs.ConfirmUuidBatch", { count: autoItems.length }),
      {
        previewLines: autoItems.map(
          (i) => `${i.rootDocName}: ${i.rawUuid} -> ${i.bestCandidate.name} (${Math.round(i.bestCandidate.score * 100)}%)`
        )
      }
    );
    if (!res?.confirmed) return;

    const operations = autoItems.map((occurrence) => ({
      occurrence,
      action: {
        mode: "replace",
        newUuid: occurrence.bestCandidate.uuid,
        newLabel:
          this._updateUuidLabel && occurrence.reason !== "missing-anchor"
            ? occurrence.bestCandidate.name
            : undefined
      }
    }));
    await runUuidBatchPatch(this, operations, { onCommit: this.#commitFn });
  }

  static async #onBatchUnlinkNoMatch() {
    if (!this._report || this._busy) return;
    const targets = this._report.uuids.items.filter(isUnmatchedLink);
    if (!targets.length) {
      ui.notifications.info(this._t("WAIFU.Notifications.NothingToFix"));
      return;
    }

    const res = await this._confirmAction(
      this._t("WAIFU.Dialogs.ConfirmUnlinkBatch", { count: targets.length }),
      { previewLines: targets.map((t) => `${t.rootDocName}: ${t.rawUuid}`) }
    );
    if (!res?.confirmed) return;

    await runUuidBatchPatch(
      this,
      targets.map((occurrence) => ({ occurrence, action: { mode: "unlink" } })),
      { onCommit: this.#commitFn }
    );
  }

  static async #onInspectSetting(_event, target) {
    await inspectSettingDialog(this, target.dataset.settingKey);
  }

  static async #onDeleteSingleSetting(_event, target) {
    if (!this._report || this._busy) return;
    const key = target.dataset.settingKey;
    const item = this.#getAllReportSettings().find((s) => s.key === key);
    if (!item) return;
    await runSettingsDeletion(
      this,
      [item],
      this._t("WAIFU.Dialogs.ConfirmDeleteSetting", { key, size: item.formattedSize }),
      this.#commitFn
    );
  }

  static async #onDeleteAllOrphanSettings() {
    if (!this._report || this._busy) return;
    const orphaned = this._report.settings.items.filter((s) => s.isOrphaned);
    if (!orphaned.length) return;
    await runSettingsDeletion(
      this,
      orphaned,
      this._t("WAIFU.Dialogs.ConfirmDeleteOrphanSettings", { count: orphaned.length }),
      this.#commitFn
    );
  }

  static async #onInspectFlagGroup(_event, target) {
    const groupId = target.dataset.groupId;
    const group = this.#getAllReportFlagGroups().find((g) => g.id === groupId);
    if (!group) return;
    await inspectFlagGroupDialog(this, group, this.#commitFn);
  }

  static async #onDeleteFlagGroup(_event, target) {
    if (!this._report || this._busy) return;
    const group = this.#getAllReportFlagGroups().find((g) => g.id === target.dataset.groupId);
    if (!group) return;
    await runFlagGroupsDeletion(
      this,
      [group],
      this._t("WAIFU.Dialogs.ConfirmDeleteOrphanFlags", {
        namespace: group.namespace,
        count: group.docCount,
        size: group.formattedSize
      }),
      this.#commitFn
    );
  }

  static async #onDeleteAllOrphanFlags() {
    if (!this._report || this._busy) return;
    const orphanGroups = this._report.flags.groups.filter((g) => g.isOrphaned);
    if (!orphanGroups.length) return;
    await runFlagGroupsDeletion(
      this,
      orphanGroups,
      this._t("WAIFU.Dialogs.ConfirmDeleteAllOrphanFlags", {
        count: this._report.flags.orphanedEntriesCount
      }),
      this.#commitFn
    );
  }

  static async #onCleanupAllOrphans() {
    if (!this._report || this._busy) return;
    await runCleanupAllOrphans(this, this.#commitFn);
  }

  static #onBackupStorage() {
    if (!this._report) return;
    const filename = downloadStorageBackup(this._report);
    ui.notifications.info(this._t("WAIFU.Notifications.BackupDownloaded", { filename }));
  }

  static async #onRestoreBackup() {
    if (this._busy) return;
    await runRestoreBackup(this);
  }

  static async #onCompareReportFile() {
    if (!this._report) return;
    const picked = await this._pickJsonFile();
    if (!picked?.text) return;
    try {
      const prev = JSON.parse(picked.text);
      if (!prev?.summary || !prev?.scenes) {
        throw new Error("Invalid WAIFU JSON report");
      }
      this._customComparison = compareAuditReports(this._report, prev);
      this.render({ parts: ["main"] });
    } catch (error) {
      ui.notifications.error(error?.message || "Invalid report JSON");
    }
  }

  static #onClearComparison() {
    this._customComparison = null;
    this.render({ parts: ["main"] });
  }

  static async #onToggleIgnoreItem(_event, target) {
    if (this._busy) return;
    const { ignoreCategory, ignoreId } = target.dataset;
    if (!ignoreCategory || !ignoreId) return;
    const added = await toggleIgnoreRule(ignoreCategory, ignoreId);
    this.#reconcileIgnoreChange(ignoreCategory, ignoreId, added);
    ui.notifications.info(
      this._t(added ? "WAIFU.Notifications.IgnoreAdded" : "WAIFU.Notifications.IgnoreRemoved", {
        id: ignoreId
      })
    );
    await this.#commitLocalMutation();
  }

  static async #onManageIgnoreRules() {
    await manageIgnoreRulesDialog(
      this,
      (cat, id, added) => this.#reconcileIgnoreChange(cat, id, added),
      this.#commitFn
    );
  }

  static async #onArchiveChatMessages() {
    if (!this._report?.extras?.chatMessagesCount || this._busy) return;
    const total = this._report.extras.chatMessagesCount;
    const res = await archiveChatDialog(this, total);
    if (!res?.confirmed) return;

    const out = await this._runBusyTask(
      {
        label: this._t("WAIFU.Progress.PruningChat"),
        detail: `${total} → ${res.keepLast}`,
        initialPercent: 25,
        cancellable: false
      },
      async ({ update }) => {
        const pruned = await archiveAndPruneChatMessages({
          keepLast: res.keepLast,
          exportFirst: res.exportFirst
        });
        update(100, this._t("WAIFU.Progress.PruningChat"), `${pruned.deletedCount}`);
        return pruned;
      }
    );
    if (out.deletedCount > 0) {
      reconcileChatPruned(this._report, { deletedCount: out.deletedCount });
    }
    ui.notifications.info(
      this._t("WAIFU.Notifications.ChatPruned", { count: out.deletedCount })
    );
    await this.#commitLocalMutation();
  }

  static async #onCleanStaleCombats() {
    const stale = this._report?.extras?.staleCombats ?? [];
    if (!stale.length || this._busy) return;
    const res = await this._confirmAction(
      this._t("WAIFU.Dialogs.ConfirmCleanCombats", { count: stale.length })
    );
    if (!res?.confirmed) return;

    const ids = stale.map((c) => c.id);
    const deleted = await this._runBusyTask(
      {
        label: this._t("WAIFU.Progress.CleaningCombats"),
        detail: `${ids.length}`,
        initialPercent: 30,
        cancellable: false
      },
      async ({ update }) => {
        const count = await cleanupStaleCombats(ids);
        update(100, this._t("WAIFU.Progress.CleaningCombats"), `${count}/${ids.length}`);
        return count;
      }
    );
    if (deleted > 0) {
      reconcileCombatsCleaned(this._report, ids);
    }
    ui.notifications.info(this._t("WAIFU.Notifications.CombatsCleaned", { count: deleted }));
    await this.#commitLocalMutation();
  }

  static #onExportHtml() {
    if (!this._report) return;
    const { theme, accent } = this._getAppearance();
    const html = formatReportHtml(this._report, { lang: this._getLang(), theme, accent });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const filename = `waifu-audit-${this._report.meta.worldId}-${stamp}.html`;
    foundry.utils.saveDataToFile(html, "text/html", filename);
    ui.notifications.info(this._t("WAIFU.Notifications.Exported", { filename }));
  }

  static #onExportMarkdown() {
    if (!this._report) return;
    const md = formatReportMarkdown(this._report, this._getLang());
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const filename = `waifu-audit-${this._report.meta.worldId}-${stamp}.md`;
    foundry.utils.saveDataToFile(md, "text/markdown", filename);
    ui.notifications.info(this._t("WAIFU.Notifications.Exported", { filename }));
  }

  static #onExportJson() {
    if (!this._report) return;
    const json = formatReportJson(this._report);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const filename = `waifu-audit-${this._report.meta.worldId}-${stamp}.json`;
    foundry.utils.saveDataToFile(json, "application/json", filename);
    ui.notifications.info(this._t("WAIFU.Notifications.Exported", { filename }));
  }

  static async #onCopyMarkdown() {
    if (!this._report) return;
    const md = formatReportMarkdown(this._report, this._getLang());
    await navigator.clipboard.writeText(md);
    ui.notifications.info(this._t("WAIFU.Notifications.Copied"));
  }

  static async #onSaveJournalReport() {
    if (!this._report) return;
    const lang = this._getLang();
    const title = `WAIFU Audit — ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
    const html = formatReportJournalHtml(this._report, lang);
    const entry = await JournalEntry.create({
      name: title,
      pages: [{ name: "Audit Report", type: "text", text: { content: html, format: 1 } }]
    });
    ui.notifications.info(this._t("WAIFU.Notifications.JournalCreated", { name: title }));
    entry?.sheet?.render(true);
  }

  static async #onOpenDocumentSheet(_event, target) {
    const uuid = target.dataset.uuid;
    if (!uuid) return;
    const doc = await fromUuid(uuid);
    doc?.sheet?.render(true);
  }

  // ── Multi-Select Bulk Action Handlers ────────────────────────────────

  static #onClearSelection(_event, target) {
    const kind = target.dataset.selectKind;
    if (!kind || !this._selection[kind]) return;
    this._selection[kind].clear();
    this._lastCheckedIndex[kind] = null;
    this.#syncSelectionUi(kind);
  }

  static async #onIgnoreSelectedItems(_event, target) {
    if (!this._report || this._busy) return;
    const kind = target.dataset.selectKind;
    if (!kind || !this._selection[kind]?.size) return;

    let ids = [];
    let previewLines = [];
    if (kind === "settings") {
      const selected = this.#getAllReportSettings().filter((s) => this._selection.settings.has(s.key) && !s.isIgnored);
      ids = selected.map((s) => s.key);
      previewLines = selected.map((s) => `${s.key} (${s.formattedSize})`);
    } else if (kind === "flags") {
      const selected = this.#getAllReportFlagGroups().filter((g) => this._selection.flags.has(g.id) && !g.isIgnored);
      ids = [...new Set(selected.map((g) => g.namespace))];
      previewLines = selected.map((g) => `${g.namespace} (${g.docCount} docs)`);
    } else if (kind === "uuids") {
      const selected = this.#getAllReportUuids().filter((u) => this._selection.uuids.has(u.id) && !u.isIgnored);
      ids = selected.map((u) => u.id);
      previewLines = selected.map((u) => `${u.rootDocName}: ${u.rawUuid}`);
    } else if (kind === "scenes") {
      const selected = this.#getAllReportScenes().filter((s) => this._selection.scenes.has(s.id) && !s.isIgnored);
      ids = selected.map((s) => s.id);
      previewLines = selected.map((s) => s.name);
    }

    if (!ids.length) {
      ui.notifications.info(this._t("WAIFU.Notifications.NothingToFix"));
      return;
    }

    const res = await this._confirmAction(
      this._t("WAIFU.Dialogs.ConfirmIgnoreSelected", { count: ids.length }),
      { previewLines }
    );
    if (!res?.confirmed) return;

    const changed = await this._runBusyTask(
      {
        label: this._t("WAIFU.Progress.UpdatingIgnoreRules"),
        detail: `${ids.length} (${kind})`,
        initialPercent: 35,
        cancellable: false
      },
      async ({ update }) => {
        const count = await setIgnoreRules(kind, ids, true);
        update(100, this._t("WAIFU.Progress.UpdatingIgnoreRules"), `${count}`);
        return count;
      }
    );
    if (changed > 0) {
      this.#reconcileIgnoreChange(kind, ids, true);
    }
    this._selection[kind].clear();
    ui.notifications.info(this._t("WAIFU.Notifications.IgnoreBatchAdded", { count: changed || ids.length }));
    await this.#commitLocalMutation();
  }

  static async #onDeleteSelectedSettings() {
    if (!this._report || this._busy || !this._selection.settings.size) return;
    const selected = this.#getAllReportSettings().filter((s) => this._selection.settings.has(s.key));
    if (!selected.length) return;
    const totalBytes = selected.reduce((sum, s) => sum + (Number(s.bytes) || 0), 0);
    await runSettingsDeletion(
      this,
      selected,
      this._t("WAIFU.Dialogs.ConfirmDeleteSelectedSettings", {
        count: selected.length,
        size: formatBytes(totalBytes)
      }),
      this.#commitFn
    );
  }

  static async #onDeleteSelectedFlagGroups() {
    if (!this._report || this._busy || !this._selection.flags.size) return;
    const selected = this.#getAllReportFlagGroups().filter((g) => this._selection.flags.has(g.id));
    if (!selected.length) return;
    const totalEntries = selected.reduce((sum, g) => sum + (Number(g.docCount) || 0), 0);
    const totalBytes = selected.reduce((sum, g) => sum + (Number(g.bytes) || 0), 0);
    await runFlagGroupsDeletion(
      this,
      selected,
      this._t("WAIFU.Dialogs.ConfirmDeleteSelectedFlagGroups", {
        count: selected.length,
        entries: totalEntries,
        size: formatBytes(totalBytes)
      }),
      this.#commitFn
    );
  }

  static async #onReplaceSelectedUuids() {
    if (!this._report || this._busy || !this._selection.uuids.size) return;
    const selected = this.#getAllReportUuids().filter((u) => this._selection.uuids.has(u.id) && canReplace(u));
    const choices = this.#uuidChoices();
    const operations = [];
    for (const occurrence of selected) {
      const chosenUuid = choices.get(occurrence.id) || occurrence.bestCandidate?.uuid;
      if (!chosenUuid) continue;
      const matchedCandidate =
        occurrence.candidates?.find((c) => c.uuid === chosenUuid) ?? occurrence.bestCandidate;
      operations.push({
        occurrence,
        matchedName: matchedCandidate?.name ?? chosenUuid,
        action: {
          mode: "replace",
          newUuid: chosenUuid,
          newLabel:
            this._updateUuidLabel && occurrence.reason !== "missing-anchor"
              ? matchedCandidate?.name
              : undefined
        }
      });
    }
    if (!operations.length) {
      ui.notifications.info(this._t("WAIFU.Notifications.NothingToFix"));
      return;
    }

    const res = await this._confirmAction(
      this._t("WAIFU.Dialogs.ConfirmReplaceSelectedUuids", { count: operations.length }),
      {
        previewLines: operations.map(
          (op) => `${op.occurrence.rootDocName}: ${op.occurrence.rawUuid} -> ${op.matchedName}`
        )
      }
    );
    if (!res?.confirmed) return;

    await runUuidBatchPatch(this, operations, { fromSelection: true, onCommit: this.#commitFn });
  }

  static async #onUnlinkSelectedUuids() {
    if (!this._report || this._busy || !this._selection.uuids.size) return;
    const selected = this.#getAllReportUuids().filter((u) => this._selection.uuids.has(u.id) && canUnlink(u));
    if (!selected.length) return;

    const res = await this._confirmAction(
      this._t("WAIFU.Dialogs.ConfirmUnlinkSelectedUuids", { count: selected.length }),
      { previewLines: selected.map((u) => `${u.rootDocName}: ${u.rawUuid}`) }
    );
    if (!res?.confirmed) return;

    await runUuidBatchPatch(
      this,
      selected.map((occurrence) => ({ occurrence, action: { mode: "unlink" } })),
      { fromSelection: true, onCommit: this.#commitFn }
    );
  }

  static async #onConvertSelectedScenesWebp() {
    if (!this._report || this._busy || !this._selection.scenes.size) return;
    const selectedScenes = this.#getAllReportScenes().filter((s) => this._selection.scenes.has(s.id));
    const assets = selectedScenes.flatMap((scene) =>
      (scene.assets ?? [])
        .filter((asset) => asset.canAutoConvert)
        .map((asset) => ({ ...asset, sceneId: scene.id, sceneName: scene.name }))
    );
    if (!assets.length) {
      ui.notifications.info(this._t("WAIFU.Notifications.NothingToFix"));
      return;
    }
    const previewLines = [...new Set(assets.map((a) => `${a.sceneName}: ${a.src}`))];
    const res = await this._confirmAction(
      this._t("WAIFU.Dialogs.ConfirmWebpBatch", { count: assets.length }),
      { previewLines }
    );
    if (!res?.confirmed) return;
    await runWebpConversion(this, assets, this.#commitFn);
  }

  static async #onDedupeSelectedScenesWalls() {
    if (!this._report || this._busy || !this._selection.scenes.size) return;
    const selected = this.#getAllReportScenes().filter((s) => this._selection.scenes.has(s.id));
    await runScenesWallCleanup(this, selected, "redundant", this.#commitFn);
  }

  static async #onDedupeSelectedScenesNearWalls() {
    if (!this._report || this._busy || !this._selection.scenes.size) return;
    const selected = this.#getAllReportScenes().filter((s) => this._selection.scenes.has(s.id));
    await runScenesWallCleanup(this, selected, "near", this.#commitFn);
  }

  static async #onCleanSelectedScenesTokens() {
    if (!this._report || this._busy || !this._selection.scenes.size) return;
    const selected = this.#getAllReportScenes().filter((s) => this._selection.scenes.has(s.id));
    await runScenesOrphanTokenCleanup(this, selected, this.#commitFn);
  }

  static async #onDisableSelectedScenesLightAnims() {
    if (!this._report || this._busy || !this._selection.scenes.size) return;
    const selected = this.#getAllReportScenes().filter((s) => this._selection.scenes.has(s.id));
    await runScenesDisableLightAnims(this, selected, this.#commitFn);
  }
}
