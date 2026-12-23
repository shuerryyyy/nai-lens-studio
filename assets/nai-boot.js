'use strict';

/* Start only after every classic-script module and UI adapter has been loaded. */

(async () => {
  try {
    applyTheme(document.documentElement.dataset.theme || 'studio');
    NaiAdapters.init({ onChange: Workbench.saveSettings, getPresets: Settings.apiPresets });
    Settings.renderApiPresets();
    Workbench.loadSettings();
    Words.updateWordForm();
    switchView('create');
    Words.renderWords();
    Characters.renderCharacters();
    document.documentElement.dataset.stage = 'opening-db';
    await StudioStorage.openDB();
    await Vibes.initVibes();
    await Folders.initWorkbenchFeatures();
    document.documentElement.dataset.stage = 'migrating';
    await Library.migrateLegacyData();
    document.documentElement.dataset.stage = 'refreshing';
    await Library.refreshData();
    StudioStorage.updateStorageStatus();
    if (document.documentElement.dataset.scriptFailure) {
      document.documentElement.dataset.stage = 'degraded';
      return;
    }
    document.documentElement.dataset.stage = 'ready';
    try {
      const key = 'nai_studio_update_notice_v2_32_11';
      if (!localStorage.getItem(key)) {
        const dialog = document.createElement('dialog');
        dialog.className = 'dialog';
        dialog.innerHTML = '<div class="dialog-inner"><div class="dialog-head"><h2>镜头台已更新 · v2.32.11</h2></div><p>小修复，备注：现在生成按钮长按可移动</p><div class="dialog-actions"><button class="primary" type="button">知道了</button></div></div>';
        document.body.append(dialog);
        dialog.querySelector('button').onclick = () => dialog.close();
        dialog.addEventListener('close', () => dialog.remove(), { once: true });
        dialog.showModal();
        localStorage.setItem(key, '1');
      }
    } catch {}
  } catch (error) {
    $('dbState').textContent = '本地档案不可用';
    Generation.setStatus('无法打开本地档案', 'err', error.message);
  }
})();
