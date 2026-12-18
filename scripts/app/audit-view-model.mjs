import { ACCENT_OPTIONS, MODULE_ID, SEVERITY_ORDER } from "../constants.mjs";
import { buildReportCharts, renderCompactBarHtml } from "../core/charts.mjs";
import { buildReportStatistics } from "../core/statistics.mjs";
import { readIgnoreRules, readThresholdSettings } from "../foundry/world-audit-runner.mjs";

export const canUnlink = (item) =>
  !item.readOnly && item.syntax !== "from-uuid" && item.syntax !== "loreframe-bookmark";

export const canReplace = (item) =>
  !item.readOnly && item.syntax !== "loreframe-bookmark";

export const isUnmatchedLink = (item) => !item.bestCandidate && canUnlink(item);

const THRESHOLD_UNITS = {
  maxAssetBytes: ["maxAssetMb", 1024 * 1024],
  maxSettingBytes: ["maxSettingKb", 1024],
  maxFlagBytes: ["maxFlagKb", 1024]
};

export function formatScanTimestamp(isoString, lang) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return String(isoString);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return sameDay
    ? date.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : date.toLocaleString(lang, {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
      });
}

export function formatAssetSlotLabel(asset) {
  if (asset.slotType === "tile") return "Tile";
  if (asset.slotType === "level-fog") return asset.levelName ? `${asset.levelName} Fog` : "Fog";
  if (asset.levelName) return `${asset.levelName}`;
  return asset.slotType === "level-foreground" ? "FG" : "BG";
}

// Both editors use the same setting names and unit conversions. Only persist
// actual edits so a rounded display value cannot overwrite an exact byte limit.
export function readThresholdEdits(getField) {
  const values = {};
  for (const [key, current] of Object.entries(readThresholdSettings())) {
    const [name, scale] = THRESHOLD_UNITS[key] ?? [key, 1];
    const field = getField(name);
    if (!field) continue;
    if (typeof current === "boolean") {
      if (field.checked !== field.defaultChecked && field.checked !== current) values[key] = field.checked;
      continue;
    }
    if (field.value === field.defaultValue && !field.validity.badInput) continue;
    if (!field.reportValidity()) return null;
    if (!field.value) continue;
    const value = field.valueAsNumber * scale;
    if (Number.isFinite(value) && value !== current) values[key] = value;
  }
  return values;
}

export function formatCandidateSource(app, item) {
  if (item.sourceLabel === "World" && !item.uuid.startsWith("Compendium.")) {
    return app._t("WAIFU.Uuids.World");
  }
  return item.sourceLabel;
}

function emptyReportSections(thresholds) {
  return {
    scenes: {
      totalScenes: 0,
      heavyScenesCount: 0,
      criticalCount: 0,
      warningCount: 0,
      pngAssetsCount: 0,
      unoptimizedAssetsCount: 0,
      oversizedAssetsCount: 0,
      redundantWallsTotal: 0,
      items: [],
      convertibleAssets: []
    },
    uuids: {
      totalScanned: 0,
      brokenCount: 0,
      journalCount: 0,
      loreframeCount: 0,
      actorCount: 0,
      exactMatchCount: 0,
      withCandidateCount: 0,
      items: []
    },
    settings: {
      totalSettingsCount: 0,
      totalBytes: 0,
      formattedTotalSize: "0 B",
      flaggedCount: 0,
      bloatedCount: 0,
      orphanedCount: 0,
      orphanedBytes: 0,
      items: [],
      byNamespace: []
    },
    flags: {
      totalFlaggedEntries: 0,
      groupsCount: 0,
      orphanedEntriesCount: 0,
      orphanedNamespacesCount: 0,
      orphanedBytes: 0,
      formattedOrphanedSize: "0 B",
      groups: []
    },
    extras: {
      chatMessagesCount: 0,
      chatBytes: 0,
      formattedChatBytes: "0 B",
      maxChatMessages: thresholds.maxChatMessages ?? 1000,
      chatBloated: false,
      combatsCount: 0,
      staleCombatsCount: 0,
      staleCombats: [],
      brokenMediaCount: 0,
      brokenMedia: [],
      unusedOptimizedCount: 0,
      unusedOptimizedFiles: []
    },
    summary: {
      healthScore: 100,
      healthState: "healthy",
      totalIssues: 0,
      criticalCount: 0,
      warningCount: 0,
      infoCount: 0,
      totalFixable: 0,
      recommendations: []
    }
  };
}

