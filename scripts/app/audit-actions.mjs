import {
  reconcileCleanedTokens,
  reconcileCleanedWalls,
  reconcileConvertedAssets,
  reconcileDeletedFlagGroups,
  reconcileDeletedFlagTarget,
  reconcileDeletedSettings,
  reconcileDisabledLightAnims,
  reconcileResolvedUuids
} from "../core/report-sync.mjs";
import {
  batchPatchUuidOccurrences,
  cleanupRedundantWalls,
  convertSceneAssetsToWebp,
  deleteFlagGroup,
  deleteWorldSettingsBatch,
  disableLightAnimations,
  downloadStorageBackup,
  parseBackupPayload,
  removeOrphanedTokens,
  restoreBackupPayload,
  snapshotWallsForBackup
} from "../foundry/auto-fixer.mjs";
import { canReplace } from "./audit-view-model.mjs";
import { yieldToUi } from "./base-app.mjs";

function reconcileFlagGroupResults(report, groupResults) {
  const fullGroupIds = [];
  for (const { group, removedUuids } of groupResults) {
    if (!removedUuids.length) continue;
    const totalTargets = group.targets?.length ?? 0;
    if (totalTargets > 0 && removedUuids.length >= totalTargets) {
      fullGroupIds.push(group.id);
    } else {
      for (const uuid of removedUuids) {
        reconcileDeletedFlagTarget(report, group.id, uuid);
      }
    }
  }
  if (fullGroupIds.length) {
    reconcileDeletedFlagGroups(report, fullGroupIds);
  }
}

export async function runWebpConversion(app, assets, onCommit) {
  let changedSlots = [];
  await app._runBusyTask(
    {
      label: app._t("WAIFU.Progress.ConvertingWebp"),
      detail: assets[0]?.src || "",
      initialPercent: 2,
      cancellable: true
    },
    async ({ signal, update }) => {
      const result = await convertSceneAssetsToWebp(assets, app._report.thresholds, {
        signal,
        onProgress: (info) => {
          const pct = info.total > 0 ? Math.round((info.current / info.total) * 100) : 0;
          update(
            pct,
            `${app._t("WAIFU.Progress.ConvertingWebp")} (${info.current}/${info.total})`,
            info.src || ""
          );
        }
      });
      changedSlots = result.changedSlots ?? [];
      if (result.convertedCount > 0) {
        ui.notifications.info(
          app._t("WAIFU.Notifications.WebpConverted", {
            count: result.convertedCount,
            saved: result.formattedSaved
          })
        );
      }
      if (result.skippedCount > 0) {
        ui.notifications.info(
          app._t("WAIFU.Notifications.WebpSkippedLarger", { count: result.skippedCount })
        );
      }
      if (result.aborted) {
        ui.notifications.info(app._t("WAIFU.Notifications.Cancelled"));
      }
      for (const fail of result.failures) {
        ui.notifications.warn(
          app._t("WAIFU.Notifications.WebpFailed", { src: fail.src, error: fail.error })
        );
      }
    }
  );
  if (changedSlots.length) {
    reconcileConvertedAssets(app._report, changedSlots);
    await onCommit();
  }
}

