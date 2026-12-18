import { MODULE_ID } from "../constants.mjs";
import { reconcileDeletedFlagTarget } from "../core/report-sync.mjs";
import { escapeHtml } from "../core/utils.mjs";
import { searchUuidCatalog } from "../core/uuid-audit.mjs";
import { deleteSingleDocumentFlag } from "../foundry/auto-fixer.mjs";
import {
  readIgnoreRules,
  readThresholdSettings,
  toggleIgnoreRule
} from "../foundry/world-audit-runner.mjs";
import { formatCandidateSource, readThresholdEdits } from "./audit-view-model.mjs";

export async function openModuleSettingsDialog(app) {
  const t = readThresholdSettings();
  const content = `
    <div class="waifu-settings-grid">
      <label class="waifu-settings-field">
        <span>${escapeHtml(app._t("WAIFU.Settings.MaxTextureResolution.Name"))}</span>
        <input type="number" name="maxTextureResolution" min="256" step="256" value="${t.maxTextureResolution}">
      </label>
      <label class="waifu-settings-field">
        <span>${escapeHtml(app._t("WAIFU.Settings.MaxMegapixels.Name"))}</span>
        <input type="number" name="maxMegapixels" min="1" step="1" value="${t.maxMegapixels}">
      </label>
      <label class="waifu-settings-field">
        <span>${escapeHtml(app._t("WAIFU.Settings.MaxAssetBytes.Name"))} (MB)</span>
        <input type="number" name="maxAssetMb" min="1" step="1" value="${Math.round(t.maxAssetBytes / (1024 * 1024))}">
      </label>
      <label class="waifu-settings-field">
        <span>${escapeHtml(app._t("WAIFU.Settings.MaxWalls.Name"))}</span>
        <input type="number" name="maxWalls" min="10" step="1" value="${t.maxWalls}">
      </label>
      <label class="waifu-settings-field">
        <span>${escapeHtml(app._t("WAIFU.Settings.MaxLights.Name"))}</span>
        <input type="number" name="maxLights" min="1" step="1" value="${t.maxLights}">
      </label>
      <label class="waifu-settings-field">
        <span>${escapeHtml(app._t("WAIFU.Settings.MaxAnimations.Name"))}</span>
        <input type="number" name="maxAnimations" min="1" step="1" value="${t.maxAnimations}">
      </label>
      <label class="waifu-settings-field">
        <span>${escapeHtml(app._t("WAIFU.Settings.NearDuplicateWallTolerance.Name"))}</span>
        <input type="number" name="nearDuplicateWallTolerance" min="0" max="10" step="1" value="${t.nearDuplicateWallTolerance}">
      </label>
      <label class="waifu-settings-field">
        <span>${escapeHtml(app._t("WAIFU.Settings.WebpQuality.Name"))}</span>
        <input type="number" name="webpQuality" min="0.5" max="1" step="0.05" value="${t.webpQuality}">
      </label>
      <label class="waifu-settings-field">
        <span>${escapeHtml(app._t("WAIFU.Settings.MaxSettingBytes.Name"))} (KB)</span>
        <input type="number" name="maxSettingKb" min="1" step="1" value="${Math.round(t.maxSettingBytes / 1024)}">
      </label>
      <label class="waifu-settings-field">
        <span>${escapeHtml(app._t("WAIFU.Settings.MaxFlagBytes.Name"))} (KB)</span>
        <input type="number" name="maxFlagKb" min="1" step="1" value="${Math.round(t.maxFlagBytes / 1024)}">
      </label>
      <label class="waifu-settings-field">
        <span>${escapeHtml(app._t("WAIFU.Settings.UuidMinAutoConfidence.Name"))}</span>
        <input type="number" name="uuidMinAutoConfidence" min="0.75" max="1" step="0.05" value="${t.uuidMinAutoConfidence}">
      </label>
      <label class="waifu-settings-field">
        <span>${escapeHtml(app._t("WAIFU.Settings.MaxChatMessages.Name"))}</span>
        <input type="number" name="maxChatMessages" min="100" step="100" value="${t.maxChatMessages}">
      </label>
      <label class="waifu-settings-field is-check">
        <input type="checkbox" name="downscaleOnConvert" ${t.downscaleOnConvert ? "checked" : ""}>
        <span>${escapeHtml(app._t("WAIFU.Settings.DownscaleOnConvert.Name"))}</span>
      </label>
      <label class="waifu-settings-field is-check">
        <input type="checkbox" name="skipLargerWebp" ${t.skipLargerWebp ? "checked" : ""}>
        <span>${escapeHtml(app._t("WAIFU.Settings.SkipLargerWebp.Name"))}</span>
      </label>
      <label class="waifu-settings-field is-check">
        <input type="checkbox" name="includeChatMessages" ${t.includeChatMessages ? "checked" : ""}>
        <span>${escapeHtml(app._t("WAIFU.Settings.IncludeChatMessages.Name"))}</span>
      </label>
    </div>
  `;

  const res = await app._openDialog({
    window: { title: app._t("WAIFU.Dialogs.ThresholdsTitle") },
    content,
    buttons: [
      {
        action: "save",
        label: app._t("WAIFU.Dialogs.BtnSaveAndAudit"),
        icon: "fa-solid fa-check",
        default: true,
        callback: (_ev, btn) => {
          const values = readThresholdEdits((name) => btn.form?.elements.namedItem(name));
          return { action: "save", values };
        }
      },
      {
        action: "foundry",
        label: app._t("WAIFU.Dialogs.BtnFoundrySettings"),
        icon: "fa-solid fa-sliders",
        callback: () => ({ action: "foundry" })
      },
      {
        action: "cancel",
        label: game.i18n.localize("Cancel"),
        callback: () => ({ action: "cancel" })
      }
    ],
    rejectClose: false
  });

  if (res?.action === "foundry") {
    game.settings.sheet.render(true);
    return;
  }
  if (res?.action === "save" && res.values) {
    for (const [k, v] of Object.entries(res.values)) {
      await game.settings.set(MODULE_ID, k, v);
    }
    await app.executeAudit();
  }
}