function buildRecommendations(app, summary, thresholds, extras, stats) {
  return summary.recommendations.map((rec) => {
    if (rec.id === "convert-scene-webp") {
      return {
        ...rec,
        label: app._t("WAIFU.Overview.ApplySceneWebp", { count: rec.count }),
        detail: `PNG · ${rec.pngCount} / ${rec.count}`
      };
    }
    if (rec.id === "dedupe-walls") {
      return {
        ...rec,
        label: app._t("WAIFU.Overview.ApplyWallCleanup", { count: rec.count }),
        detail: app._t("WAIFU.Hub.Duplicate")
      };
    }
    if (rec.id === "dedupe-near-walls") {
      return {
        ...rec,
        label: app._t("WAIFU.Overview.ApplyNearWallCleanup", { count: rec.count }),
        detail: app._t("WAIFU.Hub.TooClose", { px: thresholds.nearDuplicateWallTolerance ?? 2 })
      };
    }
    if (rec.id === "cleanup-orphaned-tokens") {
      return {
        ...rec,
        label: app._t("WAIFU.Overview.ApplyOrphanTokenCleanup", { count: rec.count }),
        detail: app._t("WAIFU.Hub.MissingActor")
      };
    }
    if (rec.id === "apply-exact-uuids") {
      return {
        ...rec,
        label: app._t("WAIFU.Overview.ApplyUuidExact", { count: rec.count }),
        detail: app._t("WAIFU.Hub.Confidence", {
          percent: Math.round((thresholds.uuidMinAutoConfidence ?? 1) * 100)
        })
      };
    }
    if (rec.id === "prune-chat-log") {
      return {
        ...rec,
        label: app._t("WAIFU.Extras.ChatTitle"),
        detail: app._t("WAIFU.Hub.Messages", { count: rec.count, size: extras.formattedChatBytes })
      };
    }
    if (rec.id === "cleanup-stale-combats") {
      return {
        ...rec,
        label: app._t("WAIFU.Extras.StaleCombatsTitle"),
        detail: app._t("WAIFU.Hub.Combats", { count: rec.count })
      };
    }
    return {
      ...rec,
      label: app._t("WAIFU.Overview.ApplyOrphanCleanup", { count: rec.count }),
      detail: app._t("WAIFU.Hub.StorageDetails", {
        settings: rec.settingsCount,
        flags: rec.flagsCount,
        size: stats.storageStats.formattedReclaimableTotal
      })
    };
  });
}

function mapSceneRow(app, scene) {
  const tags = scene.isIgnored ? ["ignored"] : ["all"];
  if (!scene.isIgnored) {
    if (scene.hasIssues) tags.push("heavy");
    if (scene.flags?.hasUnoptimizedRaster) tags.push("png");
    if (scene.flags?.excessiveWalls || scene.flags?.excessiveLights || scene.flags?.excessiveAnimations) {
      tags.push("geometry");
    }
    if (scene.flags?.hasMissingAsset || scene.flags?.hasHeavyBytes) {
      tags.push("missing");
    }
  }

  const issueAssets = (scene.assets ?? [])
    .filter((asset) => asset.isUnoptimizedRaster || asset.isOversized || asset.isMissing || asset.isHeavyBytes)
    .map((asset) => ({ ...asset, slotLabel: formatAssetSlotLabel(asset) }));

  const assetPaths = (scene.assets ?? []).map((a) => a.src).join(" ");
  return {
    ...scene,
    selected: app._selection.scenes.has(scene.id),
    severityRank: SEVERITY_ORDER[scene.severity] ?? 0,
    severityLabel: app._t(`WAIFU.Severity.${scene.severity}`),
    issueAssets,
    issueAssetsPrimary: issueAssets.slice(0, 3),
    issueAssetsExtra: issueAssets.slice(3),
    hasExcessiveAnimsWithLights:
      scene.flags?.excessiveAnimations && scene.animatedLightIds?.length > 0,
    filterTags: tags.join(" "),
    searchText: `${scene.name} ${assetPaths}`.toLowerCase()
  };
}