export async function runScenesWallCleanup(app, targets, mode, onCommit) {
  const isNear = mode === "near";
  const valid = targets.filter((sc) =>
    isNear ? sc.nearDuplicateWallIds?.length > 0 : sc.redundantWallIds?.length > 0
  );
  if (!valid.length) {
    ui.notifications.info(app._t("WAIFU.Notifications.NothingToFix"));
    return;
  }

  const getIds = (sc) => (isNear ? sc.nearDuplicateWallIds : sc.redundantWallIds);
  const total = valid.reduce((sum, s) => sum + getIds(s).length, 0);
  const sceneLabel = valid.length === 1 ? valid[0].name : `${valid.length} scenes`;
  const msgKey = isNear ? "WAIFU.Dialogs.ConfirmNearWalls" : "WAIFU.Dialogs.ConfirmDedupeWalls";

  const res = await app._confirmAction(
    app._t(msgKey, { count: total, scene: sceneLabel }),
    {
      withBackupOption: isNear,
      ...(valid.length > 1
        ? {
            previewLines: valid.map(
              (s) => `${s.name}: ${getIds(s).length} ${isNear ? "~dup walls" : "walls"}`
            )
          }
        : {})
    }
  );
  if (!res?.confirmed) return;

  if (res.backupFirst) {
    const deletedWalls = valid
      .map((sc) => snapshotWallsForBackup(sc.id, getIds(sc)))
      .filter(Boolean);
    downloadStorageBackup(app._report, { deletedWalls });
  }

  const stageLabel = app._t(isNear ? "WAIFU.Progress.CleaningNearWalls" : "WAIFU.Progress.CleaningWalls");
  const cleanedPairs = [];
  await app._runBusyTask(
    { label: stageLabel, detail: valid[0]?.name || "", initialPercent: 5, cancellable: true },
    async ({ signal, update }) => {
      for (let i = 0; i < valid.length; i++) {
        if (signal.aborted) break;
        const sc = valid[i];
        const wallIds = getIds(sc);
        update(
          Math.round(((i + 1) / valid.length) * 100),
          stageLabel,
          `${sc.name} · ${wallIds.length} (${i + 1}/${valid.length})`
        );
        await yieldToUi();
        const removed = await cleanupRedundantWalls(sc.id, wallIds);
        if (removed > 0) cleanedPairs.push({ sceneId: sc.id, wallIds });
        if (valid.length === 1) {
          ui.notifications.info(
            app._t("WAIFU.Notifications.WallsCleaned", { count: removed, scene: sc.name })
          );
        }
      }
    }
  );
  if (cleanedPairs.length) {
    reconcileCleanedWalls(app._report, cleanedPairs);
  }
  await onCommit();
}

export async function runScenesOrphanTokenCleanup(app, targets, onCommit) {
  const valid = targets.filter((sc) => sc.orphanedTokenIds?.length > 0);
  if (!valid.length) {
    ui.notifications.info(app._t("WAIFU.Notifications.NothingToFix"));
    return;
  }

  const total = valid.reduce((sum, s) => sum + s.orphanedTokenIds.length, 0);
  const sceneLabel = valid.length === 1 ? valid[0].name : `${valid.length} scenes`;
  const res = await app._confirmAction(
    app._t("WAIFU.Dialogs.ConfirmOrphanTokens", { count: total, scene: sceneLabel }),
    valid.length > 1
      ? { previewLines: valid.map((s) => `${s.name}: ${s.orphanedTokenIds.length} tokens`) }
      : {}
  );
  if (!res?.confirmed) return;

  const stageLabel = app._t("WAIFU.Progress.CleaningTokens");
  const cleanedPairs = [];
  await app._runBusyTask(
    { label: stageLabel, detail: valid[0]?.name || "", initialPercent: 5, cancellable: true },
    async ({ signal, update }) => {
      for (let i = 0; i < valid.length; i++) {
        if (signal.aborted) break;
        const sc = valid[i];
        update(
          Math.round(((i + 1) / valid.length) * 100),
          stageLabel,
          `${sc.name} · ${sc.orphanedTokenIds.length} (${i + 1}/${valid.length})`
        );
        await yieldToUi();
        const removed = await removeOrphanedTokens(sc.id, sc.orphanedTokenIds);
        if (removed > 0) cleanedPairs.push({ sceneId: sc.id, tokenIds: sc.orphanedTokenIds });
        if (valid.length === 1) {
          ui.notifications.info(
            app._t("WAIFU.Notifications.OrphanTokensCleaned", { count: removed, scene: sc.name })
          );
        }
      }
    }
  );
  if (cleanedPairs.length) {
    reconcileCleanedTokens(app._report, cleanedPairs);
  }
  await onCommit();
}

