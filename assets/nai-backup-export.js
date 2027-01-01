'use strict';

const BackupExport = (() => {
  /* Bounded JSON volumes; each volume carries its related records for independent restore. */

  const BACKUP_PART_BYTES = 300 * 1024 * 1024;
  const BACKUP_ARRAYS = ['artworks', 'recipes', 'words', 'characters', 'vibeRecords', 'collections'];
  let pendingBackupExport = null;
  let backupExportBusy = false;
  let backupExportRevision = 0;

  async function prepareBackupIdentities(selected, sourceDeviceId) {
    for (const recipe of selected.recipes) {
      if (recipe.transferId) continue;
      const updated = await StudioStorage.patchRecipe(recipe.id, current => {
        if (current.updatedAt !== recipe.updatedAt) throw new Error('备份期间配方被修改，请重新开始备份');
        return { transferId: Backup.withTransferId(current, 'recipe', sourceDeviceId).transferId };
      }, true);
      recipe.transferId = updated.transferId;
    }
    for (const [type, key] of [['words', WORDS_KEY], ['characters', CHARACTERS_KEY]]) {
      const ids = new Map();
      selected[type] = selected[type].map(record => {
        const exported = Backup.withTransferId(record, type === 'words' ? 'word' : 'character', sourceDeviceId);
        if (!record.transferId) ids.set(String(record.id), exported.transferId);
        return exported;
      });
      if (ids.size) StudioStorage.writeLocalLibrary(key, type === 'words' ? 'word' : 'character', StudioStorage.readLocalLibrary(key, type === "words" ? "word" : "character").map(record => ids.has(String(record.id)) ? { ...record, transferId: ids.get(String(record.id)) } : record), true);
    }
    selected.collections = selected.collections.map(record => Backup.withTransferId(record, 'collection', sourceDeviceId));
  }

  function planBackupVolumes(selected, targetBytes = BACKUP_PART_BYTES) {
    const libraries = { ...selected, vibeRecords: selected.vibes };
    const indexes = new Map(BACKUP_ARRAYS.map(type => [type, new Map(libraries[type].map(record => [String(record.id), record]))]));
    const sizes = new Map(), covered = new Set(), volumes = [];
    const key = (type, record) => `${type}:${record.id}`;
    const size = (type, record) => {
      const id = key(type, record);
      if (!sizes.has(id)) {
        const { _backupBlobSize, _backupEncodingSize, ...metadata } = record;
        const binaryBytes = type === 'artworks' ? 4 * Math.ceil((_backupBlobSize || 0) / 3) + (_backupEncodingSize || 0) + 128 : 0;
        sizes.set(id, new Blob([JSON.stringify(metadata)]).size + binaryBytes + 1);
      }
      return sizes.get(id);
    };
    const empty = () => ({ records: new Map(BACKUP_ARRAYS.map(type => [type, new Map()])), bytes: 2048 });
    let current = empty();
    for (const type of BACKUP_ARRAYS) for (const record of libraries[type]) {
      if (covered.has(key(type, record))) continue;
      const unit = empty();
      const add = (kind, item) => {
        if (!item || unit.records.get(kind).has(String(item.id))) return;
        unit.records.get(kind).set(String(item.id), item);
        const dependency = (library, id) => add(library, indexes.get(library).get(String(id || '')));
        if (item.folderId) dependency('collections', item.folderId);
        if (kind === 'recipes' && Array.isArray(item.characterRows))
          for (const row of item.characterRows) dependency('characters', row.id);
        if (kind === 'artworks') {
          dependency('recipes', item.recipeId);
          dependency('words', item.sceneWordId);
          Backup.artworkCharacterIds(item).forEach(id => dependency('characters', id));
          for (const source of Array.isArray(item.wordSources) ? item.wordSources : []) if (source) dependency('words', source.wordId);
          for (const id of Array.isArray(item.exampleWordIds) ? item.exampleWordIds : []) dependency('words', id);
        }
        const references = kind === 'recipes' ? item.defaultParams?.vibes : kind === 'artworks' ? item.vibes : kind === 'vibeRecords' && item.type === 'bundle' ? item.items : [];
        for (const reference of Array.isArray(references) ? references : []) dependency('vibeRecords', reference.id);
      };
      add(type, record);
      const extraBytes = () => BACKUP_ARRAYS.reduce((total, library) => total + [...unit.records.get(library).values()].filter(item => !current.records.get(library).has(String(item.id))).reduce((sum, item) => sum + size(library, item), 0), 0);
      let extra = extraBytes();
      // shortcut: keep one image and its dependencies intact; split binary records if a single group exceeds phone memory.
      if (current.bytes > 2048 && current.bytes + extra > targetBytes) {
        volumes.push(current); current = empty(); extra = extraBytes();
      }
      for (const library of BACKUP_ARRAYS) for (const item of unit.records.get(library).values()) {
        current.records.get(library).set(String(item.id), item);
        covered.add(key(library, item));
      }
      current.bytes += extra;
    }
    if (current.bytes > 2048 || !volumes.length) volumes.push(current);
    return volumes;
  }

  async function exportBackupRecord(type, record, state) {
    if (type === 'recipes' && Array.isArray(record.characterRows) &&
        (!state.types.has('characters') || state.customIds && record.characterRows.some(row => row.id && !state.customIds.characters.has(row.id)))) {
      record = { ...record };
      delete record.characterRows;
      delete record.roleBindings;
    }
    if (type === 'recipes' && !state.types.has('vibes') && record.defaultParams?.vibes) {
      return { ...record, defaultParams: { ...record.defaultParams, vibes: [] } };
    }
    if (type !== 'artworks') return record;
    const stored = await StudioStorage.dbGet('artworks', record.id);
    if (!stored || !(stored.blob instanceof Blob)) throw new Error('图片已不存在或无法读取，请重新开始备份');
    if (stored.updatedAt !== record.updatedAt || stored.deletedAt !== record.deletedAt || stored.blob.size !== record._backupBlobSize) throw new Error('备份期间图片被修改，请重新开始备份');
    const artwork = { ...Backup.withTransferId(stored, 'artwork', state.sourceDeviceId), contentHash: stored.contentHash || await Backup.blobFingerprint(stored.blob) };
    if (!stored.transferId || !stored.contentHash) {
      const updated = await StudioStorage.changeGalleryArtworks([record.id], current => {
        if (current.updatedAt !== record.updatedAt) throw new Error('备份期间图片被修改，请重新开始备份');
        return { transferId: artwork.transferId, contentHash: artwork.contentHash };
      }, { touch: false, includeTrash: true });
      if (!updated.length) throw new Error('备份期间图片被删除，请重新开始备份');
    }
    const { blob, ...exported } = artwork;
    // V3 stores the reference image itself in each archived encoding.
    if (!state.types.has('vibes')) exported.vibes = [];
    if (state.customIds) Backup.restrictArtworkLinks(exported, state.customIds);
    if (Array.isArray(exported.wordSources)) exported.wordSources = exported.wordSources.filter(Boolean).map(source => {
      const word = state.wordIndex.get(String(source.wordId));
      return word ? { ...source, author: word.author || '', sourceUrl: word.sourceUrl || '', name: word.name || '' } : source;
    });
    if (!state.types.has('recipes')) exported.recipeId = '';
    if (!state.types.has('words')) { exported.exampleWordIds = []; delete exported.sceneWordId; }
    if (!state.types.has('characters')) {
      exported.characterId = ''; exported.characterIds = [];
      if (Array.isArray(exported.characterRows)) exported.characterRows = exported.characterRows.map(row => ({ ...row, id: '' }));
    }
    return { ...exported, blob: await Backup.blobToDataURL(blob) };
  }

  async function serializeBackupVolume(state, volume, ensureActive) {
    const header = {
      app: 'NAI 镜头台', version: 9, exportedAt: state.exportedAt, scope: state.scope,
      includedTypes: Backup.BACKUP_DATA_TYPES.filter(type => state.types.has(type)),
      backupSet: { id: state.id, index: state.index + 1, total: state.volumes.length,
        counts: Object.fromEntries(BACKUP_ARRAYS.map(key => [key, volume.records.get(key).size])) }
    };
    // Global recognition rules belong to full word-library transfers only.
    if (state.types.has('words') && state.scope?.type === 'all') {
      const rules = SceneRoles.readAliases();
      if (!rules) throw new Error('无法读取人物占位符规则，原数据已保留');
      if (rules.length) header.rolePlaceholders = rules;
    }
    const pieces = [JSON.stringify(header).slice(0, -1)];
    let completed = 0;
    const total = BACKUP_ARRAYS.reduce((count, type) => count + volume.records.get(type).size, 0);
    for (const type of BACKUP_ARRAYS) {
      pieces.push(`,"${type}":[`);
      let first = true;
      for (const record of volume.records.get(type).values()) {
        ensureActive();
        if (!first) pieces.push(',');
        first = false;
        const item = await exportBackupRecord(type, record, state);
        if (type === 'artworks') {
          const { blob, ...metadata } = item;
          pieces.push(JSON.stringify(metadata).slice(0, -1), ',"blob":"', new Blob([blob]), '"}');
        } else pieces.push(new Blob([JSON.stringify(item)]));
        ensureActive();
        $('backupSummary').textContent = `正在准备第 ${state.index + 1}/${state.volumes.length} 份：${++completed}/${total} 项，预计 ${Math.ceil(volume.bytes / 1048576)} MiB。请保持页面打开。`;
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      pieces.push(']');
    }
    pieces.push('}');
    return new Blob(pieces, { type: 'application/json' });
  }

  // Keep only a compact signature. Generated transfer IDs and immutable blob
  // hashes may be populated by this export without changing user content.
  async function revisionOf(selected) {
    const parts = [];
    let batch = [], bytes = 0;
    async function flush() {
      if (batch.length) parts.push(await Backup.blobFingerprint(new Blob(batch)));
      bytes = 0;
      batch = [];
    }
    for (const type of ['artworks','recipes','words','characters','vibes','collections']) {
      for (const { transferId, contentHash, ...record } of selected[type]) {
        const json = JSON.stringify([type, record]);
        batch.push(json);
        bytes += json.length;
        if (bytes >= 1024 * 1024) await flush();
      }
    }
    await flush();
    return parts.join(':');
  }

  function resetBackupExport() {
    backupExportRevision++;
    pendingBackupExport = null;
    $('backupForm').querySelectorAll('input, #pickExport').forEach(input => { input.disabled = false; });
    $('backupSubmitBtn').innerHTML = `${icon('download')}下载备份`;
    $('backupSubmitBtn').disabled = backupExportBusy;
  }

  $('backupDialog').addEventListener('close', () => { if (!$('backupDialog').open) resetBackupExport(); });
  $('backupForm').onsubmit = async event => {
    event.preventDefault();
    if (backupExportBusy) return;
    backupExportBusy = true;
    const revision = backupExportRevision;
    const ensureActive = () => {
      if (revision !== backupExportRevision || !$('backupDialog').open) throw new DOMException('备份已取消', 'AbortError');
    };
    const button = $('backupSubmitBtn'); button.disabled = true; button.textContent = '正在准备…';
    $('backupForm').querySelectorAll('input, #pickExport').forEach(input => { input.disabled = true; });
    try {
      if (!pendingBackupExport) {
        $('backupSummary').textContent = '正在读取备份范围，图片将逐份处理…';
        const scope = document.querySelector('[name="backupScope"]:checked')?.value || 'all';
        const startDate = $('backupStartDate').value, endDate = $('backupEndDate').value, types = Backup.selectedBackupTypes();
        const selected = await Backup.backupSelection(scope, startDate, endDate, types, true);
        ensureActive();
        const revision = await revisionOf(selected);
        const verify = async () => {
          const latest = await Backup.backupSelection(scope, startDate, endDate, types, true);
          if (await revisionOf(latest) !== revision) throw new Error('资料已变化，请关闭并重新开始备份');
        };
        const sourceDeviceId = Backup.deviceId();
        await prepareBackupIdentities(selected, sourceDeviceId);
        ensureActive();
        const customIds = scope === 'custom' ? Backup.selectedIds : null;
        if (customIds) Backup.trimBackupLinks(selected, customIds);
        const typeLabel = types.size === Backup.BACKUP_DATA_TYPES.length ? '全部内容' : Backup.BACKUP_DATA_TYPES.filter(type => types.has(type)).map(type => Backup.BACKUP_TYPE_LABELS[type]).join('+');
        const rangeLabel = scope === 'range' ? `${startDate}至${endDate}` : `${customIds ? "自选" : "全部"}_${Backup.localDateString()}`;
        pendingBackupExport = {
          verify, id: makeId(), index: 0, sourceDeviceId, types, exportedAt: new Date().toISOString(),
          scope: scope === 'range' ? { type: 'range', startDate, endDate } : { type: scope }, customIds,
          wordIndex: new Map(Workbench.currentWordSourceIndex().map(entry => [String(entry.word.id), entry.word])),
          filename: `NAI镜头台备份_${Object.values(selected).some(list => list.some(row => row.deletedAt)) ? '含回收站_请用新版恢复_' : ''}${typeLabel}_${rangeLabel}`, volumes: planBackupVolumes(selected)
        };
      }
      const state = pendingBackupExport, volume = state.volumes[state.index];
      if (state.downloadUrl) { URL.revokeObjectURL(state.downloadUrl); state.downloadUrl = ''; }
      const blob = await serializeBackupVolume(state, volume, ensureActive);
      ensureActive();
      await state.verify();
      ensureActive();
      const suffix = state.volumes.length > 1 ? `_第${state.index + 1}份_共${state.volumes.length}份` : '';
      const url = URL.createObjectURL(blob), anchor = document.createElement('a');
      anchor.href = url; anchor.download = `${state.filename}${suffix}.json`; anchor.click();
      state.downloadUrl = url;
      // Browsers do not report download completion; keep the URL briefly for mobile saves.
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      state.index++;
      if (state.index === state.volumes.length) {
        closeDialog('backupDialog');
        if (state.customIds) Backup.workspace?.finish();
        toast(`已发起 ${state.volumes.length} 份备份下载，请确认文件均已保存。恢复时可逐份导入。`);
      } else {
        button.textContent = `下载下一份（${state.index + 1}/${state.volumes.length}）`;
        $('backupSummary').textContent = `已发起第 ${state.index}/${state.volumes.length} 份下载。确认文件已保存后，再下载下一份；恢复时逐份导入。${volume.bytes > BACKUP_PART_BYTES ? '本份含较大的单项素材，文件可能超过 300 MB。' : ''}`;
      }
    } catch (error) {
      if (error.name !== 'AbortError') {
        $('backupSummary').textContent = `备份失败：${error.message}。已下载的文件仍可恢复，原资料保留。`;
        button.textContent = pendingBackupExport ? `重试第 ${pendingBackupExport.index + 1} 份` : '重试备份';
        if (!pendingBackupExport) $('backupForm').querySelectorAll('input, #pickExport').forEach(input => { input.disabled = false; });
      }
    } finally {
      backupExportBusy = false;
      button.disabled = !Backup.selectedBackupTypes().size;
      if (!$('backupDialog').open) resetBackupExport();
    }
  };

  return Object.freeze({
    prepareBackupIdentities, planBackupVolumes, serializeBackupVolume, BACKUP_PART_BYTES,
    get busy() { return backupExportBusy; },
    get pending() { return Boolean(pendingBackupExport); },
  });
})();