function mapUuidRow(app, item) {
  const tags = item.isIgnored ? ["ignored"] : ["all", item.sourceCategory];
  if (!item.isIgnored && item.bestCandidate) tags.push("matched");
  const sourceType = item.sourceDocType || item.rootDocType;
  const sourceKey = `DOCUMENT.${sourceType}`;
  const sourceLabel = app._t(sourceKey);
  const sourceTitle =
    item.rootDocName === item.targetDocName
      ? item.rootDocName
      : `${item.rootDocName} › ${item.targetDocName}`;
  return {
    ...item,
    selected: app._selection.uuids.has(item.id),
    canUnlink: canUnlink(item),
    canReplace: canReplace(item),
    sourceTitle,
    sourceBadge: item.loreframeTemplate
      ? `Loreframe: ${item.loreframeTemplate}`
      : item.isLoreframe
        ? app._t("WAIFU.Uuids.FilterLoreframe")
        : sourceLabel === sourceKey
          ? sourceType
          : sourceLabel,
    reasonLabel: app._t(`WAIFU.Uuids.Reason.${item.reason}`),
    candidates: (item.candidates ?? []).map((cand) => ({
      ...cand,
      sourceLabel: formatCandidateSource(app, cand),
      percent: Math.round(cand.score * 100)
    })),
    filterTags: tags.join(" "),
    searchText: `${sourceTitle} ${item.fieldPath} ${item.rawUuid} ${item.label}`.toLowerCase()
  };
}

