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
      const key = 'nai_studio_update_notice_v2_32_9';
      if (!localStorage.getItem(key)) {
        const dialog = document.createElement('dialog');
        dialog.className = 'dialog';
        dialog.innerHTML = '<div class="dialog-inner"><div class="dialog-head"><h2>镜头台已更新 · v2.32.9</h2></div><p>生成图会按标签命名，手动填写的步数优先保留。人物库新增排序和多选，配方、散词及图片详情也更紧凑了。</p><div class="dialog-actions"><button class="primary" type="button">知道了</button></div></div>';
        document.body.append(dialog);
        dialog.querySelector('button').onclick = () => dialog.close();
        dialog.addEventListener('close', () => dialog.remove(), { once: true });
        dialog.showModal();
        localStorage.setItem(key, '1');
      }
    } catch {}
  } catch (error) {
    $('dbState').textContent = '本地档案不可用';
    setStatus('无法打开本地档案', 'err', error.message);
  }
})();