export async function runScenesDisableLightAnims(app, targets, onCommit) {
  const valid = targets.filter((sc) => sc.animatedLightIds?.length > 0);
  if (!valid.length) {
    ui.notifications.info(app._t("WAIFU.Notifications.NothingToFix"));
    return;
  }

  const total = valid.reduce((sum, s) => sum + s.animatedLightIds.length, 0);
  const sceneLabel = valid.length === 1 ? valid[0].name : `${valid.length} scenes`;
  const res = await app._confirmAction(
    app._t("WAIFU.Dialogs.ConfirmDisableLightAnims", { count: total, scene: sceneLabel }),
    valid.length > 1
      ? { previewLines: valid.map((s) => `${s.name}: ${s.animatedLightIds.length} lights`) }
      : {}
  );
  if (!res?.confirmed) return;

  const stageLabel = app._t("WAIFU.Progress.DisablingLightAnims");
  const clearedPairs = [];
  await app._runBusyTask(
    { label: stageLabel, detail: valid[0]?.name || "", initialPercent: 5, cancellable: true },
    async ({ signal, update }) => {
      for (let i = 0; i < valid.length; i++) {
        if (signal.aborted) break;
        const sc = valid[i];
        update(
          Math.round(((i + 1) / valid.length) * 100),
          stageLabel,
          `${sc.name} · ${sc.animatedLightIds.length} (${i + 1}/${valid.length})`
        );
        await yieldToUi();
        const updated = await disableLightAnimations(sc.id, sc.animatedLightIds);
        if (updated > 0) clearedPairs.push({ sceneId: sc.id, lightIds: sc.animatedLightIds });
        if (valid.length === 1) {
          ui.notifications.info(
            app._t("WAIFU.Notifications.LightAnimsCleared", { count: updated, scene: sc.name })
          );
        }
      }
    }
  );
  if (clearedPairs.length) {
    reconcileDisabledLightAnims(app._report, clearedPairs);
  }
  await onCommit();
}

export async function runUuidBatchPatch(
  app,
  operations,
  { fromSelection = false, singleMessageKey = null, onCommit } = {}
) {
  if (!operations?.length) return 0;
  const patchedIds = [];
  const stageLabel = app._t("WAIFU.Progress.PatchingUuids");

  const updated = await app._runBusyTask(
    {
      label: stageLabel,
      detail: `${operations[0].occurrence.rootDocName} · ${operations[0].occurrence.rawUuid}`,
      initialPercent: 5,
      cancellable: operations.length > 1
    },
    async ({ signal, update }) =>
      batchPatchUuidOccurrences(operations, {
        signal,
        onProgress: ({ current, total, occurrence }) => {
          const pct = total > 0 ? Math.round((current / total) * 100) : 100;
          update(pct, stageLabel, `${occurrence.rootDocName} · ${occurrence.rawUuid} (${current}/${total})`);
        },
        onPatched: (op) => patchedIds.push(op.occurrence.id)
      })
  );

  if (patchedIds.length) {
    reconcileResolvedUuids(app._report, patchedIds);
    if (fromSelection) {
      for (const id of patchedIds) app._selection.uuids.delete(id);
    }
  }

  if (patchedIds.length < operations.length) {
    ui.notifications.warn(
      app._t("WAIFU.Notifications.UuidSkipped", {
        count: operations.length - patchedIds.length
      })
    );
  }
  if (patchedIds.length > 0) {
    if (singleMessageKey && operations.length === 1 && updated > 0) {
      ui.notifications.info(
        app._t(singleMessageKey, { doc: operations[0].occurrence.targetDocName })
      );
    } else if (operations.length > 1) {
      ui.notifications.info(app._t("WAIFU.Notifications.UuidBatchReplaced", { count: updated }));
    }
    await onCommit();
  }
  return updated;
}

export async function runSettingsDeletion(app, items, confirmMessage, onCommit) {
  if (!items.length) return;
  const hasActiveOrCore = items.some(
    (item) => item.moduleState === "active" || item.moduleState === "core"
  );
  const fullMsg = hasActiveOrCore
    ? `${confirmMessage} ${app._t("WAIFU.Dialogs.ActiveModuleWarning")}`
    : confirmMessage;
  const res = await app._confirmAction(fullMsg, {
    withBackupOption: true,
    ...(items.length > 1
      ? { previewLines: items.map((s) => `${s.key} (${s.formattedSize} • ${s.statusLabel ?? s.status})`) }
      : {})
  });
  if (!res?.confirmed) return;
  if (res.backupFirst) downloadStorageBackup(app._report);

  const keys = items.map((item) => item.key);
  const stageLabel = app._t("WAIFU.Progress.DeletingSettings");
  const deletedKeys = [];
  await app._runBusyTask(
    {
      label: stageLabel,
      detail: keys[0] || "",
      initialPercent: 5,
      cancellable: items.length > 1
    },
    async ({ signal, update }) => {
      await deleteWorldSettingsBatch(keys, {
        signal,
        onProgress: ({ current, total, key }) => {
          const pct = total > 0 ? Math.round((current / total) * 100) : 100;
          update(pct, stageLabel, `${key} (${current}/${total})`);
        },
        onDeleted: (key) => deletedKeys.push(key)
      });
    }
  );

  if (deletedKeys.length) {
    reconcileDeletedSettings(app._report, deletedKeys);
  }
  if (items.length === 1 && deletedKeys.length === 1) {
    ui.notifications.info(app._t("WAIFU.Notifications.SettingDeleted", { key: deletedKeys[0] }));
  } else {
    ui.notifications.info(
      app._t("WAIFU.Notifications.SettingsBatchDeleted", { count: deletedKeys.length })
    );
  }
  await onCommit();
}

