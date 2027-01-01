'use strict';

const SelectionTools = (() => {
  // Artwork and record selections across views. Keep all mutable sets private.
  let artworkSelectionMode = false;
  const selectedArtworkIds = new Set();

  function selectedArtworks() {
    return Library.artworks.filter(item => selectedArtworkIds.has(String(item.id)));
  }

  function selectionMark(item) {
    if (!artworkSelectionMode) return '';
    return `<span class="select-mark" aria-hidden="true">${icon('check')}</span>`;
  }

  function batchBarHTML(visibleIds = []) {
    if (!artworkSelectionMode) return '';
    const visible = visibleIds.map(String);
    const visibleSelected = visible.filter(id => selectedArtworkIds.has(id)).length;
    return `<div class="batch-bar"><span data-artwork-selection-count>已选择 ${selectedArtworkIds.size} 张</span><button class="secondary" data-batch-all type="button">${visible.length && visibleSelected === visible.length ? '取消全选' : '全选当前'}</button><button class="secondary" data-batch-share type="button" ${ImageDialog.downloading ? 'disabled' : ''}>下载 JPG 分享版</button><button class="secondary" data-batch-favorite type="button">收藏 / 取消</button><button class="secondary" data-batch-tag type="button">加标签</button><button class="secondary" data-batch-move type="button">更换配方</button><button class="secondary" data-batch-scene type="button">更换所属画面描述词</button><button class="danger-btn" data-batch-delete type="button">删除</button><button class="secondary" data-batch-cancel type="button">退出多选</button></div>`;
  }

  function setArtworkSelectionMode(enabled) {
    if (enabled) artworkSelectionMode = true;
    else resetArtworkSelection();
    Recipes.renderRecipes();
    Gallery.renderImageLibrary();
    Words.renderWords();
    Characters.renderCharacters();
  }

  function toggleArtworkSelection(id) {
    const key = String(id);
    if (selectedArtworkIds.has(key)) selectedArtworkIds.delete(key);
    else selectedArtworkIds.add(key);
    document.querySelectorAll(`[data-image-id="${key}"],[data-library-image="${key}"]`).forEach(button => button.classList.toggle('selected', selectedArtworkIds.has(key)));
    document.querySelectorAll('[data-artwork-selection-count]').forEach(span => { span.textContent = `已选择 ${selectedArtworkIds.size} 张`; });
  }

  async function batchFavoriteArtworks() {
    const items = selectedArtworks();
    if (!items.length) { toast('请先选择图片'); return; }
    const favorite = !items.every(item => item.favorite);
    const updated = await StudioStorage.changeGalleryArtworks(items.map(item => item.id), () => ({ favorite }));
    await Library.refreshData();
    toast(updated.length ? `已${favorite ? '收藏' : '取消收藏'} ${updated.length} 张图片` : '所选图片已不存在');
  }

  async function batchDeleteArtworks() {
    const items = selectedArtworks();
    if (!items.length) { toast('请先选择图片'); return; }
    if (!confirm(`移入回收站：选中的 ${items.length} 张图片？`)) return;
    const deleted = await StudioStorage.changeGalleryArtworks(items.map(item => item.id), null, { remove: true });
    resetArtworkSelection();
    await Library.refreshData();
    toast(`已删除 ${deleted.length} 张图片`);
  }

  function bindBatchBar(root, visibleIds) {
    const all = root.querySelector('[data-batch-all]');
    if (all) all.onclick = () => {
      const ids = visibleIds.map(String);
      const shouldSelect = !ids.length || ids.some(id => !selectedArtworkIds.has(id));
      ids.forEach(id => shouldSelect ? selectedArtworkIds.add(id) : selectedArtworkIds.delete(id));
      Recipes.renderRecipes();
      Gallery.renderImageLibrary();
      Words.renderWords();
      Characters.renderCharacters();
    };
    root.querySelector('[data-batch-favorite]')?.addEventListener('click', () => batchFavoriteArtworks().catch(error => toast(error.message)));
    root.querySelector('[data-batch-share]')?.addEventListener('click', ImageDialog.batchDownloadArtworkJpegs);
    root.querySelector('[data-batch-tag]')?.addEventListener('click', () => { $('batchTags').value = ''; showDialog('batchTagDialog'); });
    root.querySelector('[data-batch-move]')?.addEventListener('click', () => ImageDialog.openArtworkMove());
    root.querySelector('[data-batch-scene]')?.addEventListener('click', () => {
      const ids = selectedArtworks().map(item => item.id);
      if (!ids.length) return toast('请先选择图片');
      const scenes = Words.words().filter(word => word.kind === 'scene');
      if (!scenes.length) return toast('散词库还没有画面描述词');
      const select = $('moveSceneSelect');
      select.replaceChildren(...scenes.map(word => new Option(word.name, word.id)));
      select.selectedIndex = -1;
      $('moveSceneForm').onsubmit = async event => {
        event.preventDefault();
        const word = Words.words().find(word => word.kind === 'scene' && String(word.id) === select.value);
        if (!word) return toast('请选择有效的画面描述词');
        const submit = event.submitter;
        if (submit) submit.disabled = true;
        try {
          const updated = await StudioStorage.changeGalleryArtworks(ids, () => ({ sceneWordId: String(word.id) }));
          closeDialog('moveSceneDialog');
          await Library.refreshData();
          toast('已将 ' + updated.length + ' 张图片归入「' + word.name + '」');
        } catch (error) { toast(error.message); }
        finally { if (submit) submit.disabled = false; }
      };
      showDialog('moveSceneDialog');
    });
    root.querySelector('[data-batch-delete]')?.addEventListener('click', () => batchDeleteArtworks().catch(error => toast(error.message)));
    root.querySelector('[data-batch-cancel]')?.addEventListener('click', () => setArtworkSelectionMode(false));
  }

  const authorSelections = {
    recipes: { active: false, ids: new Set() },
    words: { active: false, ids: new Set() },
    characters: { active: false, ids: new Set() }
  };
  let pendingAuthorEdit = null;
  function authorSelectionRecords(type) { return type === 'recipes' ? Library.recipes : type === 'characters' ? Characters.characters() : Words.words(); }
  function setAuthorSelectionMode(type, active) {
    if (active) authorSelections[type].active = true;
    else resetAuthorSelection(type);
    if (type === 'recipes') Recipes.collapseRecipeInspector();
    if (type === 'characters') Characters.collapseCharacter();
    Folders.renderCollectionLibrary(type);
  }
  function toggleAuthorSelection(type, id) {
    const state = authorSelections[type], key = String(id);
    if (state.ids.has(key)) state.ids.delete(key); else state.ids.add(key);
    Folders.renderCollectionLibrary(type);
  }
  function renderAuthorSelection(type, visibleIds) {
    const state = authorSelections[type];
    if (state.ids.size) {
      const valid = new Set(authorSelectionRecords(type).map(item => String(item.id)));
      for (const id of state.ids) if (!valid.has(id)) state.ids.delete(id);
    }
    const prefix = { recipes: 'recipe', words: 'word', characters: 'character' }[type];
    const button = $(prefix + 'MultiSelectBtn');
    button.textContent = state.active ? '退出多选' : '多选';
    button.setAttribute('aria-pressed', String(state.active));
    button.onclick = () => setAuthorSelectionMode(type, !state.active);
    const host = $(type === 'characters' ? 'characterBatchBar' : prefix + 'AuthorBatchBar');
    host.hidden = !state.active;
    if (!state.active) { host.replaceChildren(); return; }
    const ids = visibleIds.map(String), all = ids.length > 0 && ids.every(id => state.ids.has(id));
    const disabled = state.ids.size ? '' : 'disabled';
    const countLabel = type === 'characters' ? `已选 ${state.ids.size} 人` : `已选择 ${state.ids.size} ${type === 'recipes' ? '份配方' : '个词条'}`;
    const actions = type === 'characters'
      ? `<button type="button" class="secondary" data-character-batch-use ${disabled}>放入创作台</button>
         <button type="button" class="secondary" data-character-batch-favorite ${disabled}>收藏或取消收藏</button>
         <button type="button" class="danger-btn" data-character-batch-delete ${disabled}>删除所选人物</button>`
      : `<button class="secondary" type="button" data-author-batch-edit ${disabled}>批量作者备注</button>${type === 'words' ? `<button class="secondary" type="button" data-words-action="category" ${disabled}>移动分类</button><button class="secondary" type="button" data-words-action="add" ${disabled}>加标签</button><button class="secondary" type="button" data-words-action="remove" ${disabled}>移除标签</button><button class="secondary" type="button" data-words-action="copy" ${disabled}>复制正文</button><button class="danger-btn" type="button" data-word-batch-delete ${disabled}>删除所选词条</button>` : `<button class="danger-btn" type="button" data-recipe-batch-delete ${disabled}>删除所选配方</button>`}`;
    host.innerHTML = `<div class="batch-bar"><span role="status">${countLabel}</span><button class="secondary" type="button" data-author-select-all ${ids.length ? '' : 'disabled'}>${all ? '取消全选当前' : '全选当前'}</button>${actions}<button class="secondary" type="button" data-author-selection-cancel>退出多选</button></div>`;
    host.querySelector('[data-author-select-all]').onclick = () => {
      for (const id of ids) if (all) state.ids.delete(id); else state.ids.add(id);
      Folders.renderCollectionLibrary(type);
    };
    if (type === 'characters') bindCharacterBatch(host, state.ids);
    else host.querySelector('[data-author-batch-edit]').onclick = () => openBatchAuthor(type);
    for (const button of host.querySelectorAll('[data-words-action]'))
      button.onclick = () => Words.batchWords(state.ids, button.dataset.wordsAction, button);
    host.querySelector('[data-word-batch-delete]')?.addEventListener('click', async () => {
      try { await batchDeleteWords(); } catch (error) { toast(`删除失败：${error.message}`); }
    });
    host.querySelector('[data-recipe-batch-delete]')?.addEventListener('click', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await Recipes.deleteRecipes(Library.recipes.filter(recipe => state.ids.has(String(recipe.id))));
      } catch (error) { toast(`删除失败：${error.message}`); }
      finally { button.disabled = false; }
    });
    host.querySelector('[data-author-selection-cancel]').onclick = () => setAuthorSelectionMode(type, false);
  }

  function bindCharacterBatch(host, ids) {
    host.querySelector('[data-character-batch-use]').onclick = () => {
      if (Picker.applyPickedCharacters([...ids], 'replace')) setAuthorSelectionMode('characters', false);
    };
    host.querySelector('[data-character-batch-favorite]').onclick = () => {
      const list = Characters.characters(), selected = list.filter(item => ids.has(item.id));
      if (!selected.length) return;
      const favorite = selected.some(item => !item.favorite);
      for (const item of selected) Object.assign(item, { favorite, updatedAt: Date.now() });
      try {
        Characters.saveCharacters(list);
        toast(`已${favorite ? '收藏' : '取消收藏'} ${selected.length} 个人物`);
      } catch (error) { toast(`保存失败：${error.message}`); }
    };
    host.querySelector('[data-character-batch-delete]').onclick = async () => {
      const list = Characters.characters(), remaining = list.filter(item => !ids.has(item.id));
      const count = list.length - remaining.length;
      if (!count || !confirm(`移入回收站：选中的 ${count} 个人物档案？已生成的图片会保留。`)) return;
      try {
        await StudioStorage.changeTrash('characters', [...ids], 'move');
        Characters.renderCharacters();
        SceneRoles.render();
        Gallery.renderImageLibrary();
        Workbench.updateActiveCharacterLabel();
        Workbench.saveSettings();
        setAuthorSelectionMode('characters', false);
        toast(`已删除 ${count} 个人物档案`);
      } catch (error) { toast(`删除失败：${error.message}`); }
    };
  }

  async function batchDeleteWords() {
    const list = Words.words(), ids = authorSelections.words.ids;
    const count = list.filter(item => ids.has(String(item.id))).length;
    if (!count) { toast('请先选择词条'); return; }
    if (!confirm(`移入回收站：选中的 ${count} 个词条？`)) return;
    try { await StudioStorage.changeTrash('words', [...ids], 'move'); Words.renderWords(); }
    catch (error) { return toast(`删除失败：${error.message}`); }
    setAuthorSelectionMode('words', false);
    toast(`已删除 ${count} 个词条`);
  }
  function openBatchAuthor(type) {
    const records = authorSelectionRecords(type).filter(item => authorSelections[type].ids.has(String(item.id)));
    if (!records.length) { toast('请先选择条目'); return; }
    pendingAuthorEdit = { type, ids: records.map(item => String(item.id)) };
    const authors = new Set(records.map(item => item.author || ''));
    $('batchAuthorInput').value = authors.size === 1 ? records[0].author || '' : '';
    $('batchAuthorSummary').textContent = `将统一修改 ${records.length} ${type === 'recipes' ? '份配方' : '个词条'}的作者备注。`;
    $('batchAuthorError').textContent = '';
    showDialog('batchAuthorDialog');
    $('batchAuthorInput').focus();
  }
  async function saveBatchAuthors(type, ids, author) {
    if (!['recipes', 'words'].includes(type)) throw new Error('不支持的资料库');
    author = String(author || '').trim();
    const selected = new Set(ids.map(String)), updatedAt = Date.now();
    let count = 0;
    if (type === 'words') {
      const list = Words.words().map(item => {
        if (!selected.has(String(item.id))) return item;
        count++;
        return { ...item, author, updatedAt };
      });
      if (!count) throw new Error('选中的词条已不存在，请重新选择');
      StudioStorage.writeLocalLibrary(WORDS_KEY, 'word', list);
      Words.renderWords();
    } else {
      await new Promise((resolve, reject) => {
        const tx = StudioStorage.transaction('recipes', 'readwrite'), store = tx.objectStore('recipes');
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || new Error('保存失败，所选配方保持原样'));
        tx.onerror = () => {};
        try {
          for (const id of selected) {
            const request = store.get(id);
            request.onsuccess = () => {
              if (!request.result || request.result.deletedAt) return;
              try { store.put({ ...request.result, author, updatedAt }); count++; }
              catch (error) { tx.abort(); reject(error); }
            };
          }
        } catch (error) { tx.abort(); reject(error); }
      });
      if (!count) throw new Error('选中的配方已不存在，请重新选择');
      await Library.refreshData();
    }
    return count;
  }
  $('batchAuthorDialog').addEventListener('close', () => { if (!$('batchAuthorDialog').open) pendingAuthorEdit = null; });
  $('batchAuthorForm').onsubmit = async event => {
    event.preventDefault();
    if (!pendingAuthorEdit || $('saveBatchAuthorBtn').disabled) return;
    const { type, ids } = pendingAuthorEdit, author = $('batchAuthorInput').value.trim();
    $('saveBatchAuthorBtn').disabled = true;
    $('batchAuthorError').textContent = '';
    try {
      const count = await saveBatchAuthors(type, ids, author);
      closeDialog('batchAuthorDialog');
      setAuthorSelectionMode(type, false);
      toast(`已${author ? '更新' : '清除'} ${count} ${type === 'recipes' ? '份配方' : '个词条'}的作者备注`);
    } catch (error) { $('batchAuthorError').textContent = `保存失败：${error.message}`; }
    finally { $('saveBatchAuthorBtn').disabled = false; }
  };

  function resetArtworkSelection() {
    artworkSelectionMode = false;
    selectedArtworkIds.clear();
  }

  function resetAuthorSelection(type) {
    authorSelections[type].active = false;
    authorSelections[type].ids.clear();
  }

  function exitAuthorSelections() {
    for (const type of Object.keys(authorSelections)) {
      if (authorSelections[type].active) setAuthorSelectionMode(type, false);
    }
  }

  function selecting(type) { return authorSelections[type].active; }
  function hasRecord(type, id) { return authorSelections[type].ids.has(String(id)); }
  function hasArtwork(id) { return selectedArtworkIds.has(String(id)); }

  return Object.freeze({
    selecting, hasRecord, hasArtwork, resetArtworkSelection, resetAuthorSelection,
    exitAuthorSelections, toggleArtworkSelection, renderAuthorSelection, selectionMark,
    toggleAuthorSelection, batchBarHTML, setArtworkSelectionMode, bindBatchBar,
    selectedArtworks,
    get selectingImages() { return artworkSelectionMode; },
  });
})();
