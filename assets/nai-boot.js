'use strict';
/* Start only after every classic-script module and UI adapter has been loaded. */

(async () => {
  try {
    applyTheme(document.documentElement.dataset.theme || 'studio');
    NaiAdapters.init({ onChange: saveSettings, getPresets: apiPresets });
    renderApiPresets();
    loadSettings();
    updateWordForm();
    switchView('create');
    renderWords();
    renderCharacters();
    document.documentElement.dataset.stage = 'opening-db';
    await openDB();
    await initVibes();
    await initWorkbenchFeatures();
    document.documentElement.dataset.stage = 'migrating';
    await migrateLegacyData();
    document.documentElement.dataset.stage = 'refreshing';
    await refreshData();
    document.documentElement.dataset.stage = 'ready';
    $('dbState').textContent = '本地配方档案已就绪';
    try {
      const key = 'nai_studio_update_notice_v2_32_7';
      if (!localStorage.getItem(key)) {
        const dialog = document.createElement('dialog');
        dialog.className = 'dialog';
        dialog.innerHTML = '<div class="dialog-inner"><div class="dialog-head"><h2>镜头台已更新</h2></div><p>界面更加紧凑，自选备份可在原界面勾选。图库加载与单图预览也已优化。</p><div class="dialog-actions"><button class="primary" type="button">知道了</button></div></div>';
        document.body.append(dialog);
        dialog.querySelector('button').onclick = () => { try { localStorage.setItem(key, '1'); } catch {} dialog.close(); };
        dialog.addEventListener('close', () => { try { localStorage.setItem(key, '1'); } catch {} dialog.remove(); }, { once: true });
        dialog.showModal();
      }
    } catch {}
  } catch (error) {
    $('dbState').textContent = '本地档案不可用';
    setStatus('无法打开本地档案', 'err', error.message);
  }
})();