export async function runFlagGroupsDeletion(app, groups, confirmMessage, onCommit) {
  if (!groups.length) return;
  const hasActiveOrCore = groups.some(
    (grp) => grp.moduleState === "active" || grp.moduleState === "core"
  );
  const fullMsg = hasActiveOrCore
    ? `${confirmMessage} ${app._t("WAIFU.Dialogs.ActiveModuleWarning")}`
    : confirmMessage;
  const res = await app._confirmAction(fullMsg, {
    withBackupOption: true,
    ...(groups.length > 1
      ? { previewLines: groups.map((g) => `${g.namespace} (${g.docCount} docs • ${g.formattedSize})`) }
      : {})
  });
  if (!res?.confirmed) return;
  if (res.backupFirst) downloadStorageBackup(app._report);

  const stageLabel = app._t("WAIFU.Progress.DeletingFlags");
  const totalDocs = Math.max(1, groups.reduce((sum, g) => sum + (g.targets?.length || g.docCount || 1), 0));
  let processedDocs = 0;
  let totalRemoved = 0;
  const groupResults = [];

  await app._runBusyTask(
    {
      label: stageLabel,
      detail: groups[0]?.namespace || "",
      initialPercent: 5,
      cancellable: true
    },
    async ({ signal, update }) => {
      for (const grp of groups) {
        if (signal.aborted) break;
        const baseProcessed = processedDocs;
        const removedUuids = [];
        const removed = await deleteFlagGroup(grp, {
          signal,
          onProgress: ({ current, total, target }) => {
            const frac = Math.min(totalDocs, baseProcessed + current) / totalDocs;
            update(
              Math.round(frac * 100),
              stageLabel,
              `${grp.namespace} · ${target?.docName || target?.docUuid || ""} (${current}/${total})`
            );
          },
          onDeletedTarget: (target) => {
            if (target?.docUuid) removedUuids.push(target.docUuid);
          }
        });
        processedDocs += grp.targets?.length || grp.docCount || 1;
        totalRemoved += removed;
        groupResults.push({ group: grp, removedUuids });
      }
    }
  );

  reconcileFlagGroupResults(app._report, groupResults);
  ui.notifications.info(app._t("WAIFU.Notifications.FlagsDeleted", { count: totalRemoved }));
  await onCommit();
}

