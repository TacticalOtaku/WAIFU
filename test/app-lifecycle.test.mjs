import assert from "node:assert/strict";
import test from "node:test";
import {
  AUDIT_HISTORY_SETTING,
  IGNORE_RULES_SETTING,
  LAST_AUDIT_REPORT_SETTING,
  MODULE_ID
} from "../scripts/constants.mjs";

function installAppTestGlobals() {
  const settingsData = new Map([
    [`${MODULE_ID}.maxWalls`, 300],
    [`${MODULE_ID}.maxLights`, 40],
    [`${MODULE_ID}.maxAnimations`, 15],
    [`${MODULE_ID}.nearDuplicateWallTolerance`, 2],
    [`${MODULE_ID}.theme`, "night"],
    [`${MODULE_ID}.accent`, "brass"],
    [`${MODULE_ID}.${IGNORE_RULES_SETTING}`, { scenes: [], settings: [], flags: [], uuids: [] }],
    [`${MODULE_ID}.${AUDIT_HISTORY_SETTING}`, []],
    [`${MODULE_ID}.${LAST_AUDIT_REPORT_SETTING}`, null]
  ]);

  const worldStorageDocs = [
    { key: "gone.alpha", value: "a".repeat(20_000) },
    { key: "gone.beta", value: "b".repeat(20_000) },
    { key: "active.keep", value: "c".repeat(20_000) }
  ];
  for (const doc of worldStorageDocs) {
    doc.delete = async () => {
      const idx = worldStorageDocs.indexOf(doc);
      if (idx >= 0) worldStorageDocs.splice(idx, 1);
    };
  }

  class MockForcedDeletion {}
  class MockForcedReplacement {
    constructor(value) { this.value = value; }
    static create(value) { return new MockForcedReplacement(value); }
  }
  const applyMockPatch = (target, patch) => {
    for (const [k, v] of Object.entries(patch)) {
      if (k.startsWith("flags.")) {
        const ns = k.slice(6);
        if (v instanceof MockForcedDeletion) delete target.flags[ns];
        else if (v instanceof MockForcedReplacement) target.flags[ns] = v.value;
        else target.flags[ns] = v;
      } else if (k === "flags" && v instanceof MockForcedReplacement) {
        target.flags = v.value;
      } else if (k === "prototypeToken.flags" && v instanceof MockForcedReplacement) {
        target.prototypeToken.flags = v.value;
      } else if (k.startsWith("prototypeToken.flags.")) {
        const ns = k.slice("prototypeToken.flags.".length);
        if (v instanceof MockForcedDeletion) delete target.prototypeToken.flags[ns];
        else if (v instanceof MockForcedReplacement) target.prototypeToken.flags[ns] = v.value;
      } else if (k.startsWith("system.")) {
        const top = k.slice(7);
        target.system[top] = v instanceof MockForcedReplacement ? v.value : v;
      } else if (k === "system") {
        target.system = v instanceof MockForcedReplacement ? v.value : v;
      } else {
        target[k] = v instanceof MockForcedReplacement ? v.value : v;
      }
    }
  };
  const flushAsync = async (ticks = 12) => {
    for (let i = 0; i < ticks; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };

  const actorObj = {
    id: "a1",
    uuid: "Actor.a1",
    name: "Hero",
    img: "",
    prototypeToken: { texture: { src: "" } },
    system: {},
    flags: {
      "old-flag-mod": { junk: "x".repeat(200) },
      "other-flag-mod": { junk: "y".repeat(200) }
    },
    items: [],
    effects: [],
    async update(patch) {
      applyMockPatch(this, patch);
    }
  };
  const pageObj = {
    id: "p1",
    uuid: "JournalEntry.j1.JournalEntryPage.p1",
    name: "Lore",
    text: {
      content: "<p>@UUID[Actor.missingHero]{Hero} and @UUID[Item.missingSword]{Sword}</p>",
      markdown: ""
    },
    system: {},
    flags: {},
    async update(patch) {
      if ("text.content" in patch) this.text.content = patch["text.content"];
    }
  };
  const journalObj = {
    id: "j1",
    uuid: "JournalEntry.j1",
    name: "Journal",
    flags: {},
    pages: [pageObj]
  };
  const byUuid = new Map([
    [actorObj.uuid, actorObj],
    [journalObj.uuid, journalObj],
    [pageObj.uuid, pageObj]
  ]);

  class MockApplicationV2 {
    constructor(options = {}) {
      this.options = options;
      this.rendered = false;
      this.element = null;
    }
    async _prepareContext(options) {
      return { options };
    }
    _onFirstRender() {}
    _onRender() {}
    render() {
      this.rendered = true;
      globalThis.foundry.applications.instances.set(this.constructor.DEFAULT_OPTIONS.id, this);
      this._onFirstRender({}, {});
    }
    async close() {
      this.rendered = false;
      globalThis.foundry.applications.instances.delete(this.constructor.DEFAULT_OPTIONS.id);
    }
  }

  const HandlebarsApplicationMixin = (Base) => class extends Base {};
  const dialogWaitCalls = [];
  const DialogV2 = {
    wait: async (config) => {
      dialogWaitCalls.push(config);
      return { confirmed: true, backupFirst: false };
    }
  };

  const asFoundryCollection = (entries) => {
    const map = new Map(entries);
    map[Symbol.iterator] = () => map.values();
    map.contents = [...map.values()];
    return map;
  };
  const createCollection = (arr) => {
    const col = [...arr];
    col.get = (id) => arr.find((x) => x.id === id) ?? null;
    col.has = (id) => arr.some((x) => x.id === id);
    return col;
  };

  globalThis.foundry = {
    applications: {
      api: { ApplicationV2: MockApplicationV2, DialogV2, HandlebarsApplicationMixin },
      apps: { FilePicker: { implementation: { browse: async () => ({ files: [] }) } } },
      instances: new Map()
    },
    data: {
      operators: {
        ForcedDeletion: MockForcedDeletion,
        ForcedReplacement: MockForcedReplacement
      }
    },
    utils: {
      deepClone: (v) => structuredClone(v),
      saveDataToFile: () => {}
    }
  };
  globalThis.fromUuid = async (u) => byUuid.get(u) ?? null;
  globalThis.fromUuidSync = (u) => byUuid.get(u) ?? null;
  globalThis.ui = {
    notifications: {
      info: () => {},
      warn: () => {},
      error: () => {}
    }
  };
  globalThis.game = {
    version: "14.371",
    world: { id: "lifecycle-world", title: "Lifecycle World" },
    system: { id: "dnd5e", version: "6.1.2" },
    i18n: { lang: "en", localize: (k) => k },
    modules: asFoundryCollection([
      ["waifu", { id: "waifu", active: true }],
      ["active", { id: "active", active: true }]
    ]),
    packs: [],
    scenes: createCollection([]),
    journal: createCollection([journalObj]),
    actors: createCollection([actorObj]),
    items: createCollection([]),
    tables: createCollection([]),
    macros: createCollection([]),
    cards: createCollection([]),
    playlists: createCollection([]),
    folders: createCollection([]),
    users: createCollection([]),
    combats: createCollection([]),
    messages: createCollection([]),
    settings: {
      storage: {
        get: () => ({
          contents: worldStorageDocs,
          values: () => worldStorageDocs.values()
        })
      },
      get: (ns, key) => settingsData.get(`${ns}.${key}`),
      set: async (ns, key, val) => {
        settingsData.set(`${ns}.${key}`, val);
      }
    }
  };

  return { settingsData, worldStorageDocs, actorObj, pageObj, dialogWaitCalls, applyMockPatch, flushAsync };
}

test("WaifuAuditApp auto-audits only on first run, persists across re-login, and skips re-audit on cleanup/multi-select delete", async () => {
  const prevGlobals = {
    game: globalThis.game,
    foundry: globalThis.foundry,
    fromUuid: globalThis.fromUuid,
    fromUuidSync: globalThis.fromUuidSync,
    ui: globalThis.ui
  };

  try {
    const { settingsData, worldStorageDocs, actorObj, pageObj, flushAsync } = installAppTestGlobals();
    const { WaifuAuditApp } = await import("../scripts/app/audit-app.mjs");

    let auditExecutions = 0;
    const origExecuteAudit = WaifuAuditApp.prototype.executeAudit;
    WaifuAuditApp.prototype.executeAudit = async function patchedExecuteAudit(opts) {
      auditExecutions += 1;
      return origExecuteAudit.call(this, opts);
    };

    try {
      // 1. Very first open with no persisted report -> triggers first automatic audit
      const firstApp = WaifuAuditApp.openWindow();
      await flushAsync();
      assert.equal(auditExecutions, 1);
      assert.ok(firstApp._report);
      assert.equal(firstApp._report.settings.flaggedCount, 3);
      assert.equal(firstApp._report.flags.groupsCount, 2);
      assert.equal(firstApp._report.uuids.brokenCount, 2);
      assert.equal(settingsData.get(`${MODULE_ID}.${LAST_AUDIT_REPORT_SETTING}`)?.generatedAt, firstApp._report.generatedAt);

      // 2. Simulate closing window & reloading Foundry ("перезаход") via both openWindow and registerMenu constructor
      await firstApp.close();
      globalThis.foundry.applications.instances.clear();
      const reopenedApp = WaifuAuditApp.openWindow();
      await flushAsync();
      assert.equal(auditExecutions, 1, "Reopening after first audit must NOT auto-run audit");
      assert.equal(reopenedApp._report.generatedAt, firstApp._report.generatedAt);
      assert.equal(reopenedApp._report.settings.flaggedCount, 3);

      const menuOpenedApp = new WaifuAuditApp();
      menuOpenedApp.render({ force: true });
      await flushAsync();
      assert.equal(auditExecutions, 1, "Opening via registerMenu after first audit must NOT auto-run audit");

      // 3. Multi-select delete two world settings without triggering any audit, while streaming progress details
      const progressEvents = [];
      const origUpdateProgressDom = reopenedApp._updateProgressDom.bind(reopenedApp);
      reopenedApp._updateProgressDom = (pct, label, detail = "") => {
        progressEvents.push({ pct, label, detail });
        return origUpdateProgressDom(pct, label, detail);
      };
      reopenedApp._selection.settings.add("gone.alpha");
      reopenedApp._selection.settings.add("gone.beta");
      await WaifuAuditApp.DEFAULT_OPTIONS.actions.deleteSelectedSettings.call(reopenedApp);
      reopenedApp._updateProgressDom = origUpdateProgressDom;

      assert.equal(reopenedApp._busy, false, "Busy overlay must deactivate after completion");
      assert.ok(progressEvents.some((e) => e.detail.includes("gone.alpha")));
      assert.ok(progressEvents.some((e) => e.detail.includes("gone.beta")));
      assert.ok(progressEvents.some((e) => e.pct === 100));

      assert.equal(auditExecutions, 1, "Cleaning/deleting settings must NOT run audit");
      assert.equal(worldStorageDocs.length, 1);
      assert.equal(reopenedApp._report.settings.flaggedCount, 1);
      assert.equal(reopenedApp._report.settings.items[0].key, "active.keep");
      assert.equal(reopenedApp._selection.settings.size, 0);

      // 4. Multi-select delete flag group + multi-select replace & unlink @UUIDs without triggering audit
      reopenedApp._selection.flags.add("old-flag-mod::orphaned");
      await WaifuAuditApp.DEFAULT_OPTIONS.actions.deleteSelectedFlagGroups.call(reopenedApp);
      assert.equal(auditExecutions, 1, "Deleting selected flag groups must NOT run audit");
      assert.equal(actorObj.flags["old-flag-mod"], undefined);
      assert.equal(reopenedApp._report.flags.groupsCount, 1);

      const heroOcc = reopenedApp._report.uuids.items.find((u) => u.label === "Hero");
      const swordOcc = reopenedApp._report.uuids.items.find((u) => u.label === "Sword");
      reopenedApp._selection.uuids.add(heroOcc.id);
      await WaifuAuditApp.DEFAULT_OPTIONS.actions.replaceSelectedUuids.call(reopenedApp);
      assert.equal(auditExecutions, 1, "Replacing selected UUIDs must NOT run audit");
      assert.match(pageObj.text.content, /@UUID\[Actor\.a1\]\{Hero\}/);

      reopenedApp._selection.uuids.add(swordOcc.id);
      await WaifuAuditApp.DEFAULT_OPTIONS.actions.unlinkSelectedUuids.call(reopenedApp);
      assert.equal(auditExecutions, 1, "Unlinking selected UUIDs must NOT run audit");
      assert.equal(reopenedApp._report.uuids.brokenCount, 0);

      // 5. Bulk ignore selected remaining setting without triggering audit
      reopenedApp._selection.settings.add("active.keep");
      await WaifuAuditApp.DEFAULT_OPTIONS.actions.ignoreSelectedItems.call(reopenedApp, null, {
        dataset: { selectKind: "settings" }
      });
      assert.equal(auditExecutions, 1, "Ignoring selected items must NOT run audit");
      assert.equal(reopenedApp._report.settings.flaggedCount, 0);
      assert.equal(reopenedApp._report.settings.ignoredCount, 1);

      // 6. Verify persisted report reflects all local cleanups after another simulated reload
      await reopenedApp.close();
      const afterCleanupReload = WaifuAuditApp.openWindow();
      await flushAsync();
      assert.equal(auditExecutions, 1);
      assert.equal(afterCleanupReload._report.settings.flaggedCount, 0);
      assert.equal(afterCleanupReload._report.settings.ignoredCount, 1);
      assert.equal(afterCleanupReload._report.flags.groupsCount, 1);
      assert.equal(afterCleanupReload._report.uuids.brokenCount, 0);

      // 7. Manual Run Audit triggers executeAudit as expected
      await WaifuAuditApp.DEFAULT_OPTIONS.actions.runAudit.call(afterCleanupReload);
      assert.equal(auditExecutions, 2);
    } finally {
      WaifuAuditApp.prototype.executeAudit = origExecuteAudit;
    }
  } finally {
    globalThis.game = prevGlobals.game;
    globalThis.foundry = prevGlobals.foundry;
    globalThis.fromUuid = prevGlobals.fromUuid;
    globalThis.fromUuidSync = prevGlobals.fromUuidSync;
    globalThis.ui = prevGlobals.ui;
  }
});

test("WaifuEntityAuditApp opens empty by default, scans dropped Folders & Compendiums, and cleans orphans without world audit", async () => {
  const prevGlobals = {
    game: globalThis.game,
    foundry: globalThis.foundry,
    fromUuid: globalThis.fromUuid,
    fromUuidSync: globalThis.fromUuidSync,
    ui: globalThis.ui
  };

  try {
    const { applyMockPatch } = installAppTestGlobals();

    const embeddedItem = {
      id: "ei1",
      uuid: "Actor.drop1.Item.ei1",
      documentName: "Item",
      name: "Old Relic",
      type: "loot",
      img: "icons/svg/item-bag.svg",
      flags: { "disabled-mod": { tag: "keep-inactive" } },
      effects: [],
      async update(patch) {
        applyMockPatch(this, patch);
      }
    };
    const droppedActor = {
      id: "drop1",
      uuid: "Actor.drop1",
      documentName: "Actor",
      name: "Dropped Hero",
      img: "modules/gone-media/hero.png",
      _stats: { compendiumSource: "Compendium.gone-mod.heroes.Actor.h1" },
      flags: { "gone-mod": { legacyBlob: "abc" } },
      prototypeToken: { flags: {} },
      system: { description: { value: "<p>@UUID[Compendium.gone-mod.spells.Item.s1]{Old Spell}</p>" } },
      items: [embeddedItem],
      effects: [],
      async update(patch) {
        applyMockPatch(this, patch);
      }
    };
    const subFolder = { id: "f-sub", documentName: "Folder", type: "Actor", name: "Sub", contents: [droppedActor], children: [] };
    const rootFolder = { id: "f-root", uuid: "Folder.f-root", documentName: "Folder", type: "Actor", name: "Heroes", contents: [], children: [{ folder: subFolder }] };
    const packedItem = {
      id: "pk1",
      uuid: "Compendium.old.locked.Item.pk1",
      pack: "old.locked",
      documentName: "Item",
      name: "Locked Sword",
      type: "weapon",
      img: "icons/svg/sword.svg",
      flags: { "gone-mod": { lockedFlag: 1 } },
      effects: []
    };
    const lockedPack = {
      collection: "old.locked",
      documentName: "Item",
      locked: true,
      metadata: { label: "Locked Pack" },
      getDocuments: async () => [packedItem]
    };

    const origFromUuid = globalThis.fromUuid;
    globalThis.fromUuid = async (uuid) => {
      if (uuid === "Folder.f-root") return rootFolder;
      if (uuid === "Actor.drop1") return droppedActor;
      if (uuid === "Actor.drop1.Item.ei1") return embeddedItem;
      return origFromUuid(uuid);
    };
    globalThis.game.packs = new Map([[lockedPack.collection, lockedPack]]);
    globalThis.game.modules = new Map([
      ["waifu", { id: "waifu", active: true }],
      ["disabled-mod", { id: "disabled-mod", active: false }]
    ]);
    globalThis.game.modules[Symbol.iterator] = () => globalThis.game.modules.values();

    const { WaifuEntityAuditApp } = await import("../scripts/app/entity-audit-app.mjs");
    const { WaifuAuditApp } = await import("../scripts/app/audit-app.mjs");

    let worldAuditCalls = 0;
    const origAudit = WaifuAuditApp.prototype.executeAudit;
    WaifuAuditApp.prototype.executeAudit = async function () {
      worldAuditCalls += 1;
    };

    try {
      const entityApp = WaifuEntityAuditApp.openWindow();
      assert.equal(entityApp._entityAudit.hasTargets, false, "Entity audit window must open empty");
      assert.equal(entityApp._entityAudit.report, null);
      const initialCtx = await entityApp._prepareContext({});
      assert.equal(initialCtx.busy, false);
      assert.equal(initialCtx.entityAudit.hasTargets, false);

      // Drop folder (recursive) and locked compendium
      await entityApp.addDropData({ type: "Folder", uuid: "Folder.f-root" });
      await entityApp.addDropData({ type: "Compendium", collection: "old.locked" });

      assert.equal(worldAuditCalls, 0, "Entity drop must never trigger world audit");
      assert.equal(entityApp._entityAudit.targetsCount ?? entityApp._entityAudit.report.targetsCount, 2);
      assert.ok(entityApp._entityAudit.report.findings.some((f) => f.namespace === "gone-mod" && f.canClean));
      assert.ok(entityApp._entityAudit.report.findings.some((f) => f.namespace === "disabled-mod" && f.isInactive));
      assert.ok(entityApp._entityAudit.report.findings.some((f) => f.rootUuid === packedItem.uuid && !f.canClean));
      assert.ok(!entityApp._entityAudit.report.findings.some((f) => f.fieldPath.includes("_stats")));

      const overlayEvents = [];
      const origUpdate = entityApp._updateProgressDom.bind(entityApp);
      entityApp._updateProgressDom = (pct, label, detail = "") => {
        overlayEvents.push({ pct, label, detail });
        return origUpdate(pct, label, detail);
      };

      await WaifuEntityAuditApp.DEFAULT_OPTIONS.actions.cleanAllOrphanEntityFindings.call(entityApp);
      entityApp._updateProgressDom = origUpdate;

      assert.equal(entityApp._busy, false);
      assert.ok(overlayEvents.length >= 1, "Cleaning entities must drive the busy overlay");
      assert.equal(droppedActor.flags["gone-mod"], undefined);
      assert.equal(droppedActor.img, "");
      assert.equal(droppedActor.system.description.value, "<p>Old Spell</p>");
      assert.equal(droppedActor._stats.compendiumSource, "Compendium.gone-mod.heroes.Actor.h1");
      assert.deepEqual(embeddedItem.flags["disabled-mod"], { tag: "keep-inactive" });
      assert.equal(worldAuditCalls, 0);

      // Inactive + locked finding must remain reported
      assert.equal(entityApp._entityAudit.report.findingsCount, 2);
    } finally {
      WaifuAuditApp.prototype.executeAudit = origAudit;
    }
  } finally {
    globalThis.game = prevGlobals.game;
    globalThis.foundry = prevGlobals.foundry;
    globalThis.fromUuid = prevGlobals.fromUuid;
    globalThis.fromUuidSync = prevGlobals.fromUuidSync;
    globalThis.ui = prevGlobals.ui;
  }
});

test("Consecutive deletions in the same section animate overlay from 0%->100% cleanly without overlapping render races", async () => {
  const prevGlobals = {
    game: globalThis.game,
    foundry: globalThis.foundry,
    fromUuid: globalThis.fromUuid,
    fromUuidSync: globalThis.fromUuidSync,
    ui: globalThis.ui,
    requestAnimationFrame: globalThis.requestAnimationFrame
  };

  try {
    const { worldStorageDocs, flushAsync } = installAppTestGlobals();
    worldStorageDocs.length = 0;
    for (const key of ["gone.one", "gone.two", "gone.three"]) {
      const doc = { key, value: "x".repeat(20_000) };
      doc.delete = async () => {
        await Promise.resolve();
        const idx = worldStorageDocs.indexOf(doc);
        if (idx >= 0) worldStorageDocs.splice(idx, 1);
      };
      worldStorageDocs.push(doc);
    }

    let fakeFrameTime = 0;
    globalThis.requestAnimationFrame = (cb) => {
      queueMicrotask(() => cb((fakeFrameTime += 16)));
      return 1;
    };

    const { WaifuAuditApp } = await import("../scripts/app/audit-app.mjs");
    const app = WaifuAuditApp.openWindow();
    await flushAsync();

    // Attach lightweight live overlay DOM element mock to app.element
    const offsetHistory = [];
    let renderCalls = 0;
    const overlay = { hidden: true };
    const arc = {
      style: {
        _offset: "251.33",
        transition: "",
        get strokeDashoffset() {
          return this._offset;
        },
        set strokeDashoffset(val) {
          this._offset = val;
          offsetHistory.push({ val, hidden: overlay.hidden, transition: this.transition });
        }
      },
      getBoundingClientRect: () => ({ width: 80, height: 80 })
    };
    const pctEl = { textContent: "0%" };
    const labelEl = { textContent: "" };
    const detailEl = { textContent: "", hidden: true };
    const cancelBtn = { hidden: true };

    const selectorMap = new Map([
      ["[data-waifu-progress]", overlay],
      ["[data-waifu-busy-arc]", arc],
      ["[data-waifu-progress-pct]", pctEl],
      ["[data-waifu-progress-label]", labelEl],
      ["[data-waifu-progress-detail]", detailEl],
      ["[data-waifu-cancel-btn]", cancelBtn]
    ]);

    app.element = {
      dataset: {},
      querySelector: (sel) => selectorMap.get(sel) ?? null
    };
    const origRender = app.render.bind(app);
    app.render = async function (...args) {
      renderCalls += 1;
      await Promise.resolve();
      return origRender(...args);
    };

    for (const key of ["gone.one", "gone.two", "gone.three"]) {
      offsetHistory.length = 0;
      const rendersBefore = renderCalls;
      await WaifuAuditApp.DEFAULT_OPTIONS.actions.deleteSingleSetting.call(app, null, {
        dataset: { settingKey: key }
      });

      assert.equal(renderCalls - rendersBefore, 1, "Only one awaited post-commit render per deletion");
      assert.equal(app._busy, false);
      assert.equal(overlay.hidden, true);
      assert.equal(app.element.dataset.busy, undefined);

      // Verify clean SVG dashoffset animation progression during visible phase: 251.33 (0%) -> <251.33 (5%) -> 0.00 (100%)
      const visibleSteps = offsetHistory.filter((e) => !e.hidden);
      assert.ok(visibleSteps.some((e) => e.val === "251.33"), `Must reset ring to 251.33 (0%) for ${key}`);
      assert.ok(visibleSteps.some((e) => e.val === "0.00"), `Must animate ring to 0.00 (100%) for ${key}`);
      assert.equal(pctEl.textContent, "0%");
    }

    assert.equal(app._report.settings.flaggedCount, 0);
  } finally {
    globalThis.game = prevGlobals.game;
    globalThis.foundry = prevGlobals.foundry;
    globalThis.fromUuid = prevGlobals.fromUuid;
    globalThis.fromUuidSync = prevGlobals.fromUuidSync;
    globalThis.ui = prevGlobals.ui;
    globalThis.requestAnimationFrame = prevGlobals.requestAnimationFrame;
  }
});

test("WaifuAuditApp defers heavy report previews until Report tab is active and builds only selected mode", async () => {
  const prevGlobals = {
    game: globalThis.game,
    foundry: globalThis.foundry,
    fromUuid: globalThis.fromUuid,
    fromUuidSync: globalThis.fromUuidSync,
    ui: globalThis.ui
  };

  try {
    const { flushAsync } = installAppTestGlobals();
    const { WaifuAuditApp } = await import("../scripts/app/audit-app.mjs");
    const app = WaifuAuditApp.openWindow();
    await flushAsync();

    // 1. On Hub / Storage tabs, heavy report preview generation is skipped completely
    const hubCtx = await app._prepareContext({});
    assert.equal(hubCtx.hasReport, true);
    assert.equal(hubCtx.hasReportPreview, false);
    assert.equal(hubCtx.visualReportHtml, "");
    assert.equal(hubCtx.markdownPreview, "");
    assert.equal(hubCtx.journalPreviewHtml, "");

    app._activeTab = "storage";
    const storageCtx = await app._prepareContext({});
    assert.equal(storageCtx.hasReportPreview, false);
    assert.equal(storageCtx.visualReportHtml, "");

    // 2. Switching to Report tab computes ONLY the active mode ("visual" by default)
    app._activeTab = "report";
    const reportVisualCtx = await app._prepareContext({});
    assert.equal(reportVisualCtx.hasReportPreview, true);
    assert.ok(reportVisualCtx.visualReportHtml.length > 0);
    assert.equal(reportVisualCtx.markdownPreview, "");
    assert.equal(reportVisualCtx.journalPreviewHtml, "");

    // 3. Switching preview mode builds ONLY the newly selected mode ("markdown", then "journal")
    WaifuAuditApp.DEFAULT_OPTIONS.actions.setReportMode.call(app, null, { dataset: { mode: "markdown" } });
    const reportMdCtx = await app._prepareContext({});
    assert.equal(reportMdCtx.hasReportPreview, true);
    assert.ok(reportMdCtx.markdownPreview.includes("# WAIFU"));
    assert.equal(reportMdCtx.visualReportHtml, "");
    assert.equal(reportMdCtx.journalPreviewHtml, "");

    WaifuAuditApp.DEFAULT_OPTIONS.actions.setReportMode.call(app, null, { dataset: { mode: "journal" } });
    const reportJournalCtx = await app._prepareContext({});
    assert.equal(reportJournalCtx.hasReportPreview, true);
    assert.ok(reportJournalCtx.journalPreviewHtml.length > 0);
    assert.equal(reportJournalCtx.markdownPreview, "");

    // 4. Performing a cleanup back in Storage bumps revision, clears cache, and skips preview rebuild
    app._activeTab = "storage";
    const revBefore = app._reportRevision;
    app._selection.settings.add("gone.alpha");
    await WaifuAuditApp.DEFAULT_OPTIONS.actions.deleteSelectedSettings.call(app);
    assert.equal(app._reportRevision, revBefore + 1);
    const postDeleteStorageCtx = await app._prepareContext({});
    assert.equal(postDeleteStorageCtx.hasReportPreview, false);
    assert.equal(postDeleteStorageCtx.journalPreviewHtml, "");
  } finally {
    globalThis.game = prevGlobals.game;
    globalThis.foundry = prevGlobals.foundry;
    globalThis.fromUuid = prevGlobals.fromUuid;
    globalThis.fromUuidSync = prevGlobals.fromUuidSync;
    globalThis.ui = prevGlobals.ui;
  }
});

test("one write per audit, consistent history, lazy rows and fresh previews after report replacement", async (t) => {
  const previous = Object.fromEntries(
    ["game", "foundry", "fromUuid", "fromUuidSync", "ui"].map((key) => [key, globalThis[key]])
  );
  t.after(() => Object.assign(globalThis, previous));
  installAppTestGlobals();
  const { WaifuAuditApp } = await import("../scripts/app/audit-app.mjs");
  const save = game.settings.set;
  let writes = 0;
  game.settings.set = async (ns, key, value) => {
    if (key === LAST_AUDIT_REPORT_SETTING) writes += 1;
    return save(ns, key, value);
  };

  const app = new WaifuAuditApp();
  const first = await app.executeAudit();
  assert.equal(writes, 1);
  assert.equal(first.history.at(-1).generatedAt, first.generatedAt);
  const second = await app.executeAudit();
  assert.equal(writes, 2);
  assert.equal(second.comparison.previousGeneratedAt, first.generatedAt);
  assert.equal(second.comparison.currentGeneratedAt, second.generatedAt);

  const hub = await app._prepareContext({});
  assert.equal(hub.settingRows.length + hub.uuidRows.length + hub.flagGroupRows.length, 0);
  assert.deepEqual(hub.drillPills.filter((tab) => tab.active).map((tab) => tab.id), ["hub"]);
  app._activeTab = "storage";
  const storage = await app._prepareContext({});
  assert.equal(storage.settingRows.length, 3);
  assert.equal(storage.flagGroupRows.length, 2);
  assert.equal(storage.uuidRows.length, 0);
  assert.match(storage.settingRows.find((r) => r.key === "gone.alpha").filterTags, /bloated/);
  assert.equal((await app._prepareContext({ parts: ["masthead"] })).settingRows.length, 0);
  app._activeTab = "report";
  app.render();
  await app._prepareContext({});
  app._selection.settings.add("gone.alpha");
  const replacement = structuredClone(second);
  replacement.meta.worldTitle = "Another World";
  assert.equal(WaifuAuditApp.openWindow(replacement), app);
  assert.equal(app._selection.settings.size, 0);
  assert.match((await app._prepareContext({})).visualReportHtml, /Another World/);
});

test("threshold editors validate before writing, preserve exact values and read current world settings", async (t) => {
  const previous = Object.fromEntries(
    ["game", "foundry", "fromUuid", "fromUuidSync", "ui"].map((key) => [key, globalThis[key]])
  );
  t.after(() => Object.assign(globalThis, previous));
  installAppTestGlobals();
  const { WaifuAuditApp } = await import("../scripts/app/audit-app.mjs");
  const actions = WaifuAuditApp.DEFAULT_OPTIONS.actions;
  const app = new WaifuAuditApp();
  const report = await app.executeAudit();
  assert.equal(report.thresholds.skipLargerWebp, true);
  await game.settings.set(MODULE_ID, "maxWalls", 500);
  await game.settings.set(MODULE_ID, "maxAssetBytes", 12345678);
  app._activeTab = "report";
  assert.equal((await app._prepareContext({})).inlineThresholds.maxWalls, 500);

  const number = (initial, value, valid = true) => ({
    defaultValue: String(initial), value: String(value), valueAsNumber: Number(value),
    validity: { badInput: false }, reportValidity: () => valid
  });
  const fields = {
    maxWalls: number(500, 777),
    maxAssetMb: number(12, 12),
    maxSettingKb: number(16, ""),
    maxFlagKb: number(32, -1, false),
    nearDuplicateWallTolerance: number(2, 0),
    skipLargerWebp: { defaultChecked: true, checked: false }
  };
  let audits = 0;
  app.executeAudit = async () => audits++;
  app.element = { querySelector: () => ({
    querySelector: (selector) => fields[selector.split('"')[1]]
  }) };
  await actions.saveInlineThresholds.call(app);
  assert.equal(audits, 0);
  assert.equal(game.settings.get(MODULE_ID, "maxWalls"), 500);
  fields.maxFlagKb = number(32, 24);
  await actions.saveInlineThresholds.call(app);
  assert.equal(audits, 1);
  assert.equal(game.settings.get(MODULE_ID, "maxAssetBytes"), 12345678);
  assert.equal(game.settings.get(MODULE_ID, "maxWalls"), 777);
  assert.equal(game.settings.get(MODULE_ID, "maxSettingBytes"), undefined);
  assert.equal(game.settings.get(MODULE_ID, "maxFlagBytes"), 24 * 1024);
  assert.equal(game.settings.get(MODULE_ID, "nearDuplicateWallTolerance"), 0);
  assert.equal(game.settings.get(MODULE_ID, "skipLargerWebp"), false);

  fields.maxSettingKb = number(16, 20);
  app._openDialog = (config) => config.buttons[0].callback(null, {
    form: { elements: { namedItem: (name) => fields[name] } }
  });
  await actions.openModuleSettings.call(app);
  assert.equal(audits, 2);
  assert.equal(game.settings.get(MODULE_ID, "maxSettingBytes"), 20 * 1024);
});

test("UUID source and target stay separate, and macro calls are excluded from unlink counts", async (t) => {
  const previous = Object.fromEntries(
    ["game", "foundry", "fromUuid", "fromUuidSync", "ui"].map((key) => [key, globalThis[key]])
  );
  t.after(() => Object.assign(globalThis, previous));
  installAppTestGlobals();
  game.macros.push({ id: "m", uuid: "Macro.m", name: "Run", command: 'fromUuid("Actor.missing999")' });
  const { WaifuAuditApp } = await import("../scripts/app/audit-app.mjs");
  const app = new WaifuAuditApp();
  await app.executeAudit();
  app._activeTab = "uuids";
  const { uuidRows, uuidsUnmatchedCount } = await app._prepareContext({});
  const hero = uuidRows.find((row) => row.label === "Hero");
  assert.equal(hero.sourceBadge, "JournalEntryPage");
  assert.equal(hero.targetDocType, "Actor");
  assert.equal(hero.canUnlink, true);
  assert.equal(uuidRows.find((row) => row.syntax === "from-uuid").canUnlink, false);
  assert.equal(uuidsUnmatchedCount, 1);
});

test("partial deleteFlagGroup failure retains untouched targets and manual UUID pick preserves label on missing-anchor", async (t) => {
  const previous = Object.fromEntries(
    ["game", "foundry", "fromUuid", "fromUuidSync", "ui"].map((key) => [key, globalThis[key]])
  );
  t.after(() => Object.assign(globalThis, previous));
  const { actorObj, pageObj } = installAppTestGlobals();
  const secondActor = {
    id: "a2",
    uuid: "Actor.a2",
    name: "Failing Hero",
    flags: { "old-flag-mod": { junk: "z".repeat(200) } },
    items: [],
    effects: [],
    async update() {
      throw new Error("write denied");
    }
  };
  game.actors.push(secondActor);
  const origFromUuid = globalThis.fromUuid;
  globalThis.fromUuid = async (uuid) => (uuid === secondActor.uuid ? secondActor : origFromUuid(uuid));

  const { WaifuAuditApp } = await import("../scripts/app/audit-app.mjs");
  const app = new WaifuAuditApp();
  await app.executeAudit();

  const group = app._report.flags.groups.find((g) => g.namespace === "old-flag-mod");
  assert.equal(group.targets.length, 2);
  app._selection.flags.add(group.id);
  await WaifuAuditApp.DEFAULT_OPTIONS.actions.deleteSelectedFlagGroups.call(app);
  assert.equal(actorObj.flags["old-flag-mod"], undefined);
  assert.ok(secondActor.flags["old-flag-mod"]);
  const remainingGroup = app._report.flags.groups.find((g) => g.namespace === "old-flag-mod");
  assert.ok(remainingGroup);
  assert.deepEqual(remainingGroup.targets.map((tgt) => tgt.docUuid), ["Actor.a2"]);

  // Inject a missing-anchor occurrence and verify #onPickUuidManual keeps its original label
  pageObj.text.content = "<p>@UUID[JournalEntry.j1.JournalEntryPage.p1#old-sec]{Keep Label}</p>";
  const anchorOcc = {
    id: "occ-anchor",
    rootUuid: pageObj.uuid,
    targetUuid: pageObj.uuid,
    rootDocName: "Lore",
    targetDocName: "Lore",
    rawUuid: "JournalEntry.j1.JournalEntryPage.p1#old-sec",
    rawMatch: "@UUID[JournalEntry.j1.JournalEntryPage.p1#old-sec]{Keep Label}",
    index: 3,
    syntax: "enricher",
    label: "Keep Label",
    reason: "missing-anchor",
    pathSegments: ["text", "content"],
    readOnly: false
  };
  app._report.uuids.items.push(anchorOcc);
  app._report.uuids.brokenCount += 1;
  app._updateUuidLabel = true;
  app._openDialog = async (config) => {
    let clickHandler = null;
    const resultsEl = {
      innerHTML: "",
      addEventListener: (type, cb) => {
        if (type === "click") clickHandler = cb;
      }
    };
    const searchInput = { value: "", addEventListener() {} };
    const anyTypeBox = { checked: false, addEventListener() {} };
    const mockRoot = {
      querySelector: (sel) => {
        if (sel === "[data-manual-search]") return searchInput;
        if (sel === "[data-manual-anytype]") return anyTypeBox;
        if (sel === "[data-manual-results]") return resultsEl;
        return null;
      }
    };
    config.render?.(null, { element: mockRoot });
    clickHandler?.({
      target: {
        closest: () => ({
          dataset: {
            pickUuid: "JournalEntry.j1.JournalEntryPage.p1#new-sec",
            pickName: "New Heading"
          }
        })
      }
    });
    return "cancel";
  };
  await WaifuAuditApp.DEFAULT_OPTIONS.actions.pickUuidManual.call(app, null, {
    dataset: { occId: "occ-anchor" }
  });
  assert.equal(pageObj.text.content, "<p>@UUID[JournalEntry.j1.JournalEntryPage.p1#new-sec]{Keep Label}</p>");
});