export async function openManualUuidPickerDialog(app, occurrence, catalog) {
  const initialQuery = occurrence.label || "";
  const content = `
    <div style="display:grid;gap:8px;">
      <div class="waifu-mono">${escapeHtml(occurrence.rawUuid)} (${escapeHtml(occurrence.targetDocType || app._t("WAIFU.Uuids.AnyTypeLabel"))})</div>
      <div class="waifu-toolbar">
        <input type="search" data-manual-search value="${escapeHtml(initialQuery)}" placeholder="${escapeHtml(app._t("WAIFU.Uuids.ManualSearchPlaceholder"))}" style="flex:1 1 12rem;min-width:0;">
        <label class="waifu-check-pill"><input type="checkbox" data-manual-anytype> ${escapeHtml(app._t("WAIFU.Uuids.AnyTypeLabel"))}</label>
      </div>
      <div class="waifu-modal-list" data-manual-results></div>
    </div>
  `;

  let chosen = null;
  await app._openDialog({
    window: { title: app._t("WAIFU.Dialogs.ManualPickerTitle") },
    content,
    render: (event, dialog) => {
      const root = app._getDialogRoot(event, dialog);
      if (!root) return;
      const searchInput = root.querySelector("[data-manual-search]");
      const anyTypeBox = root.querySelector("[data-manual-anytype]");
      const resultsEl = root.querySelector("[data-manual-results]");
      if (!searchInput || !resultsEl) return;

      const refresh = () => {
        const docType = anyTypeBox?.checked ? null : occurrence.targetDocType;
        const items = searchUuidCatalog(searchInput.value, catalog, { docType, limit: 30 });
        resultsEl.innerHTML = items.length
          ? items
              .map(
                (item) =>
                  `<div class="waifu-modal-row">
                    <div class="waifu-cell-stack">
                      <strong>${escapeHtml(item.name)}</strong>
                      <span class="waifu-mono">${escapeHtml(item.docType)} • ${escapeHtml(formatCandidateSource(app, item))} • ${escapeHtml(item.uuid)}</span>
                    </div>
                    <button type="button" class="waifu-btn is-sm is-primary" data-pick-uuid="${escapeHtml(item.uuid)}" data-pick-name="${escapeHtml(item.name)}">${escapeHtml(app._t("WAIFU.Uuids.BtnApply"))}</button>
                  </div>`
              )
              .join("")
          : `<p class="waifu-empty">${escapeHtml(app._t("WAIFU.Uuids.NoCandidate"))}</p>`;
      };

      searchInput.addEventListener("input", refresh);
      anyTypeBox?.addEventListener("change", refresh);
      resultsEl.addEventListener("click", (ev) => {
        const btn = ev.target.closest("[data-pick-uuid]");
        if (!btn) return;
        chosen = { uuid: btn.dataset.pickUuid, name: btn.dataset.pickName };
        root.querySelector('button[data-action="cancel"]')?.click();
      });
      refresh();
    },
    buttons: [{ action: "cancel", label: game.i18n.localize("Close") }],
    rejectClose: false
  });
  return chosen;
}