export async function runCleanupAllOrphans(app, onCommit) {
  const orphanSettings = app._report.settings.items.filter((s) => s.isOrphaned);
  const orphanGroups = app._report.flags.groups.filter((g) => g.isOrphaned);
  const totalCount = orphanSettings.length + app._report.flags.orphanedEntriesCount;
  if (!totalCount) {
    ui.notifications.info(app._t("WAIFU.Notifications.NothingToFix"));
    return;
  }

  const res = await app._confirmAction(
    app._t("WAIFU.Overview.ApplyOrphanCleanup", { count: totalCount }),
    { withBackupOption: true }
  );
  if (!res?.confirmed) return;
  if (res.backupFirst) downloadStorageBackup(app._report);

  const deletedSettingKeys = [];
  const groupResults = [];
  const totalFlagDocs = orphanGroups.reduce((sum, g) => sum + (g.targets?.length || g.docCount || 1), 0);
  const totalUnits = Math.max(1, orphanSettings.length + totalFlagDocs);
  let doneUnits = 0;

  await app._runBusyTask(
    {
      label: app._t("WAIFU.Progress.DeletingSettings"),
      detail: orphanSettings[0]?.key || orphanGroups[0]?.namespace || "",
      initialPercent: 5,
      cancellable: true
    },
    async ({ signal, update }) => {
      if (orphanSettings.length) {
        const keys = orphanSettings.map((s) => s.key);
        const deletedSettings = await deleteWorldSettingsBatch(keys, {
          signal,
          onProgress: ({ current, total, key }) => {
            const pct = Math.round(((doneUnits + current) / totalUnits) * 100);
            update(pct, app._t("WAIFU.Progress.DeletingSettings"), `${key} (${current}/${total})`);
          },
          onDeleted: (key) => deletedSettingKeys.push(key)
        });
        doneUnits += orphanSettings.length;
        ui.notifications.info(
          app._t("WAIFU.Notifications.SettingsBatchDeleted", { count: deletedSettings })
        );
      }
      if (orphanGroups.length && !signal.aborted) {
        let deletedFlags = 0;
        for (const grp of orphanGroups) {
          if (signal.aborted) break;
          const baseDone = doneUnits;
          const removedUuids = [];
          const removed = await deleteFlagGroup(grp, {
            signal,
            onProgress: ({ current, total, target }) => {
              const pct = Math.round(((baseDone + current) / totalUnits) * 100);
              update(pct, app._t("WAIFU.Progress.DeletingFlags"), `${grp.namespace} · ${target?.docName || ""} (${current}/${total})`);
            },
            onDeletedTarget: (target) => {
              if (target?.docUuid) removedUuids.push(target.docUuid);
            }
          });
          doneUnits += grp.targets?.length || grp.docCount || 1;
          deletedFlags += removed;
          groupResults.push({ group: grp, removedUuids });
        }
        ui.notifications.info(app._t("WAIFU.Notifications.FlagsDeleted", { count: deletedFlags }));
      }
    }
  );
  if (deletedSettingKeys.length) reconcileDeletedSettings(app._report, deletedSettingKeys);
  reconcileFlagGroupResults(app._report, groupResults);
  await onCommit();
}

