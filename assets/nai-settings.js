'use strict';

const Settings = (() => {
  // Connection presets, credential preferences and clear-data confirmation.
  function updateApiStatus() {
    const preset = apiPresets().find(item => item.id === $('apiPresetSelect')?.value);
    $('apiStatus').textContent = $('token').value
      ? (preset ? `${preset.name} · 已就绪` : 'Token 已填写')
      : (preset ? `${preset.name} · 缺少 Token` : '尚未配置 Token');
  }

  function apiPresets() {
    try {
      const list = JSON.parse(localStorage.getItem(API_PRESETS_KEY) || '[]');
      return Array.isArray(list) ? list.filter(item => item && typeof item === 'object' && typeof item.id === 'string' && typeof item.name === 'string') : [];
    } catch { return []; }
  }

  function saveApiPresets(list) {
    localStorage.setItem(API_PRESETS_KEY, JSON.stringify(list));
    renderApiPresets();
  }

  function renderApiPresets(selectedId = $('apiPresetSelect')?.value || '') {
    const select = $('apiPresetSelect');
    if (!select) return;
    const list = apiPresets();
    select.innerHTML = '<option value="">选择 API 预设</option>' + list.map(item => `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`).join('');
    if (list.some(item => item.id === selectedId)) select.value = selectedId;
    $('deleteApiPresetBtn').disabled = !select.value;
    updateApiStatus();
  }

  function applyApiPreset(preset) {
    if (!preset) return;
    $('rememberToken').checked = false;
    $('apiPresetName').value = preset.name || '';
    $('apiMode').value = preset.mode || 'proxy';
    $('endpoint').value = preset.endpoint || '';
    $('token').value = preset.token || '';
    $('presetSaveToken').checked = Boolean(preset.token);
    NaiAdapters.setSelected(preset.adapterId || '');
    $('deleteApiPresetBtn').disabled = false;
    updateApiStatus();
    Workbench.saveSettings();
    toast(`已切换到：${preset.name}`);
  }

  $('apiPresetSelect').addEventListener('change', () => {
    const preset = apiPresets().find(item => item.id === $('apiPresetSelect').value);
    if (preset) applyApiPreset(preset);
    else {
      $('apiPresetName').value = '';
      $('deleteApiPresetBtn').disabled = true;
      updateApiStatus();
    }
  });

  $('saveApiPresetBtn').onclick = () => {
    const name = $('apiPresetName').value.trim();
    const endpoint = $('endpoint').value.trim();
    if (!name) { toast('请先填写预设名称'); $('apiPresetName').focus(); return; }
    if (!endpoint) { toast('请先填写接口地址'); $('endpoint').focus(); return; }
    try { NaiAdapters.requireFor(endpoint, $('apiMode').value); } catch (error) { toast(error.message); return; }
    const list = apiPresets();
    const selectedId = $('apiPresetSelect').value;
    const existingIndex = list.findIndex(item => item.id === selectedId);
    const preset = {
      id: selectedId || makeId(), name, mode: $('apiMode').value, endpoint, adapterId: NaiAdapters.selectedId(),
      token: $('presetSaveToken').checked ? $('token').value.trim() : '', updatedAt: Date.now()
    };
    if (existingIndex >= 0) list.splice(existingIndex, 1, preset);
    else list.unshift(preset);
    try { saveApiPresets(list); } catch (error) { toast(`预设保存失败：${error.message}`); return; }
    $('apiPresetSelect').value = preset.id;
    $('deleteApiPresetBtn').disabled = false;
    updateApiStatus();
    toast(existingIndex >= 0 ? 'API 预设已更新' : 'API 预设已保存');
  };

  $('deleteApiPresetBtn').onclick = () => {
    const id = $('apiPresetSelect').value;
    const preset = apiPresets().find(item => item.id === id);
    if (!preset || !confirm(`删除 API 预设“${preset.name}”？`)) return;
    try { saveApiPresets(apiPresets().filter(item => item.id !== id)); }
    catch (error) { toast(`预设删除失败：${error.message}`); return; }
    $('apiPresetName').value = '';
    toast('API 预设已删除');
  };

  let clearingData = false;
  function canClearData() {
    if (clearingData) return false;
    if (Generation.active || Generation.waitingCount) {
      toast('请先等生成完成，或清空等待队列并停止当前任务');
      return false;
    }
    if (BackupRestore.restoring || BackupExport.busy) {
      toast('请等备份或恢复完成后再清除数据');
      return false;
    }
    return true;
  }
  $('diagnoseData').onclick = async () => {
    try {
      const issues = await StudioStorage.diagnose();
      const counts = new Map();
      for (const issue of issues) counts.set(issue, (counts.get(issue) || 0) + 1);
      alert(issues.length ? [...counts].map(([label, n]) => label + ' × ' + n).join('\n') + '\n仅检查，未修改资料。' : '检查完成，未发现编号或关联异常。');
    } catch { toast('检查未完成，请确认数据库可用。'); }
  };
  $('clearAllDataBtn').onclick = () => {
    if (!canClearData()) return;
    $('clearDataConfirm').value = '';
    $('clearDataBackupCheck').checked = false;
    $('confirmClearData').disabled = true;
    showDialog('clearDataDialog');
    setTimeout(() => $('clearDataConfirm').focus(), 50);
  };

  function updateClearDataButton() {
    $('confirmClearData').disabled = $('clearDataConfirm').value.trim() !== '清空全部' || !$('clearDataBackupCheck').checked;
  }

  $('clearDataConfirm').addEventListener('input', updateClearDataButton);
  $('clearDataBackupCheck').addEventListener('change', updateClearDataButton);
  $('confirmClearData').onclick = async () => {
    if ($('confirmClearData').disabled || !canClearData()) return;
    clearingData = true;
    const button = $('confirmClearData');
    button.disabled = true;
    button.textContent = '正在清除…';
    try {
      await new Promise((resolve, reject) => {
        const tx = StudioStorage.transaction(['artworks', 'recipes', 'vibes', 'collections'], 'readwrite');
        tx.oncomplete = resolve; tx.onabort = () => reject(tx.error || new Error('清除失败，数据库内容已保留')); tx.onerror = () => {};
        try { for (const name of ['artworks', 'recipes', 'vibes', 'collections']) tx.objectStore(name).clear(); }
        catch (error) { tx.abort(); reject(error); }
      });
      Folders.resetCollections();
      Object.keys(localStorage).filter(key => /^(nai_studio_|nai_folder_open_|nai_picker_(view|sort)_)/.test(key) || key === 'nai_vibe_expanded').forEach(key => localStorage.removeItem(key));
      closeDialog('clearDataDialog');
      toast('本机数据已全部清除');
      setTimeout(() => location.reload(), 500);
    } catch (error) {
      clearingData = false;
      toast(`清除失败：${error.message}`);
      button.textContent = '永久清除';
      updateClearDataButton();
    }
  };

  $('apiMode').onchange = () => {
    if ($('apiMode').value === 'official' && (!$('endpoint').value || $('endpoint').value.includes('/v1/'))) {
      $('endpoint').value = 'https://image.novelai.net/ai/generate-image';
    } else if ($('apiMode').value === 'proxy' && $('endpoint').value.includes('image.novelai.net/ai/generate-image')) {
      $('endpoint').value = 'https://你的站点域名/v1/images/generations';
    }
    Workbench.saveSettings();
  };

  $('rememberToken').addEventListener('change', () => {
    if ($('rememberToken').checked) StudioStorage.savePreference(TOKEN_KEY, $('token').value);
    else localStorage.removeItem(TOKEN_KEY);
  });
  $('token').addEventListener('input', () => {
    if ($('rememberToken').checked) StudioStorage.savePreference(TOKEN_KEY, $('token').value);
    updateApiStatus();
  });

  return Object.freeze({
    saveApiPresets, updateApiStatus, apiPresets, renderApiPresets,
    get clearing() { return clearingData; },
  });
})();
