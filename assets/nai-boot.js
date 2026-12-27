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
  } catch (error) {
    $('dbState').textContent = '本地档案不可用';
    Generation.setStatus('无法打开本地档案', 'err', error.message);
  }
})();