export async function runAutofixQueue(app, selectedIds, { title, withBackupOption, backupFirst, onCommit }) {
  const report = app._report;
  const minConfidence = Number(report.thresholds?.uuidMinAutoConfidence) || 1.0;
  const autoUuids = selectedIds.has("apply-exact-uuids")
    ? report.uuids.items.filter(
        (u) =>
          canReplace(u) &&
          u.bestCandidate &&
          (u.bestCandidate.confidence === "exact" ||
            (Number(u.bestCandidate.score) || 0) >= minConfidence)
      )
    : [];
  const webpAssets = selectedIds.has("convert-scene-webp") ? report.scenes.convertibleAssets : [];
  const wallScenes = selectedIds.has("dedupe-walls")
    ? report.scenes.items.filter((s) => s.redundantWallIds.length > 0)
    : [];
  const nearWallScenes = selectedIds.has("dedupe-near-walls")
    ? report.scenes.items.filter((s) => s.nearDuplicateWallIds?.length > 0)
    : [];
  const orphanTokenScenes = selectedIds.has("cleanup-orphaned-tokens")
    ? report.scenes.items.filter((s) => s.orphanedTokenIds?.length > 0)
    : [];
  const orphanSettings = selectedIds.has("cleanup-orphaned-storage")
    ? report.settings.items.filter((s) => s.isOrphaned)
    : [];
  const orphanFlagGroups = selectedIds.has("cleanup-orphaned-storage")
    ? report.flags.groups.filter((g) => g.isOrphaned)
    : [];

  const previewLines = [
    ...webpAssets.slice(0, 4).map((a) => `WebP: ${a.sceneName} -> ${a.src}`),
    ...wallScenes.slice(0, 3).map((s) => `Walls: ${s.name} (-${s.redundantWallIds.length})`),
    ...nearWallScenes.slice(0, 3).map((s) => `~Walls: ${s.name} (-${s.nearDuplicateWallIds.length})`),
    ...orphanTokenScenes.slice(0, 3).map((s) => `Tokens: ${s.name} (-${s.orphanedTokenIds.length})`),
    ...autoUuids.slice(0, 3).map((u) => `@UUID: ${u.rawUuid} -> ${u.bestCandidate.name}`),
    ...orphanSettings.slice(0, 3).map((s) => `Setting: ${s.key}`),
    ...orphanFlagGroups.slice(0, 3).map((g) => `Flags: ${g.namespace} (${g.docCount} docs)`)
  ];

  if (!previewLines.length) {
    ui.notifications.info(app._t("WAIFU.Notifications.NothingToFix"));
    return;
  }

  const res = await app._confirmAction(title, { withBackupOption, previewLines });
  if (!res?.confirmed) return;

  if (withBackupOption ? res.backupFirst : backupFirst) {
    const deletedWalls = [...new Set([...wallScenes, ...nearWallScenes])]
      .map((sc) =>
        snapshotWallsForBackup(sc.id, [
          ...(selectedIds.has("dedupe-walls") ? sc.redundantWallIds : []),
          ...(selectedIds.has("dedupe-near-walls") ? sc.nearDuplicateWallIds ?? [] : [])
        ])
      )
      .filter(Boolean);
    const sceneMedia = webpAssets.map((a) => ({
      sceneId: a.sceneId,
      slotType: a.slotType,
      levelId: a.levelId ?? null,
      tileId: a.tileId ?? null,
      oldSrc: a.src
    }));
    downloadStorageBackup(report, { deletedWalls, sceneMedia });
  }

  let convertedSlots = [];
  const cleanedWalls = [];
  const cleanedTokens = [];
  const patchedUuidIds = [];
  const deletedSettingKeys = [];
  const groupResults = [];

  const totalFlagDocs = orphanFlagGroups.reduce((sum, g) => sum + (g.targets?.length || g.docCount || 1), 0);
  const totalUnits = Math.max(
    1,
    webpAssets.length +
      wallScenes.length +
      nearWallScenes.length +
      orphanTokenScenes.length +
      autoUuids.length +
      orphanSettings.length +
      totalFlagDocs
  );
  let doneUnits = 0;

  await app._runBusyTask(
    {
      label: app._t("WAIFU.Progress.ApplyingAutofix"),
      detail: app._t("WAIFU.Progress.PreparingQueue"),
      initialPercent: 3,
      cancellable: true
    },
    async ({ signal, update }) => {
      if (webpAssets.length && !signal.aborted) {
        const baseDone = doneUnits;
        const webpRes = await convertSceneAssetsToWebp(webpAssets, report.thresholds, {
          signal,
          onProgress: (info) => {
            const pct = Math.round(((baseDone + info.current) / totalUnits) * 100);
            update(pct, app._t("WAIFU.Progress.ConvertingWebp"), `${info.src} (${info.current}/${info.total})`);
          }
        });
        convertedSlots = webpRes.changedSlots ?? [];
        doneUnits += webpAssets.length;
      }
      for (const sc of wallScenes) {
        if (signal.aborted) break;
        update(Math.round(((doneUnits + 1) / totalUnits) * 100), app._t("WAIFU.Progress.CleaningWalls"), `${sc.name} (-${sc.redundantWallIds.length})`);
        await yieldToUi();
        const removed = await cleanupRedundantWalls(sc.id, sc.redundantWallIds);
        if (removed > 0) cleanedWalls.push({ sceneId: sc.id, wallIds: sc.redundantWallIds });
        doneUnits += 1;
      }
      for (const sc of nearWallScenes) {
        if (signal.aborted) break;
        update(Math.round(((doneUnits + 1) / totalUnits) * 100), app._t("WAIFU.Progress.CleaningNearWalls"), `${sc.name} (-${sc.nearDuplicateWallIds.length})`);
        await yieldToUi();
        const removed = await cleanupRedundantWalls(sc.id, sc.nearDuplicateWallIds);
        if (removed > 0) cleanedWalls.push({ sceneId: sc.id, wallIds: sc.nearDuplicateWallIds });
        doneUnits += 1;
      }
      for (const sc of orphanTokenScenes) {
        if (signal.aborted) break;
        update(Math.round(((doneUnits + 1) / totalUnits) * 100), app._t("WAIFU.Progress.CleaningTokens"), `${sc.name} (-${sc.orphanedTokenIds.length})`);
        await yieldToUi();
        const removed = await removeOrphanedTokens(sc.id, sc.orphanedTokenIds);
        if (removed > 0) cleanedTokens.push({ sceneId: sc.id, tokenIds: sc.orphanedTokenIds });
        doneUnits += 1;
      }
      if (autoUuids.length && !signal.aborted) {
        const baseDone = doneUnits;
        await batchPatchUuidOccurrences(
          autoUuids.map((occurrence) => ({
            occurrence,
            action: {
              mode: "replace",
              newUuid: occurrence.bestCandidate.uuid,
              newLabel:
                app._updateUuidLabel && occurrence.reason !== "missing-anchor"
                  ? occurrence.bestCandidate.name
                  : undefined
            }
          })),
          {
            signal,
            onProgress: ({ current, total, occurrence }) => {
              const pct = Math.round(((baseDone + current) / totalUnits) * 100);
              update(pct, app._t("WAIFU.Progress.PatchingUuids"), `${occurrence.rootDocName} · ${occurrence.rawUuid} (${current}/${total})`);
            },
            onPatched: (op) => patchedUuidIds.push(op.occurrence.id)
          }
        );
        doneUnits += autoUuids.length;
      }
      if (orphanSettings.length && !signal.aborted) {
        const baseDone = doneUnits;
        const keys = orphanSettings.map((s) => s.key);
        await deleteWorldSettingsBatch(keys, {
          signal,
          onProgress: ({ current, total, key }) => {
            const pct = Math.round(((baseDone + current) / totalUnits) * 100);
            update(pct, app._t("WAIFU.Progress.DeletingSettings"), `${key} (${current}/${total})`);
          },
          onDeleted: (key) => deletedSettingKeys.push(key)
        });
        doneUnits += orphanSettings.length;
      }
      for (const grp of orphanFlagGroups) {
        if (signal.aborted) break;
        const baseDone = doneUnits;
        const removedUuids = [];
        await deleteFlagGroup(grp, {
          signal,
          onProgress: ({ current, total, target }) => {
            const pct = Math.round(((baseDone + current) / totalUnits) * 100);
            update(pct, app._t("WAIFU.Progress.DeletingFlags"), `${grp.namespace} · ${target?.docName || ""} (${current}/${total})`);
          },
          onDeletedTarget: (target) => {
            if (target?.docUuid) removedUuids.push(target.docUuid);
          }
        });
        doneUnits += grp.targets?.length || grp.docCount || 1;
        groupResults.push({ group: grp, removedUuids });
      }
      update(100, app._t("WAIFU.Progress.Finalizing"), "");
    }
  );

  if (convertedSlots.length) reconcileConvertedAssets(report, convertedSlots);
  if (cleanedWalls.length) reconcileCleanedWalls(report, cleanedWalls);
  if (cleanedTokens.length) reconcileCleanedTokens(report, cleanedTokens);
  if (patchedUuidIds.length) reconcileResolvedUuids(report, patchedUuidIds);
  if (deletedSettingKeys.length) reconcileDeletedSettings(report, deletedSettingKeys);
  reconcileFlagGroupResults(report, groupResults);
  await onCommit();
}

