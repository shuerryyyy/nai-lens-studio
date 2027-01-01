'use strict';

const Backup = (() => {
  let pendingBackupImport = null;


  /* Backup export, merge planning and transactional restore. Existing data formats are preserved. */

  function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  function deviceId() {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = makeId();
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  }

  function localDateString(value = new Date()) {
    const date = value instanceof Date ? value : new Date(value);
    const offset = date.getTimezoneOffset() * 60000;
    return new Date(date.getTime() - offset).toISOString().slice(0, 10);
  }

  function dateBounds(startDate, endDate) {
    if (!startDate || !endDate) throw new Error('请选择完整的开始和结束日期');
    const start = new Date(`${startDate}T00:00:00`).getTime();
    const end = new Date(`${endDate}T23:59:59.999`).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error('日期格式不正确');
    if (start > end) throw new Error('开始日期不能晚于结束日期');
    return { start, end };
  }

  function itemInDateRange(item, bounds) {
    return [item.createdAt, item.updatedAt, item.importedAt]
      .map(Number)
      .filter(Number.isFinite)
      .some(timestamp => timestamp >= bounds.start && timestamp <= bounds.end);
  }

  function artworkCharacterIds(item = {}) {
    const ids = Array.isArray(item.characterIds) ? item.characterIds : (item.characterId ? [item.characterId] : []);
    return [...new Set(ids.map(String).filter(Boolean))];
  }

  const BACKUP_DATA_TYPES = ['artworks', 'recipes', 'characters', 'words', 'vibes'];
  const BACKUP_TYPE_LABELS = { artworks: '图库', recipes: '配方', characters: '人物', words: '散词', vibes: 'Vibe' };

  let workspaceExport = null, exportChoice = null, importChoice = null, importOriginal = null, summaryRevision = 0;

  function selectedBackupTypes() {
    if (document.querySelector('[name=backupScope][value=custom]')?.checked) return new Set(BACKUP_DATA_TYPES.filter(type => exportChoice?.ids[type].size));
    return new Set([...document.querySelectorAll('[name="backupDataType"]:checked')].map(input => input.value));
  }

  async function backupSelection(scope = 'all', startDate = '', endDate = '', selectedTypes = new Set(BACKUP_DATA_TYPES), metadataOnly = false) {
    const types = selectedTypes instanceof Set ? selectedTypes : new Set(selectedTypes || []);
    if (!types.size) throw new Error('请至少选择一类要备份的数据');
    const allArtworks = types.has('artworks') ? await (metadataOnly ? StudioStorage.backupArtworkMetadata({ omitEncodings: true }) : StudioStorage.dbAll('artworks')) : [];
    if (!types.has('vibes')) for (const image of allArtworks) {
      image.vibes = [];
      delete image._backupEncodingSize;
    }
    const allRecipes = await StudioStorage.dbAll('recipes');
    const allWords = types.has('words') ? StudioStorage.readLocalLibrary(WORDS_KEY, 'word') : [];
    const allCharacters = types.has('characters') ? StudioStorage.readLocalLibrary(CHARACTERS_KEY, 'character') : [];
    const allVibes = types.has('vibes') ? await StudioStorage.dbAll('vibes') : [];
    const collections = (await StudioStorage.dbAll('collections')).filter(item => types.has(item.libraryType));
    if (scope !== 'all' || !$('includeTrash').checked) {
      for (const list of [allArtworks, allRecipes, allWords, allCharacters, allVibes, collections]) {
        for (let i = list.length - 1; i >= 0; i--) if (list[i].deletedAt) list.splice(i, 1);
      }
    }
    if (scope === 'custom') {
      return restrictBackup({ artworks: allArtworks, recipes: allRecipes, words: allWords, characters: allCharacters, vibes: allVibes, collections }, exportChoice.ids);
    }
    if (scope !== 'range') {
      return {
        artworks: types.has('artworks') ? allArtworks : [],
        recipes: types.has('recipes') ? allRecipes : [],
        words: types.has('words') ? allWords : [],
        characters: types.has('characters') ? allCharacters : [],
        vibes: allVibes, collections
      };
    }
    const bounds = dateBounds(startDate, endDate);
    const selectedArtworks = types.has('artworks') ? allArtworks.filter(item => itemInDateRange(item, bounds)) : [];
    const linkedRecipeIds = new Set(selectedArtworks.map(item => String(item.recipeId || '')).filter(Boolean));
    const selectedRecipes = types.has('recipes') ? allRecipes.filter(item => itemInDateRange(item, bounds) || linkedRecipeIds.has(String(item.id))) : [];
    const linkedCharacterIds = new Set(selectedArtworks.flatMap(artworkCharacterIds));
    for (const recipe of selectedRecipes) for (const row of recipe.characterRows || []) linkedCharacterIds.add(row.id);
    const linkedWordIds = new Set(selectedArtworks.flatMap(item => [String(item.sceneWordId || ''), ...(Array.isArray(item.wordSources) ? item.wordSources : []).filter(Boolean).map(source => String(source.wordId || '')), ...(Array.isArray(item.exampleWordIds) ? item.exampleWordIds.map(String) : [])]));
    const linkedVibeIds = new Set(selectedArtworks.flatMap(item => (item.vibes || []).map(entry => entry.id)));
    for (const recipe of allRecipes.filter(item => linkedRecipeIds.has(String(item.id)) || selectedRecipes.includes(item))) for (const item of recipe.defaultParams?.vibes || []) linkedVibeIds.add(item.id);
    for (const mix of allVibes.filter(item => item.type === 'bundle' && itemInDateRange(item,bounds))) for (const item of mix.items) linkedVibeIds.add(item.id);
    return {
      artworks: selectedArtworks,
      recipes: selectedRecipes,
      words: types.has('words') ? allWords.filter(item => itemInDateRange(item, bounds) || linkedWordIds.has(String(item.id))) : [],
      characters: types.has('characters') ? allCharacters.filter(item => itemInDateRange(item, bounds) || linkedCharacterIds.has(String(item.id))) : [],
      vibes: allVibes.filter(item => itemInDateRange(item,bounds) || linkedVibeIds.has(item.id)), collections
    };
  }

  function withTransferId(item, type, sourceDeviceId) {
    return { ...item, transferId: item.transferId || `${sourceDeviceId}:${type}:${item.id}` };
  }

  async function updateBackupSummary() {
    if (BackupExport.busy || BackupExport.pending) return;
    const scope = document.querySelector('[name="backupScope"]:checked')?.value || 'all';
    const types = selectedBackupTypes();
    const revision = ++summaryRevision;
    $('backupTypeTitle').closest('section').hidden = scope === 'custom';
    $('pickExport').setAttribute('aria-pressed', String(scope === 'custom'));
    $('includeTrash').parentElement.hidden = scope !== 'all';
    $('backupRange').hidden = scope !== 'range';
    $('backupStartDate').required = scope === 'range';
    $('backupEndDate').required = scope === 'range';
    $('backupSubmitBtn').disabled = !types.size;
    $('backupSummary').classList.toggle('is-warning', !types.size);
    try {
      if (scope === 'custom' && exportChoice) {
        const ids = exportChoice.ids;
        $('backupSummary').textContent = BACKUP_DATA_TYPES.filter(type => ids[type].size)
          .map(type => BACKUP_TYPE_LABELS[type] + ' ' + ids[type].size).join(' · ');
        return;
      }
      const selected = await backupSelection(scope, $('backupStartDate').value, $('backupEndDate').value, types, true);
      if (revision !== summaryRevision || BackupExport.busy || BackupExport.pending) return;
      $('backupSummary').textContent = `将备份 ${selected.artworks.length} 张图片、${selected.recipes.length} 份配方、${selected.characters.length} 个人物、${selected.words.length} 个词条和 ${selected.vibes.length} 份 Vibe 素材/组合`;
    } catch (error) {
      if (revision !== summaryRevision || BackupExport.busy || BackupExport.pending) return;
      $('backupSummary').textContent = error.message;
      $('backupSubmitBtn').disabled = true;
    }
  }

  $('includeTrash').onchange = updateBackupSummary;
  $('exportBtn').onclick = () => {
    $('includeTrash').checked = true;
    if (document.querySelector('[name=backupScope][value=custom]').checked) document.querySelector('[name=backupScope][value=all]').checked = true;
    exportChoice = null;
    const today = localDateString();
    if (!$('backupStartDate').value) $('backupStartDate').value = today;
    if (!$('backupEndDate').value) $('backupEndDate').value = today;
    updateBackupSummary();
    showDialog('backupDialog');
  };

  document.querySelectorAll('[name="backupScope"]').forEach(input => input.addEventListener('change', updateBackupSummary));
  document.querySelectorAll('[name="backupDataType"]').forEach(input => input.addEventListener('change', updateBackupSummary));
  $('backupStartDate').addEventListener('change', updateBackupSummary);
  $('backupEndDate').addEventListener('change', updateBackupSummary);

  $('importBtn').onclick = () => $('importFile').click();
  async function blobFingerprint(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (crypto.subtle) {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      return [...digest].map(value => value.toString(16).padStart(2, '0')).join('');
    }
    let hash = 2166136261;
    bytes.forEach(value => { hash ^= value; hash = Math.imul(hash, 16777619); });
    return `fnv-${bytes.length}-${(hash >>> 0).toString(16)}`;
  }

  const restoredVolumes = new Map();
  function volumeProgress(part, record = false) {
    if (!part || part.total <= 1) return '';
    const key = JSON.stringify([part.id, part.total]);
    const seen = restoredVolumes.get(key) || new Set();
    if (record) {
      seen.add(part.index);
      restoredVolumes.set(key, seen);
    }
    const missing = [];
    for (let i = 1; i <= part.total && missing.length < 6; i++) if (!seen.has(i)) missing.push(i);
    if (!missing.length) return '。本次已导入全部 ' + part.total + ' 份';
    return '。本次尚缺第 ' + missing.join('、') + (part.total - seen.size > missing.length ? '…' : '') + ' 份';
  }

  function showRestorePreview(data, plan) {
    pendingBackupImport = data;
    $('pickImport').textContent = importChoice ? '修改自选内容' : '自选导入';
    $('restoreRecipeLinks').checked = false;
    $('restoreRecipeLinksOption').hidden = !plan.stats.artworkRecipeLinkCount;
    $('restoreRecipeLinksLabel').textContent = `按备份恢复 ${plan.stats.artworkRecipeLinkCount} 张已有图片的配方归属（会移动图片）`;
    $('restorePreviewStats').innerHTML = [
      ['新增', plan.stats.added], ['更新/补全', plan.stats.merged], ['跳过重复', plan.stats.skipped]
    ].map(([label, count]) => `<div class="restore-stat"><b>${count}</b><span>${label}</span></div>`).join('');
    $('restorePreviewDetail').textContent = `新增：${plan.stats.artworkCount} 张图片、${plan.stats.recipeCount} 份配方、${plan.stats.characterCount} 个人物、${plan.stats.wordCount} 个词条。更新/补全：图片 ${plan.stats.artworkMerged}、配方 ${plan.stats.recipeMerged}、人物 ${plan.stats.characterMerged}、散词 ${plan.stats.wordMerged}。跳过重复：图片 ${plan.stats.artworkSkipped}、配方 ${plan.stats.recipeSkipped}、人物 ${plan.stats.characterSkipped}、散词 ${plan.stats.wordSkipped}${plan.stats.conflicts ? `。另有 ${plan.stats.conflicts} 个编号冲突会保留为新记录` : ''}`;
    showDialog('restorePreviewDialog');
    if (plan.wordPlan.merges.some(word => word.kind === 'scene' && SceneRoles.hasMarker(word.content))) {
      $('restorePreviewDetail').textContent += '。同一画面词会采用备份中较新的带人物标记的正文';
    }
    $('restorePreviewDetail').textContent += `。Vibe 素材/组合：${plan.stats.vibeCount || 0} 项。同一人物采用修改时间较新的版本；时间相同或缺失时保留本地内容`;
    if (plan.data.rolePlaceholders?.length) {
      $('restorePreviewDetail').textContent += '。新增 ' + plan.aliasAdditions.length + ' 条人物占位符规则，已有的同名占位符保留本机设置';
    }
    const removed = ['artworks','recipes','words','characters','vibeRecords','collections']
      .reduce((total, type) => total + plan.data[type].filter(row => row.deletedAt).length, 0);
    if (removed) $('restorePreviewDetail').textContent += '。含回收站资料 ' + removed + ' 项，已有资料保持本机删除状态。';
    const part = data.backupSet;
    if (Number.isSafeInteger(part?.index) && Number.isSafeInteger(part?.total) && part.index > 0 && part.index <= part.total && part.total > 1) $('restorePreviewDetail').textContent += `。这是第 ${part.index}/${part.total} 份备份${volumeProgress(part)}`;
  }

  $('cancelRestorePreview').onclick = () => { pendingBackupImport = null; closeDialog('restorePreviewDialog'); };
  $('restorePreviewDialog').addEventListener('close', () => {
    if (!$('restorePreviewDialog').open) pendingBackupImport = importOriginal = importChoice = null;
  });
  $('confirmRestorePreview').onclick = async () => {
    if (!pendingBackupImport) return;
    const part = importChoice ? null : pendingBackupImport.backupSet;
    const button = $('confirmRestorePreview');
    $('cancelRestorePreview').disabled = true;
    $('restorePreviewDialog').onkeydown = event => { if (event.key === 'Escape') event.preventDefault(); };
    $('pickImport').disabled = true;
    button.disabled = true;
    try {
      // Recompute against current data: another tab may have edited records while
      // the preview was open. Never apply a stale overwrite plan.
      const restored = await BackupRestore.restoreBackupData(pendingBackupImport, $('restoreRecipeLinks').checked);
      closeDialog('restorePreviewDialog');
      if (restored.refreshFailed) return toast('恢复已写入，但列表刷新失败，请重新打开页面核对资料。');
      const restoredLinks = restored.artworkRecipeLinksRestored ? `，已恢复 ${restored.artworkRecipeLinksRestored} 张已有图片的配方归属` : '';
      toast(`已新增 ${restored.artworkCount} 张图片、${restored.recipeCount} 份配方；更新/补全 ${restored.mergedCount} 项，跳过 ${restored.skippedCount} 项重复${restoredLinks}${volumeProgress(part,true)}`);
      pendingBackupImport = null;
    } catch (error) {
      toast(`恢复失败：${error.message}`);
    } finally {
      $('restorePreviewDialog').onkeydown = null;
      $('cancelRestorePreview').disabled = button.disabled = $('pickImport').disabled = false;
    }
  };

  // Replace complete image strings as they arrive. JSON.parse still validates all
  // delimiters and metadata, including legacy wrappers, before any write.
  async function readVolume(file, progress = () => {}) {
    const images = new Map(), token = makeId() + ':';
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const chunks = [];
    let pending = '', quoted = false, escape = false, key = false, value = false;
    const step = 512 * 1024;
    for (let offset = 0; offset < file.size; offset += step) {
      progress(offset, file.size);
      const text = decoder.decode(await file.slice(offset, offset + step).arrayBuffer(),
        { stream: offset + step < file.size });
      let start = 0;
      // Skip runs of ordinary base64 characters without scanning each byte in JS.
      const special = /["\\:,\[\]{}]/g;
      let match;
      while ((match = special.exec(text))) {
        const ch = match[0], i = match.index;
        if (escape) {
          escape = false;
          if (i === start) { start = i + 1; pending += ch; continue; }
        }
        if (quoted && ch === '\\') {
          pending += text.slice(start, i + 1);
          start = i + 1;
          escape = true;
          continue;
        }
        if (ch === '"') {
          if (!quoted) {
            chunks.push(pending + text.slice(start, i));
            pending = '"';
          } else {
            pending += text.slice(start, i + 1);
            if (value) {
              const id = token + images.size;
              images.set(id, await Generation.b64Blob(JSON.parse(pending)));
              pending = JSON.stringify(id);
            }
            key = pending === '"blob"';
            value = false;
            chunks.push(pending);
            pending = '';
          }
          quoted = !quoted;
          start = i + 1;
        } else if (!quoted) {
          value = key && ch === ':';
          key = false;
        }
      }
      pending += text.slice(start);
      if (start < text.length) escape = false;
    }
    progress(file.size, file.size);
    chunks.push(pending);
    return JSON.parse(chunks.join(''), (name, v) => name === 'blob' && images.has(v) ? images.get(v) : v);
  }

  let reading = false;
  $('importFile').onchange = async event => {
    const file = event.target.files[0];
    if (!file || reading) return;
    reading = true;
    const dialog = $('readProgress');
    showDialog(dialog.id);
    const check = () => {
      if (!dialog.open) throw new DOMException('已取消读取', 'AbortError');
    };
    try {
      const data = await readVolume(file, (bytes, total) => {
        check();
        $('readStatus').textContent = '读取备份 ' + Math.ceil(bytes / 1048576) + ' / ' + Math.ceil(total / 1048576) + ' MiB';
      });
      $('readStatus').textContent = '正在核对编号与图片…';
      toast('正在核对重复内容与图片……');
      const plan = await BackupRestore.analyzeBackupImport(data, false, check);
      check();
      closeDialog(dialog.id);
      importOriginal = null;
      importChoice = null;
      showRestorePreview(data, plan);
    } catch (error) {
      if (dialog.open) closeDialog(dialog.id);
      toast(error.name === 'AbortError' ? '已取消读取，资料未更改' : `恢复失败：${error.message}`);
    } finally {
      reading = false;
      if (dialog.open) closeDialog(dialog.id);
      event.target.value = '';
    }
  };

  // Custom transfers keep the user's explicit choices separate from shared image links.
  function restrictBackup(source, ids) {
    const selected = {}, folders = new Set();
    for (const type of BACKUP_DATA_TYPES) {
      selected[type] = source[type].filter(item => ids[type].has(String(item.id)));
      if (selected[type].length !== ids[type].size) throw new Error('所选资料已变化，请重新选择');
      for (const item of selected[type]) if (item.folderId) folders.add(type + ':' + item.folderId);
    }
    selected.collections = source.collections.filter(item => folders.has(item.libraryType + ':' + item.id));
    return selected;
  }

  function restrictArtworkLinks(image, ids) {
    if (!ids.recipes.has(String(image.recipeId))) image.recipeId = '';
    const people = artworkCharacterIds(image);
    if (Array.isArray(image.characterNames) && image.characterNames.length === people.length) {
      image.characterNames = image.characterNames.filter((_, i) => ids.characters.has(people[i]));
      image.characterName = image.characterNames[0] || '';
    }
    image.characterIds = people.filter(id => ids.characters.has(id));
    image.characterId = image.characterIds[0] || '';
    if (Array.isArray(image.characterRows)) image.characterRows = image.characterRows.map(row => ids.characters.has(row.id) ? row : { ...row, id: '', name: '' });
    if (!ids.words.has(String(image.sceneWordId))) delete image.sceneWordId;
    if (Array.isArray(image.exampleWordIds)) image.exampleWordIds = image.exampleWordIds.filter(id => ids.words.has(String(id)));
    if (Array.isArray(image.wordSources)) image.wordSources = image.wordSources.filter(source => source && ids.words.has(String(source.wordId)));
    if (Array.isArray(image.vibes)) image.vibes = image.vibes.filter(ref => ids.vibes.has(String(ref.id)));
  }

  // Trim only the transfer copies, after persisting the original transfer identities.
  function trimBackupLinks(selected, ids) {
    selected.artworks = selected.artworks.map(item => {
      const image = { ...item };
      restrictArtworkLinks(image, ids);
      return image;
    });
    selected.recipes = selected.recipes.map(item => {
      const recipe = { ...item };
      if (!ids.artworks.has(String(item.coverArtworkId))) recipe.coverArtworkId = null;
      if (Array.isArray(item.characterRows) && item.characterRows.some(row => row.id && !ids.characters.has(row.id))) {
        delete recipe.characterRows;
        delete recipe.roleBindings;
      }
      if (Array.isArray(item.defaultParams?.vibes)) {
        recipe.defaultParams = { ...item.defaultParams, vibes: item.defaultParams.vibes.filter(ref => ids.vibes.has(String(ref.id))) };
      }
      return recipe;
    });
  }

  function backupImageLinks(source) {
    const recipes = new Map(), characters = new Map(), vibes = new Map();
    const add = (map, id, image) => {
      if (!id) return;
      const key = String(id);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(image);
    };
    for (const [image, entries] of Gallery.galleryCharacterIndex(source.artworks, source.characters)) {
      add(recipes, image.recipeId, image);
      const people = new Set(artworkCharacterIds(image));
      for (const [key] of entries) if (key.startsWith('id:')) people.add(key.slice(3));
      for (const id of people) add(characters, id, image);
      for (const ref of Array.isArray(image.vibes) ? image.vibes : []) add(vibes, ref?.id, image);
    }
    return { recipes, characters, vibes, words: WordGallery.buildWordGalleryImages(source.artworks, Workbench.buildWordSourceIndex(source.words)) };
  }

  (() => {
    const previews = new Set();
    function releasePreviews() {
      for (const url of previews) URL.revokeObjectURL(url);
      previews.clear();
    }
    const dialog = $('backupPicker'), grid = $('pickGrid'), pageSize = 30;
    const tabs = ['recipes', 'characters', 'words', 'artworks', 'vibes'];
    let picker = null;
    function selection({ explicit, excluded, source, links } = picker) {
      const ids = Object.fromEntries(tabs.map(key => [key, new Set(explicit[key])]));
      const needed = new Set();
      for (const bundle of source.vibes) if (bundle.type === 'bundle' && ids.vibes.has(String(bundle.id))) {
        for (const ref of bundle.items) needed.add(String(ref.id));
      }
      for (const asset of source.vibes) if (needed.has(String(asset.id))) ids.vibes.add(String(asset.id));
      for (const type of Object.keys(links)) for (const id of ids[type]) {
        for (const image of links[type].get(id) || []) {
          const key = String(image.id);
          if (!excluded.has(key)) ids.artworks.add(key);
        }
      }
      return { ids, needed };
    }

    function setItem(item, checked, state = picker, type = state.type) {
      const { explicit, excluded } = state, id = String(item.id);
      if (type === 'artworks') {
        if (checked) excluded.delete(id);
        else excluded.add(id);
      }
      if (checked) explicit[type].add(id);
      else explicit[type].delete(id);
    }

    // Export uses the live library views. Only the import preview needs a separate grid.
    $('pickExport').onclick = () => {
      if (workspaceExport || BackupExport.pending || BackupExport.busy) return;
      const source = { artworks: Library.artworks, recipes: Library.recipes, characters: Characters.characters(), words: Words.words(), vibes: Vibes.records };
      const state = { source, links: backupImageLinks(source), explicit: Object.fromEntries(tabs.map(type => [type,new Set()])), excluded: new Set() };
      const only = $('exportOnly'), dock = $('generationDock'), button = $('generateBtn');
      const imageSelector = '[data-library-image],[data-image-id]';
      const priorView = document.querySelector('.view.active').id.slice(5);
      let { ids, needed } = selection(state);
      function includes(type, record) {
        return !only.checked || ids[type].has(String(record.id));
      }
      function redraw() {
        Recipes.renderRecipes();
        Characters.renderCharacters();
        Words.renderWords();
        Gallery.renderImageLibrary();
      }
      function refresh(changedType) {
        ({ ids, needed } = selection(state));
        const pictures = ids.artworks.size;
        const entries = tabs.reduce((sum, key) => sum + ids[key].size, 0) - pictures;
        $('exportCount').textContent = `已选 ${entries} 项 · ${pictures} 张图`;
        button.setAttribute('aria-disabled', String(!pictures && !entries));
        if (only.checked && changedType === 'artworks') {
          Gallery.renderImageLibrary();
          document.querySelectorAll('[data-image-id]').forEach(markImage);
        } else if (only.checked) redraw();
        else {
          document.querySelectorAll('.view .export-check input').forEach(syncCheck);
          document.querySelectorAll(imageSelector).forEach(markImage);
        }
        if (changedType === 'words' && !only.checked) updateWordResults();
        if ($('vibeDialog').open) $('vibeLibraryList').querySelectorAll('.export-check input').forEach(syncCheck);
      }
      function syncCheck(input) {
        const { type, id } = input.dataset;
        input.checked = ids[type].has(id);
        input.disabled = type === 'vibes' && needed.has(id);
      }
      function markRecord(node, type, record) {
        if (!record || record.virtual) return;
        const label = document.createElement('label');
        label.className = 'export-check';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.dataset.type = type;
        input.dataset.id = String(record.id);
        input.setAttribute('aria-label', '导出' + (record.name || BACKUP_TYPE_LABELS[type]));
        syncCheck(input);
        input.onchange = () => {
          setItem(record, input.checked, state, type);
          refresh(type);
        };
        label.append(input);
        node.append(label);
      }
      function markImage(node) {
        const id = node.dataset.libraryImage || node.dataset.imageId;
        node.setAttribute('aria-pressed', String(ids.artworks.has(id)));
        if (!node.querySelector('.export-image-check')) {
          const mark = document.createElement('span');
          mark.className = 'export-image-check';
          mark.setAttribute('aria-hidden', 'true');
          mark.innerHTML = icon('check');
          node.append(mark);
        }
      }
      function toggleImage(id) {
        setItem({id}, !ids.artworks.has(String(id)), state, 'artworks');
        refresh('artworks');
      }
      const wordResults = $('exportWordResults');
      function updateWordResults(results = Words.filteredWords()) {
        const active = !!results.length && results.every(item => ids.words.has(String(item.id)));
        wordResults.disabled = !results.length;
        wordResults.setAttribute('aria-pressed',String(active));
        const label = results.length ? (active ? '取消全选' : '全选') + '当前筛选的 ' + results.length + ' 个词条' : '没有匹配的词条';
        wordResults.setAttribute('aria-label',label);
        wordResults.dataset.flatTooltip = label;
      }
      function selectResults() {
        const type = $('view-library').classList.contains('active') ? 'artworks'
          : $('view-gallery').classList.contains('active') ? 'recipes' : $('characterPanel').hidden ? 'words' : 'characters';
        // Include all pages matched by gallery search, even when only the first 40 have mounted.
        // Search input renders with a debounce. Never use the previous list
        // of checkboxes for a tap immediately after typing a word query.
        const results = type === 'words' ? Words.filteredWords() : type === 'artworks' ? Gallery.filteredImages : Array.from(
          document.querySelectorAll(`.view.active .export-check input[data-type="${type}"]`), input => input.dataset);
        if (!results.length) return type === 'words' && updateWordResults(results);
        const check = results.some(item => !ids[type].has(String(item.id)));
        for (const item of results) setItem(item, check, state, type);
        refresh(type);
        if (type === 'words') toast((check ? '已选中' : '已取消选择') + '当前筛选的 ' + results.length + ' 个词条');
      }
      function download() {
        if (BackupExport.busy || $('backupDialog').open) return;
        if (!tabs.some(type => ids[type].size)) return toast('请先勾选要导出的内容');
        exportChoice = { ids };
        document.querySelector('[name=backupScope][value=custom]').checked = true;
        updateBackupSummary();
        showDialog('backupDialog');
        $('backupForm').requestSubmit();
      }
      function finish() {
        if (!workspaceExport) return;
        workspaceExport = null;
        exportChoice = null;
        document.body.classList.remove('select-export');
        $('exportTools').hidden = true;
        wordResults.onclick = $('exportCancel').onclick = $('exportAll').onclick = $('exportVibes').onclick = only.onchange = null;
        button.removeAttribute('aria-disabled');
        button.querySelector('use').setAttribute('href','#i-wand');
        dock.setAttribute('aria-label','生图队列');
        Generation.renderGenerationDock();
        document.querySelectorAll('.export-check,.export-image-check').forEach(node => node.remove());
        document.querySelectorAll(imageSelector).forEach(node => node.removeAttribute('aria-pressed'));
        if (only.checked) { only.checked = false; redraw(); }
        if (priorView === 'create') switchView('create');
      }
      closeDialog('backupDialog');
      if (SelectionTools.selectingImages) SelectionTools.setArtworkSelectionMode(false);
      SelectionTools.exitAuthorSelections();
      workspaceExport = { updateWordResults, markRecord, markImage, toggleImage, includes, download, finish };
      only.checked = false;
      only.onchange = redraw;
      wordResults.onclick = $('exportAll').onclick = selectResults;
      $('exportCancel').onclick = finish;
      $('exportVibes').hidden = !source.vibes.length;
      $('exportVibes').onclick = () => { Vibes.renderVibeLibrary(); showDialog('vibeDialog'); };
      $('exportTools').hidden = false;
      document.body.classList.add('select-export');
      dock.setAttribute('aria-label','导出所选内容');
      button.querySelector('use').setAttribute('href','#i-download');
      button.querySelector('span').textContent = '导出所选';
      button.querySelector('.dock-short').textContent = '导出';
      if (priorView === 'create') switchView('gallery');
      Recipes.renderRecipes();
      Words.renderWords();
      Characters.renderCharacters();
      refresh();
    };

    function updateChecks() {
      const { type, matches } = picker;
      const { ids, needed } = selection();
      const total = tabs.reduce((count, key) => count + ids[key].size, 0);
      for (const tab of $('pickTabs').children) {
        const key = tab.dataset.type, n = ids[key].size;
        tab.textContent = BACKUP_TYPE_LABELS[key] + (n ? ' ' + n : '');
        tab.setAttribute('aria-pressed', String(type === key));
      }
      for (const input of grid.querySelectorAll('input')) {
        const id = String(matches[input.dataset.index].id);
        input.checked = ids[type].has(id);
        input.disabled = type === 'vibes' && needed.has(id);
      }
      $('pickAll').disabled = !matches.length;
      $('pickAll').textContent = matches.length && matches.every(item => ids[type].has(String(item.id))) ? '取消全选' : '全选';
      $('pickCount').textContent = `已选 ${total - ids.artworks.size} 项 · ${ids.artworks.size} 张图片`;
      $('pickApply').disabled = !total;
    }

    function render(reset = false) {
      releasePreviews();
      const { type, source, links, folders } = picker;
      const query = $('pickSearch').value.trim().toLowerCase(), kind = $('pickKind').value;
      const selected = $('pickChecked').checked ? selection().ids[type] : null;
      $('pickKind').hidden = type !== 'words';
      const matches = picker.matches = source[type].filter(item => {
        if (selected && !selected.has(String(item.id))) return false;
        if (type === 'words' && kind && item.kind !== kind) return false;
        return !query || [item.name, item.title, item.content, item.fullPrompt, item.tags, item.author, item.category,
          item.artistPrompt, item.scenePrompt, item.characterPrompt, item.clothingPrompt, item.positivePrompt,
          item.negativePrompt, item.note, item.sourceUrl, folders.get(item.folderId)].join(' ').toLowerCase().includes(query);
      });
      const pages = Math.max(1, Math.ceil(matches.length / pageSize));
      picker.page = reset ? 0 : Math.min(picker.page, pages - 1);
      const first = picker.page * pageSize;
      $('pickPage').textContent = `${picker.page + 1} / ${pages} · ${matches.length} 项`;
      $('pickPrev').disabled = !first;
      $('pickNext').disabled = picker.page + 1 >= pages;
      const cards = document.createDocumentFragment();
      matches.slice(first, first + pageSize).forEach((item, i) => {
        const linked = links[type]?.get(String(item.id)) || [];
        const image = type === 'artworks' ? item : linked.find(pic => String(pic.id) === String(item.coverArtworkId)) || linked[0];
        const title = item.name || item.title || item.category || item.content || (type === 'artworks' ? '图片 ' + item.id : BACKUP_TYPE_LABELS[type]);
        const card = document.createElement('label');
        card.className = 'pick-card';
        card.innerHTML = '<div class="pick-cover"></div><input type="checkbox"><b></b><small></small>';
        const input = card.querySelector('input');
        input.dataset.index = first + i;
        input.setAttribute('aria-label', title);
        card.querySelector('b').textContent = title;
        card.title = title;
        card.querySelector('small').textContent = type === 'artworks' ? (Number.isFinite(new Date(item.createdAt).getTime()) ? localDateString(item.createdAt) : '') :
          (type === 'words' ? Words.kindName(item.kind) + ' · ' : '') + linked.length + ' 张';
        const cover = card.firstChild;
        const preview = type === 'vibes' ? item.thumbnail || item.image : image?.blob;
        if (preview instanceof Blob) {
          const img = new Image();
          img.src = URL.createObjectURL(preview);
          previews.add(img.src);
          img.alt = '';
          cover.append(img);
        } else if (preview && typeof preview === "string") {
          const img = new Image();
          img.loading = 'lazy';
          img.decoding = 'async';
          img.alt = '';
          img.src = /^data:image\/(png|jpeg|webp);base64,/i.test(preview) ? preview : 'data:image/png;base64,' + preview;
          cover.append(img);
        } else cover.textContent = String(item.content || item.fullPrompt || item.artistPrompt || title).slice(0, 90);
        cards.append(card);
      });
      grid.replaceChildren(cards);
      if (!matches.length) grid.textContent = '暂无匹配内容';
      $('pickPage').parentElement.hidden = pages === 1;
      grid.scrollTop = 0;
      updateChecks();
    }

    $('pickImport').onclick = () => {
      try {
        if (!importOriginal) {
          importOriginal = BackupRestore.normalizeBackupPayload(pendingBackupImport);
          importOriginal.vibes = importOriginal.vibeRecords.map(item => ({ ...item, id: item.id ?? makeId() }));
        }
        const source = importOriginal, previous = importChoice;
        for (const type of tabs) source[type].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        const explicit = Object.fromEntries(tabs.map(key => [key, new Set(source[key].map(item => String(item.id)).filter(id => previous?.explicit[key].has(id)))]));
        picker = { source, explicit, excluded: new Set(previous?.excluded), type: 'recipes',
          folders: new Map(source.collections.map(item => [item.id, item.name])), links: backupImageLinks(source) };
        $('pickChecked').checked = false;
        $('pickSearch').value = '';
        $('pickKind').replaceChildren(new Option('全部散词', ''), ...WORD_KINDS.filter(kind => source.words.some(item => item.kind === kind)).map(kind => new Option(Words.kindName(kind), kind)));
        render(true);
        showDialog('backupPicker');
      } catch (error) {
        releasePreviews();
          picker = null;
        $('restorePreviewDetail').textContent = error.message;
      }
    };
    for (const type of tabs) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.type = type;
      button.onclick = () => {
        picker.type = type;
        $('pickSearch').value = '';
        $('pickChecked').checked = false;
        render(true);
      };
      $('pickTabs').append(button);
    }
    $('pickSearch').oninput = $('pickKind').onchange = $('pickChecked').onchange = () => render(true);
    $('pickPrev').onclick = () => { picker.page--; render(); };
    $('pickNext').onclick = () => { picker.page++; render(); };
    grid.onchange = event => {
      const input = event.target;
      setItem(picker.matches[input.dataset.index], input.checked);
      if ($('pickChecked').checked) {
        const top = grid.scrollTop;
        render();
        grid.scrollTop = top;
      } else updateChecks();
    };
    $('pickAll').onclick = () => {
      const { type, matches } = picker;
      const { ids } = selection();
      const check = !matches.every(item => ids[type].has(String(item.id)));
      for (const item of matches) setItem(item, check);
      if ($('pickChecked').checked) render(true);
      else updateChecks();
    };
    $('pickApply').onclick = async () => {
      const current = picker;
      const choice = { ids: selection().ids, explicit: picker.explicit, excluded: picker.excluded };
      $('pickApply').disabled = true;
      try {
        const selected = restrictBackup(picker.source, choice.ids);
        trimBackupLinks(selected, choice.ids);
        const { vibes, ...libraries } = selected;
        const part = importOriginal.backupSet;
        const data = { ...libraries, vibeRecords: vibes, backupSet: part && { ...part, counts: undefined } };
        $('pickCount').textContent = '正在核对所选资料…';
        dialog.querySelector('.pick-tools').inert = grid.inert = $('pickTabs').inert = true;
        const plan = await BackupRestore.analyzeBackupImport(data);
        if (current !== picker || !dialog.open) return;
        importChoice = choice;
        showRestorePreview(data, plan);
        closeDialog('backupPicker');
      } catch (error) {
        if (current === picker) {
          updateChecks();
          $('pickCount').textContent = error.message;
        }
      } finally {
        if (current === picker) dialog.querySelector('.pick-tools').inert = grid.inert = $('pickTabs').inert = false;
      }
    };
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      releasePreviews();
      picker = null;
      dialog.querySelector('.pick-tools').inert = grid.inert = $('pickTabs').inert = false;
      grid.replaceChildren();
    });
  })();

  return Object.freeze({
    readVolume, get reading() { return reading; }, showRestorePreview, artworkCharacterIds, withTransferId, blobFingerprint,
    restrictArtworkLinks, blobToDataURL, BACKUP_DATA_TYPES, selectedBackupTypes,
    backupSelection, deviceId, trimBackupLinks, BACKUP_TYPE_LABELS, localDateString,
    get workspace() { return workspaceExport; },
    get selectedIds() { return exportChoice?.ids; },
  });
})();