export function buildAuditViewContext(app, baseContext, options = {}) {
  const report = app._report;
  const { theme, accent } = app._getAppearance();
  const thresholds = report?.thresholds ?? readThresholdSettings();
  const lang = app._getLang();
  const defaults = emptyReportSections(thresholds);

  const scenes = report?.scenes ?? defaults.scenes;
  const uuids = report?.uuids ?? defaults.uuids;
  const settings = report?.settings ?? defaults.settings;
  const flags = report?.flags ?? defaults.flags;
  const extras = report?.extras ?? defaults.extras;
  const summaryRaw = report?.summary ?? defaults.summary;
  const summary = {
    ...summaryRaw,
    healthStateBadge: summaryRaw.healthState === "healthy" ? "ok" : summaryRaw.healthState
  };

  const effectiveReport = report ?? {
    meta: {},
    thresholds,
    summary,
    scenes,
    uuids,
    settings,
    flags,
    extras
  };
  const stats = report?.statistics ?? buildReportStatistics(effectiveReport);
  const main = !options?.parts || options.parts.includes("main");
  const view = main ? app._activeTab : null;
  const editorSettings = view === "report" ? readThresholdSettings() : null;
  if (main && (app._charts?.report !== report || app._charts?.lang !== lang)) {
    app._charts = { report, lang, value: buildReportCharts(effectiveReport, stats, lang) };
  }
  const charts = app._charts?.value ?? {};

  const activeModules = [...(game.modules ?? [])].filter((m) => m.active).length;
  const installedModules = game.modules?.size ?? 0;

  const entityAudit =
    view === "entities"
      ? app._entityAudit.prepareContext()
      : {
          hasTargets: app._entityAudit.hasTargets,
          targetsCount: app._entityAudit.report?.targetsCount ?? 0,
          findingsCount: app._entityAudit.report?.findingsCount ?? 0,
          formattedTotalSize: app._entityAudit.report?.formattedTotalSize ?? "0 B"
        };
  const storageIssuesTotal = settings.flaggedCount + flags.groupsCount;
  const drillPills = [
    { id: "hub", icon: "grip", label: "Hub" },
    { id: "health", icon: "heart-pulse", label: "Health" },
    { id: "autofix", icon: "wand-magic-sparkles", label: "Autofix", count: summary.totalFixable },
    { id: "scenes", icon: "layer-group", label: "Scenes", count: scenes.heavyScenesCount },
    { id: "uuids", icon: "link", label: "Uuids", count: uuids.brokenCount },
    { id: "storage", icon: "database", label: "Storage", count: storageIssuesTotal },
    { id: "entities", icon: "boxes-stacked", label: "Entities", count: entityAudit.findingsCount },
    { id: "report", icon: "file-lines", label: "Report" }
  ].map(({ id, icon, label, count }) => ({
    id,
    icon,
    count,
    active: id === app._activeTab,
    template: `modules/${MODULE_ID}/templates/partials/view-${id}.hbs`,
    shortLabel: app._t(`WAIFU.Domains.${label}Short`)
  }));

  const sceneRows =
    view !== "scenes"
      ? []
      : [
          ...(scenes.items ?? []).map((s) => mapSceneRow(app, s)),
          ...(scenes.ignoredItems ?? []).map((s) => mapSceneRow(app, s))
        ];

  const uuidRows =
    view !== "uuids"
      ? []
      : [
          ...(uuids.items ?? []).map((u) => mapUuidRow(app, u)),
          ...(uuids.ignoredItems ?? []).map((u) => mapUuidRow(app, u))
        ];

  const mapSettingRow = (item) => ({
    ...item,
    selected: app._selection.settings.has(item.key),
    filterTags: item.isIgnored ? "ignored" : `all ${item.status} ${item.isBloated ? "bloated" : ""}`,
    statusLabel: app._t(`WAIFU.Storage.Status.${item.status}`),
    searchText: `${item.namespace} ${item.settingKey} ${item.status}`.toLowerCase()
  });
  const settingRows =
    view !== "storage"
      ? []
      : [
          ...(settings.items ?? []).map(mapSettingRow),
          ...(settings.ignoredItems ?? []).map(mapSettingRow)
        ];

  const mapFlagGroupRow = (group) => ({
    ...group,
    selected: app._selection.flags.has(group.id),
    filterTags: group.isIgnored ? "ignored" : `all ${group.status} ${group.isBloated ? "bloated" : ""}`,
    docTypesLabel: group.docTypes.join(", "),
    statusLabel: app._t(`WAIFU.Storage.Status.${group.status}`),
    searchText: `${group.namespace} ${group.docTypes.join(" ")} ${group.status}`.toLowerCase()
  });
  const flagGroupRows =
    view !== "storage"
      ? []
      : [
          ...(flags.groups ?? []).map(mapFlagGroupRow),
          ...(flags.ignoredGroups ?? []).map(mapFlagGroupRow)
        ];

  const recommendations = buildRecommendations(app, summary, thresholds, extras, stats);
  const d = stats.sceneStats.distributions;
  const sceneDistributionRows = [
    { label: app._t("WAIFU.Stats.MetricRes"), ...d.megapixels },
    { label: app._t("WAIFU.Stats.MetricWalls"), ...d.walls },
    { label: app._t("WAIFU.Stats.MetricLights"), ...d.lights },
    { label: app._t("WAIFU.Stats.MetricAnims"), ...d.animations }
  ];

  const shouldRenderPreview = Boolean(report && view === "report" && !options?.deferPreview);
  const preview = shouldRenderPreview
    ? app._buildReportPreviewPayload(report, app._reportMode, lang)
    : { visualReportHtml: "", markdownPreview: "", journalPreviewHtml: "", hasReportPreview: false };

  const rawComparison = app._customComparison ?? report?.comparison ?? null;
  const formatSigned = (n) => (n > 0 ? `+${n}` : String(n));
  const comparison = rawComparison
    ? {
        ...rawComparison,
        isHealthUp: rawComparison.healthDelta > 0,
        isHealthDown: rawComparison.healthDelta < 0,
        healthDeltaLabel: `${formatSigned(rawComparison.healthDelta)}%`,
        issuesDeltaLabel: formatSigned(rawComparison.issuesDelta ?? 0),
        uuidsDeltaLabel: formatSigned(rawComparison.brokenUuidsDelta ?? 0),
        reclaimableDelta: rawComparison.formattedReclaimableDelta ?? "0 B"
      }
    : null;

  const ignoreRules = readIgnoreRules();
  const totalIgnoredCount =
    ignoreRules.scenes.length +
    ignoreRules.settings.length +
    ignoreRules.flags.length +
    ignoreRules.uuids.length;

  const uuidsAutoCount = uuids.autoMatchCount ?? uuids.exactMatchCount ?? 0;
  const uuidsUnmatchedCount = view === "uuids" ? (uuids.items ?? []).filter(isUnmatchedLink).length : 0;
  const storageIgnoredCount = (settings.ignoredCount ?? 0) + (flags.ignoredGroupsCount ?? 0);

  const safeRecs = recommendations.filter((rec) =>
    [
      "convert-scene-webp",
      "dedupe-walls",
      "dedupe-near-walls",
      "cleanup-orphaned-tokens",
      "apply-exact-uuids",
      "cleanup-orphaned-storage"
    ].includes(rec.id)
  );
  const stamp = report?.generatedAt ?? "__empty__";
  if (app._autofixQueueStamp !== stamp) {
    app._autofixQueueStamp = stamp;
    app._autofixChecked = new Set(
      safeRecs.filter((rec) => rec.id !== "dedupe-near-walls").map((rec) => rec.id)
    );
  }
  for (const id of app._autofixChecked) {
    if (!safeRecs.some((rec) => rec.id === id)) app._autofixChecked.delete(id);
  }
  const tabShortMap = {
    scenes: app._t("WAIFU.Domains.ScenesShort"),
    uuids: app._t("WAIFU.Domains.UuidsShort"),
    storage: app._t("WAIFU.Domains.StorageShort")
  };
  const autofixQueue = safeRecs.map((rec) => ({
    ...rec,
    tabLabel: tabShortMap[rec.tab] ?? rec.tab,
    checked: app._autofixChecked.has(rec.id)
  }));
  const autofixSelectedCount = autofixQueue.filter((item) => item.checked).length;

  const shortActionLabel = (recId) => {
    if (recId === "convert-scene-webp") return app._t("WAIFU.Scenes.BtnConvertWebp");
    if (recId === "dedupe-walls" || recId === "dedupe-near-walls") return app._t("WAIFU.Scenes.BtnDedupeWalls");
    if (recId === "apply-exact-uuids") return app._t("WAIFU.Uuids.BtnApply");
    if (recId === "cleanup-orphaned-storage") return app._t("WAIFU.Hub.W5Action");
    return app._t("WAIFU.Autofix.BtnCleanShort");
  };
  const hubAutofixPreview = safeRecs.slice(0, 3).map((rec) => ({
    ...rec,
    btnText: shortActionLabel(rec.id)
  }));

  const hubTopScenes =
    view !== "hub"
      ? []
      : (scenes.items ?? [])
          .slice(0, 2)
          .filter((sc) => sc.hasIssues)
          .map((sc) => {
            const hasRes = sc.maxResolution?.megapixels > 0;
            const metric = hasRes
              ? `${sc.maxResolution.megapixels} MP${sc.pngCount ? " • PNG" : ""}${sc.totalKnownAssetBytes ? ` • ${sc.formattedTotalAssetBytes}` : ""}`
              : sc.redundantWallIds?.length
                ? app._t("WAIFU.Scenes.WallsTag", { count: sc.wallsCount, dup: sc.redundantWallIds.length })
                : `${sc.wallsCount} ${app._t("WAIFU.Stats.WallsCountShort")}`;
            return {
              id: sc.id,
              title: sc.levelsCount > 1 ? `${sc.name} (${sc.levelsCount} ${app._t("WAIFU.Stats.LevelsShort")})` : sc.name,
              metric,
              tone: sc.severity === "critical" ? "critical" : sc.severity === "warning" ? "warning" : "ok"
            };
          });

  const hubTopUuidDocs =
    view !== "hub"
      ? []
      : stats.uuidStats.topOffendingDocs.slice(0, 2).map((doc) => ({
          title: doc.rootDocName,
          metric:
            doc.exactCount > 0
              ? app._t("WAIFU.Hub.LinkMatches", { count: doc.count, exact: doc.exactCount })
              : `${doc.count} ${app._t("WAIFU.Hub.BrokenWord")}`,
          tone: doc.criticalCount > 0 ? "critical" : "info"
        }));

  const hubTopNamespaces =
    view !== "hub"
      ? []
      : stats.storageStats.topNamespaces.slice(0, 2).map((ns) => {
          const stateKey = ["orphaned", "inactive", "core"].includes(ns.moduleState) ? ns.moduleState : "ok";
          return {
            title: `${ns.namespace} (${app._t(`WAIFU.Storage.Status.${stateKey}`)})`,
            metric: ns.formattedSize,
            tone: ns.moduleState === "orphaned" ? "critical" : ns.moduleState === "inactive" ? "warning" : "info"
          };
        });

  const penToneMap = {
    scenes: { label: app._t("WAIFU.Domains.ScenesShort"), tone: "critical", colorCss: "var(--hp)", cap: 100 },
    media: { label: app._t("WAIFU.Charts.TextureFormats"), tone: "warning", colorCss: "var(--warn)", cap: 25 },
    uuids: { label: app._t("WAIFU.Domains.UuidsShort"), tone: "arcane", colorCss: "var(--arcane)", cap: 35 },
    settings: { label: app._t("WAIFU.Hub.Settings"), tone: "info", colorCss: "var(--temp)", cap: 18 },
    brokenMedia: { label: app._t("WAIFU.Extras.Broken404Short"), tone: "critical", colorCss: "var(--hp)", cap: 12 },
    chat: { label: app._t("WAIFU.Extras.ChatShort"), tone: "warning", colorCss: "var(--warn)", cap: 6 },
    flags: { label: app._t("WAIFU.Storage.FlagsShort"), tone: "warning", colorCss: "var(--warn)", cap: 20 }
  };
  const penaltyRows = stats.scoreBreakdown.categories.map((cat) => {
    const cfg = penToneMap[cat.id] ?? { label: cat.id, tone: "warning", colorCss: "var(--warn)", cap: 25 };
    const widthPct = cat.penalty > 0 ? Math.min(100, Math.max(8, Math.round((cat.penalty / cfg.cap) * 100))) : 0;
    return {
      label: cfg.label,
      tone: cat.penalty > 0 ? cfg.tone : "ok",
      colorCss: cfg.colorCss,
      widthPct,
      valueLabel:
        cat.penalty > 0
          ? `-${cat.penalty} ${app._t("WAIFU.Hub.PtsUnit")}`
          : `0 ${app._t("WAIFU.Hub.PtsUnit")} (${app._t("WAIFU.Severity.ok")})`
    };
  });

  const domainLabelMap = {
    scenes: app._t("WAIFU.Domains.ScenesShort"),
    assets: app._t("WAIFU.Stats.TexturesShort"),
    uuids: app._t("WAIFU.Domains.UuidsShort"),
    settings: app._t("WAIFU.Hub.Settings"),
    flags: app._t("WAIFU.Storage.FlagsShort")
  };
  const domainMatrixRows = stats.domainMatrix.map((row) => ({
    ...row,
    label: domainLabelMap[row.id] ?? row.id
  }));

  const overviewCards =
    view !== "hub"
      ? []
      : [
          {
            id: "scenes",
            title: app._t("WAIFU.Hub.W3Title"),
            value: scenes.heavyScenesCount,
            caption: app._t("WAIFU.Hub.SceneCount", { total: scenes.totalScenes }),
            bar: renderCompactBarHtml(
              [
                { label: app._t("WAIFU.Severity.ok"), value: stats.sceneStats.healthyScenes, tone: "ok" },
                { label: app._t("WAIFU.Severity.warning"), value: scenes.warningCount, tone: "warning" },
                { label: app._t("WAIFU.Severity.critical"), value: scenes.criticalCount, tone: "critical" }
              ],
              { ariaLabel: app._t("WAIFU.Hub.W3Title") }
            ),
            rows: hubTopScenes,
            empty: app._t("WAIFU.Hub.NoScenes"),
            detail: stats.sceneStats.assetFormats.rasterAssetsCount
              ? `${stats.sceneStats.assetFormats.webpRasterPercent}% WebP · ${scenes.pngAssetsCount} PNG`
              : `${stats.sceneStats.geometryTotals.totalWalls} ${app._t("WAIFU.Stats.WallsCountShort")}`,
            action: "batchConvertWebp",
            count: scenes.unoptimizedAssetsCount,
            actionLabel: app._t("WAIFU.Hub.W3Action")
          },
          {
            id: "uuids",
            title: app._t("WAIFU.Hub.W4Title"),
            value: uuids.brokenCount,
            caption: app._t("WAIFU.Hub.LinkCount", { total: uuids.totalScanned }),
            bar: charts.uuidCompactBarHtml,
            rows: hubTopUuidDocs,
            empty: app._t("WAIFU.Uuids.Empty"),
            detail: uuids.totalScanned ? `${stats.uuidStats.validPercent}% ${app._t("WAIFU.Hub.ValidWord")}` : "—",
            action: "batchApplyExactUuids",
            count: uuidsAutoCount,
            actionLabel: app._t("WAIFU.Hub.W4Action")
          },
          {
            id: "storage",
            title: app._t("WAIFU.Hub.W5Title"),
            value: stats.storageStats.formattedReclaimableTotal,
            caption: app._t("WAIFU.Hub.Reclaim", { size: stats.storageStats.formattedTrackedSize }),
            bar: charts.storageCompactBarHtml,
            rows: hubTopNamespaces,
            empty: app._t("WAIFU.Hub.NoStorage"),
            backup: true,
            action: "cleanupAllOrphans",
            count: settings.orphanedCount + flags.orphanedEntriesCount,
            actionLabel: app._t("WAIFU.Hub.W5Action")
          }
        ];

  const drawerItem =
    app._drawerSceneId &&
    (scenes.items?.find((s) => s.id === app._drawerSceneId) ??
      scenes.ignoredItems?.find((s) => s.id === app._drawerSceneId));
  const drawerTarget = drawerItem ? mapSceneRow(app, drawerItem) : null;
  const drawerScene = drawerTarget
    ? {
        ...drawerTarget,
        drawerAssets: (drawerTarget.assets ?? []).map((asset) => {
          const slotLabel = formatAssetSlotLabel(asset);
          return {
            ...asset,
            slotLabel,
            hasIssue: Boolean(asset.isUnoptimizedRaster || asset.isOversized || asset.isMissing || asset.isHeavyBytes),
            slotHeader: `${slotLabel} (${asset.slotType})`,
            detailLine: [
              asset.src,
              asset.width > 0 ? `${asset.width}×${asset.height} (${asset.megapixels} MP)` : "",
              asset.formattedByteSize || ""
            ]
              .filter(Boolean)
              .join(" • ")
          };
        })
      }
    : null;

  const ignoreSummaryLine = [
    `${app._t("WAIFU.Domains.ScenesShort")} ${ignoreRules.scenes.length}`,
    `${app._t("WAIFU.Hub.Settings")} ${ignoreRules.settings.length}`,
    `${app._t("WAIFU.Storage.FlagsShort")} ${ignoreRules.flags.length}`,
    `@UUID ${ignoreRules.uuids.length}`
  ].join(" · ");

  return {
    ...baseContext,
    ...app._getBusyContext(),
    theme,
    accent,
    hasReport: Boolean(report),
    meta: report?.meta ?? {},
    entityAudit,
    updateUuidLabel: app._updateUuidLabel,
    appearanceOpen: app._appearanceOpen,
    isNightTheme: theme === "night",
    isParchmentTheme: theme === "parchment",
    accents: ACCENT_OPTIONS.map((id) => ({
      id,
      label: app._t(`WAIFU.Theme.${id[0].toUpperCase()}${id.slice(1)}`),
      active: id === accent
    })),
    summary,
    healthStateLabel: app._t(`WAIFU.Severity.${summary.healthStateBadge}`),
    stats,
    charts,
    extras,
    hasExtrasAlerts: Boolean(
      extras.chatBloated ||
        extras.staleCombatsCount > 0 ||
        extras.brokenMediaCount > 0 ||
        extras.unusedOptimizedCount > 0
    ),
    comparison,
    hasCustomComparison: Boolean(app._customComparison),
    totalIgnoredCount,
    ignoreSummaryLine,
    uuidsAutoCount,
    uuidsUnmatchedCount,
    uuidMissingPackCount: stats.uuidStats.byReason["missing-pack"] ?? 0,
    scenes,
    uuids,
    settings,
    flags,
    thresholds,
    inlineThresholds: editorSettings && {
      ...editorSettings,
      maxAssetMb: Math.max(1, Math.round(editorSettings.maxAssetBytes / (1024 * 1024))),
      maxSettingKb: Math.max(1, Math.round(editorSettings.maxSettingBytes / 1024)),
      maxFlagKb: Math.max(1, Math.round(editorSettings.maxFlagBytes / 1024))
    },
    worldLine: app._t("WAIFU.Header.WorldMeta", {
      world: game.world?.title ?? "World",
      system: game.system?.id ?? "",
      systemVersion: game.system?.version ?? ""
    }),
    modulesLine: app._t("WAIFU.Header.ModulesMeta", {
      active: activeModules,
      installed: installedModules
    }),
    scanLine: report
      ? app._t("WAIFU.Header.ScanMeta", {
          time: formatScanTimestamp(report.generatedAt, lang),
          duration: report.meta?.durationMs ?? 0
        })
      : app._t("WAIFU.Header.NeverScanned"),
    hasAnyFixable: summary.totalFixable > 0,
    drillPills,
    reportMode: app._reportMode,
    reportPreviewRevision: app._reportRevision,
    hasReportPreview: preview.hasReportPreview,
    isReportVisual: app._reportMode === "visual",
    isReportMarkdown: app._reportMode === "markdown",
    isReportJournal: app._reportMode === "journal",
    overviewCards,
    hubAutofixPreview,
    penaltyRows,
    domainMatrixRows,
    autofixQueue,
    autofixSelectedCount,
    autofixBackupFirst: app._autofixBackupFirst,
    drawerScene,
    filters: app._filters,
    sceneFilterChips: [
      { id: "all", label: app._t("WAIFU.Scenes.FilterAll") },
      { id: "heavy", label: app._t("WAIFU.Scenes.FilterHeavy") },
      { id: "png", label: app._t("WAIFU.Scenes.FilterPng") },
      { id: "geometry", label: app._t("WAIFU.Scenes.FilterGeometry") },
      { id: "missing", label: app._t("WAIFU.Scenes.FilterMissing") },
      ...(scenes.ignoredCount > 0
        ? [{ id: "ignored", label: `${app._t("WAIFU.Ignore.FilterChip")} (${scenes.ignoredCount})` }]
        : [])
    ].map((c) => ({ ...c, active: c.id === app._filters.scenesTag })),
    uuidFilterChips: [
      { id: "all", label: app._t("WAIFU.Uuids.FilterAll") },
      { id: "journal", label: app._t("WAIFU.Uuids.FilterJournals") },
      { id: "loreframe", label: app._t("WAIFU.Uuids.FilterLoreframe") },
      { id: "actor", label: app._t("WAIFU.Uuids.FilterActors") },
      { id: "other", label: app._t("WAIFU.Uuids.FilterOther") },
      { id: "matched", label: app._t("WAIFU.Uuids.FilterWithMatch") },
      ...(uuids.ignoredCount > 0
        ? [{ id: "ignored", label: `${app._t("WAIFU.Ignore.FilterChip")} (${uuids.ignoredCount})` }]
        : [])
    ].map((c) => ({ ...c, active: c.id === app._filters.uuidsTag })),
    storageFilterChips: [
      { id: "all", label: app._t("WAIFU.Storage.FilterAll") },
      { id: "orphaned", label: app._t("WAIFU.Storage.FilterOrphaned") },
      { id: "inactive", label: app._t("WAIFU.Storage.FilterInactive") },
      { id: "bloated", label: app._t("WAIFU.Storage.FilterBloated") },
      ...(storageIgnoredCount > 0
        ? [{ id: "ignored", label: `${app._t("WAIFU.Ignore.FilterChip")} (${storageIgnoredCount})` }]
        : [])
    ].map((c) => ({ ...c, active: c.id === app._filters.storageTag })),
    sceneRows,
    uuidRows,
    settingRows,
    flagGroupRows,
    sceneDistributionRows,
    recommendations,
    markdownPreview: preview.markdownPreview,
    visualReportHtml: preview.visualReportHtml,
    journalPreviewHtml: preview.journalPreviewHtml,
    statusMessage: app._statusMessage
  };
}