export async function runRestoreBackup(app) {
  const picked = await app._pickJsonFile();
  if (!picked?.text) return;

  let payload;
  try {
    payload = parseBackupPayload(picked.text);
  } catch (error) {
    ui.notifications.error(error?.message || "Invalid backup JSON");
    return;
  }

  const res = await app._confirmAction(
    app._t("WAIFU.Dialogs.ConfirmRestoreBackup", {
      settings: payload.settings.length,
      flags: payload.flagsMeta.length,
      scenes: payload.sceneMedia.length,
      walls: payload.deletedWalls.reduce((sum, e) => sum + (e.walls?.length ?? 0), 0)
    })
  );
  if (!res?.confirmed) return;

  const stageLabel = app._t("WAIFU.Progress.RestoringBackup");
  const result = await app._runBusyTask(
    {
      label: stageLabel,
      detail: picked.name || "",
      initialPercent: 5,
      cancellable: true
    },
    async ({ signal, update }) =>
      restoreBackupPayload(payload, {
        signal,
        onProgress: ({ current, total, detail }) => {
          const pct = total > 0 ? Math.round((current / total) * 100) : 100;
          update(pct, stageLabel, `${detail || ""} (${current}/${total})`);
        }
      })
  );
  ui.notifications.info(
    app._t("WAIFU.Notifications.BackupRestored", {
      settings: result.restoredSettings,
      flags: result.restoredFlags,
      scenes: result.restoredScenes,
      walls: result.restoredWalls
    })
  );
  for (const err of result.errors) {
    ui.notifications.warn(err);
  }
}