export async function inspectSettingDialog(app, key) {
  const worldStorage = game.settings?.storage?.get?.("world");
  const items = worldStorage?.contents ?? [...(worldStorage?.values?.() ?? [])];
  const doc = items.find((i) => i.key === key);
  if (!doc) return;

  const fullJson = JSON.stringify(doc.value, null, 2);
  const truncatedNote =
    fullJson.length > 40_000
      ? `<p class="waifu-mono">${escapeHtml(app._t("WAIFU.Dialogs.TruncatedNote", { total: fullJson.length }))}</p>`
      : "";
  const actionRes = await app._openDialog({
    window: { title: `${app._t("WAIFU.Dialogs.InspectTitle")}: ${key}` },
    content: `${truncatedNote}<pre style="max-block-size: 360px; overflow: auto; user-select: text;">${escapeHtml(
      fullJson.slice(0, 40_000)
    )}</pre>`,
    buttons: [
      {
        action: "copy",
        label: app._t("WAIFU.Dialogs.BtnCopyJson"),
        icon: "fa-solid fa-copy",
        callback: () => "copy"
      },
      { action: "close", label: game.i18n.localize("Close"), default: true }
    ],
    rejectClose: false
  });
  if (actionRes === "copy") {
    await navigator.clipboard.writeText(fullJson);
    ui.notifications.info(app._t("WAIFU.Notifications.Copied"));
  }
}

export async function inspectFlagGroupDialog(app, group, onCommit) {
  const rowsHtml = group.targets
    .slice(0, 100)
    .map(
      (t) =>
        `<div class="waifu-modal-row" data-flag-row="${escapeHtml(t.docUuid)}">
          <div class="waifu-cell-stack">
            <strong>${escapeHtml(t.docName)} (${escapeHtml(t.formattedSize)})</strong>
            <span class="waifu-mono">${escapeHtml(t.docUuid)}</span>
          </div>
          <div class="waifu-row-actions">
            <button type="button" class="waifu-btn is-sm" data-flag-open="${escapeHtml(t.docUuid)}">${escapeHtml(app._t("WAIFU.Uuids.BtnOpen"))}</button>
            <button type="button" class="waifu-btn is-sm" data-flag-view="${escapeHtml(t.docUuid)}">JSON</button>
            <button type="button" class="waifu-btn is-sm is-danger" data-flag-del="${escapeHtml(t.docUuid)}">${escapeHtml(app._t("WAIFU.Storage.BtnDelete"))}</button>
          </div>
        </div>`
    )
    .join("");

  const deletedUuids = [];
  await app._openDialog({
    window: { title: `${app._t("WAIFU.Dialogs.InspectTitle")}: ${group.namespace}` },
    content: `<div class="waifu-modal-list" data-flag-inspector>${rowsHtml}</div>`,
    render: (event, dialog) => {
      const root = app._getDialogRoot(event, dialog);
      const list = root?.querySelector("[data-flag-inspector]");
      if (!list) return;
      list.addEventListener("click", async (ev) => {
        const openBtn = ev.target.closest("[data-flag-open]");
        if (openBtn) {
          const doc = await fromUuid(openBtn.dataset.flagOpen);
          doc?.sheet?.render(true);
          return;
        }
        const viewBtn = ev.target.closest("[data-flag-view]");
        if (viewBtn) {
          const doc = await fromUuid(viewBtn.dataset.flagView);
          const payload = doc?.flags?.[group.namespace];
          const json = JSON.stringify(payload ?? {}, null, 2);
          await app._openDialog({
            window: { title: `${group.namespace} — ${doc?.name ?? viewBtn.dataset.flagView}` },
            content: `<pre style="max-block-size:340px;overflow:auto;user-select:text;">${escapeHtml(json.slice(0, 40_000))}</pre>`,
            buttons: [{ action: "close", label: game.i18n.localize("Close"), default: true }]
          });
          return;
        }
        const delBtn = ev.target.closest("[data-flag-del]");
        if (delBtn) {
          const uuid = delBtn.dataset.flagDel;
          const ok = await deleteSingleDocumentFlag(uuid, group.namespace);
          if (ok) {
            deletedUuids.push(uuid);
            delBtn.closest("[data-flag-row]")?.remove();
            ui.notifications.info(app._t("WAIFU.Notifications.FlagsDeleted", { count: 1 }));
          }
        }
      });
    },
    buttons: [{ action: "close", label: game.i18n.localize("Close"), default: true }],
    rejectClose: false
  });

  if (deletedUuids.length) {
    for (const uuid of deletedUuids) {
      reconcileDeletedFlagTarget(app._report, group.id, uuid);
    }
    await onCommit();
  }
}

export async function manageIgnoreRulesDialog(app, onReconcile, onCommit) {
  const rules = readIgnoreRules();
  const entries = [
    ...rules.scenes.map((id) => ({ category: "scenes", id, label: `Scene: ${id}` })),
    ...rules.settings.map((id) => ({ category: "settings", id, label: `Setting: ${id}` })),
    ...rules.flags.map((id) => ({ category: "flags", id, label: `Flags: ${id}` })),
    ...rules.uuids.map((id) => ({ category: "uuids", id, label: `@UUID: ${id}` }))
  ];
  if (!entries.length) {
    ui.notifications.info(app._t("WAIFU.Notifications.NothingToFix"));
    return;
  }

  const rowsHtml = entries
    .map(
      (e) =>
        `<div class="waifu-modal-row" data-ign-row>
          <span class="waifu-mono waifu-ellipsis">${escapeHtml(e.label)}</span>
          <button type="button" class="waifu-btn is-sm" data-unignore-cat="${escapeHtml(e.category)}" data-unignore-id="${escapeHtml(e.id)}">${escapeHtml(app._t("WAIFU.Ignore.Unignore"))}</button>
        </div>`
    )
    .join("");

  const unignored = [];
  await app._openDialog({
    window: { title: app._t("WAIFU.Ignore.ManageTitle") },
    content: `<div class="waifu-modal-list" data-ignore-manager>${rowsHtml}</div>`,
    render: (event, dialog) => {
      const root = app._getDialogRoot(event, dialog);
      const list = root?.querySelector("[data-ignore-manager]");
      list?.addEventListener("click", async (ev) => {
        const btn = ev.target.closest("[data-unignore-cat]");
        if (!btn) return;
        const cat = btn.dataset.unignoreCat;
        const id = btn.dataset.unignoreId;
        await toggleIgnoreRule(cat, id);
        unignored.push({ cat, id });
        btn.closest("[data-ign-row]")?.remove();
      });
    },
    buttons: [{ action: "close", label: game.i18n.localize("Close"), default: true }],
    rejectClose: false
  });

  if (unignored.length) {
    for (const entry of unignored) {
      onReconcile(entry.cat, entry.id, false);
    }
    await onCommit();
  }
}

export async function archiveChatDialog(app, total) {
  return app._openDialog({
    window: { title: app._t("WAIFU.Extras.BtnPruneChat") },
    content: `
      <div style="display:grid;gap:8px;">
        <p>${escapeHtml(app._t("WAIFU.Dialogs.ConfirmPruneChat", { total }))}</p>
        <label class="waifu-settings-field">
          <span>${escapeHtml(app._t("WAIFU.Dialogs.KeepMessagesLabel"))}</span>
          <input type="number" name="keepLast" min="0" max="${total}" value="${Math.min(100, total)}">
        </label>
        <label class="waifu-settings-field is-check">
          <input type="checkbox" name="exportFirst" checked>
          <span>${escapeHtml(app._t("WAIFU.Dialogs.ExportChatArchiveLabel"))}</span>
        </label>
      </div>
    `,
    buttons: [
      {
        action: "confirm",
        label: game.i18n.localize("Confirm"),
        icon: "fa-solid fa-check",
        default: true,
        callback: (_ev, btn) => {
          const raw = btn.form?.elements?.keepLast?.value;
          const parsed = raw === "" || raw === undefined ? 0 : Number(raw);
          return {
            confirmed: true,
            keepLast: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
            exportFirst: Boolean(btn.form?.elements?.exportFirst?.checked)
          };
        }
      },
      { action: "cancel", label: game.i18n.localize("Cancel"), callback: () => ({ confirmed: false }) }
    ],
    rejectClose: false
  });
}
