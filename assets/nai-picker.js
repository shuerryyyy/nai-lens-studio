'use strict';

const Picker = (() => {
  // Prompt picker view state is private to this dialog.
  let pickerKind = '';
  const pickerViewStates = {};
  let pickerTargetId = '';
  let pickerItems = [];

  const pickerCharacterSelection = new Set();

  function pickerRecordInfo(record, libraryType) {
    return { recordId: record.id, libraryType, createdAt: Number(record.createdAt) || 0, updatedAt: Number(record.updatedAt) || 0, lastUsedAt: Number(record.lastUsedAt) || 0, manualOrder: Number(record.manualOrder) || 0 };
  }
  function sortPickerItems(items) {
    const mode = $('pickerSort').value;
    const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN') || String(a.id).localeCompare(String(b.id));
    const sorts = {
      favorite: (a, b) => Number(b.favorite) - Number(a.favorite) || byName(a, b),
      newest: (a, b) => b.createdAt - a.createdAt || byName(a, b),
      oldest: (a, b) => a.createdAt - b.createdAt || byName(a, b),
      name: byName,
      recent: (a, b) => b.lastUsedAt - a.lastUsedAt || byName(a, b),
      manual: (a, b) => a.manualOrder - b.manualOrder || byName(a, b)
    };
    return [...items].sort(sorts[mode] || sorts.favorite);
  }

  function initPickerTools() {
    const pickerTools = document.createElement('div'); pickerTools.className = 'picker-tools';
    $('pickerDialog').querySelector('.picker-search').before(pickerTools);
    pickerTools.append($('pickerDialog').querySelector('.picker-search'));
    const sort = document.createElement('select'); sort.id = 'pickerSort'; sort.setAttribute('aria-label', '库内容排序');
    for (const [value, label] of [['favorite','收藏优先'],['newest','最新创建'],['oldest','最早创建'],['name','名称排序'],['recent','最近使用'],['manual','手动顺序']]) sort.append(new Option(label, value));
    sort.onchange = () => { StudioStorage.savePreference(`nai_picker_sort_${pickerKind}`, sort.value); renderPickerList(); };
    const sortTool = document.createElement('span');
    sortTool.className = 'recipe-sort flat-tool';
    sortTool.innerHTML = icon('sort-down');
    sortTool.append(sort);
    const multi = quietTool('square-check-big', '多选人物');
    multi.id = 'pickerMultiSelectBtn';
    multi.onclick = () => setPickerMulti($('pickerMultiActions').hidden);
    pickerTools.append(sortTool, multi);
  }

  function updatePickerCharacterCount() {
    const count = pickerCharacterSelection.size;
    $('pickerSelectedCount').textContent = `已选 ${count} 人`;
    $('replaceCharactersBtn').disabled = $('appendCharactersBtn').disabled = !count;
  }

  function showFormChoices(list, multi) {
    if (pickerKind !== 'character') return;
    const entries = $('pickerList').querySelectorAll(multi ? '.picker-check' : '.picker-item');
    entries.forEach((entry,i) => {
      const item = list[i], person = item.person;
      if (!person.forms?.length) return;
      const info = entry.querySelector(multi ? 'span > span' : 'div > span');
      const title = entry.querySelector('b');
      const group = Looks.buttons(person,id=>{
        update(id);
        Characters.renderCharacters();
      });
      const input = multi && entry.querySelector('input');
      function update(id) {
        const form = Looks.formOf(person,id);
        title.textContent = person.name + ' · ' + (form?.name || '原设');
        const {roles} = SceneRoles.identity(person,form);
        info.textContent = [item.source.split(' · ')[0],...roles].join(' · ') + ' · ' + Looks.preferred(person,id).text;
      }
      update(Looks.selectedForm(person));
      if (multi) {
        entry.after(group);
        group.hidden = !input.checked;
        input.addEventListener('change',()=>{ group.hidden = !input.checked; });
      } else {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'look-toggle';
        toggle.append(title,info);
        entry.firstElementChild.prepend(toggle);
        group.hidden = true;
        toggle.setAttribute('aria-expanded','false');
        toggle.onclick = () => {
          group.hidden = !group.hidden;
          toggle.setAttribute('aria-expanded',String(!group.hidden));
        };
        entry.append(group);
      }
    });
  }

  function renderPickerList() {
    updateSortIcon($('pickerSort'));
    const query = $('pickerSearch').value.trim().toLowerCase();
    const singleRow = pickerKind === 'character' && typeof pickerTargetId === 'object';
    const list = sortPickerItems(pickerItems.filter(item => !query || item.search.includes(query)));
    if (!$('pickerMultiActions').hidden) {
      $('pickerList').innerHTML = list.map(item => `<label class="picker-check"><input type="checkbox" value="${escapeHTML(item.id)}" ${pickerCharacterSelection.has(item.id) ? 'checked' : ''}><span><b>${escapeHTML(item.name)}</b><span>${escapeHTML(item.source)} · ${escapeHTML(item.value)}</span></span></label>`).join('') || '<div class="empty">没有匹配的人物</div>';
      $('pickerList').querySelectorAll('input').forEach(input => input.onchange = () => {
        if (input.checked) pickerCharacterSelection.add(input.value);
        else pickerCharacterSelection.delete(input.value);
        updatePickerCharacterCount();
      });
      showFormChoices(list,true);
      updatePickerCharacterCount();
      return;
    }
    $('pickerList').innerHTML = list.length ? list.map(item => `<div class="picker-item"><div><b>${escapeHTML(item.name)}</b><span>${escapeHTML(item.source)} · ${escapeHTML(item.value)}</span>${item.favorite ? '<span class="picker-badge">已收藏</span>' : ''}</div><div class="picker-actions"><button class="secondary" data-picker-mode="replace" data-picker-id="${escapeHTML(item.id)}" type="button">${singleRow ? '选择' : '替换'}</button><button ${singleRow ? 'hidden' : ''} class="secondary" data-picker-mode="append" data-picker-id="${escapeHTML(item.id)}" type="button">追加</button></div></div>`).join('') : '<div class="empty"><div><b>没有匹配的内容</b><span>可以搜索名称、正文、分类、标签、备注或来源。</span></div></div>';
    showFormChoices(list,false);
    $('pickerList').querySelectorAll('[data-picker-id]').forEach(button => button.onclick = () => {
      const item = pickerItems.find(value => value.id === button.dataset.pickerId);
      if (!item) return;
      if (pickerKind === 'character') {
        applyPickedCharacters([item.id], button.dataset.pickerMode, singleRow ? pickerTargetId : null);
        return;
      }
      Folders.recordLibraryUse(item.libraryType, item.recordId);
      const target = $(pickerTargetId);
      const previous = pickerTargetId === 'negativePrompt' ? Workbench.baseNegativePrompt() : target.value.trim();
      if (pickerTargetId === 'negativePrompt') Workbench.resetCharacterSuffix();
      target.value = button.dataset.pickerMode === 'append' && previous ? `${previous}, ${item.value}` : item.value;
      Workbench.trackWordSource(item.libraryType === 'words' ? Words.words().find(word => String(word.id) === String(item.recordId)) : null, pickerTargetId, item.value, button.dataset.pickerMode === 'append');
      if (pickerTargetId === 'artistPrompt') Workbench.syncArtistRecipe(item.libraryType === 'recipes' ? item.recordId : '');
      if (pickerKind === 'scene') setAutoSceneTag(item.name);
      if (Workbench.WORD_PROMPT_FIELDS.includes(pickerTargetId)) {
        const source = item.libraryType === 'recipes'
          ? Library.recipes.find(record => String(record.id) === String(item.recordId))
          : Words.words().find(record => String(record.id) === String(item.recordId));
        Workbench.resetSeedForSource(source);
      }
      Workbench.saveSettings();
      closeDialog('pickerDialog');
      toast(button.dataset.pickerMode === 'append' ? '已追加到输入框' : '已替换输入框内容');
    });
  }

  function applyPickedCharacters(ids, mode, target = null) {
    const append = mode === 'append';
    const existing = append ? SceneRoles.snapshot().characterRows : [];
    const people = new Map(Characters.characters().map(person => [person.id,person]));
    const added = ids.filter(id => {
      const person = people.get(id);
      return !person || !existing.some(row => row.id === id && (row.formId || '') === Looks.selectedForm(person));
    });
    if (!added.length) return toast('所选人物形态已在使用中');
    const chosen = added.map(id => people.get(id));
    if (chosen.some(person => !person || !Looks.preferred(person).text)) return toast('人物资料已变化，请重新打开人物选择');
    Folders.recordLibraryUse('characters', added);
    SceneRoles.pick(chosen, append, target);
    closeDialog('pickerDialog');
    toast(`已${append ? '追加' : '替换'} ${added.length} 个人物`);
    return true;
  }

  function setPickerMulti(active) {
    pickerCharacterSelection.clear();
    $('pickerMultiActions').hidden = !active;
    const multi = $('pickerMultiSelectBtn');
    multi.setAttribute('aria-pressed', String(active));
    multi.dataset.flatTooltip = active ? '退出多选' : '多选人物';
    multi.setAttribute('aria-label', multi.dataset.flatTooltip);
    renderPickerList();
  }

  $('replaceCharactersBtn').onclick = () => applyPickedCharacters([...pickerCharacterSelection], 'replace');
  $('appendCharactersBtn').onclick = () => applyPickedCharacters([...pickerCharacterSelection], 'append');

  function rememberPickerView() {
    const state = {
      search: $('pickerSearch').value,
      scrollTop: $('pickerList').scrollTop,
      dialogScrollTop: $('pickerDialog').scrollTop
    };
    pickerViewStates[pickerKind] = state;
    try { localStorage.setItem(`nai_picker_view_${pickerKind}`, JSON.stringify(state)); } catch { /* Browsing can continue without persistent preferences. */ }
  }
  $('pickerDialog').addEventListener('cancel', rememberPickerView);

  function openPicker(kind, targetId = `${kind}Prompt`) {
    if ($('pickerDialog').open) rememberPickerView();
    if (!pickerViewStates[kind]) {
      try { pickerViewStates[kind] = JSON.parse(localStorage.getItem(`nai_picker_view_${kind}`)); } catch { /* Ignore invalid browsing preferences. */ }
    }
    const viewState = pickerViewStates[kind] || {};
    pickerKind = kind;
    $('pickerSort').value = localStorage.getItem(`nai_picker_sort_${kind}`) || 'favorite';
    pickerTargetId = targetId;
    $('pickerSearch').value = typeof viewState.search === 'string' ? viewState.search : '';
    const fieldName = { scene: '画面描述词', clothing: '服装', character: '人物提示词', artist: '画师串', positive: '正面词', negative: '负面词' }[kind];
    $('pickerTitle').textContent = `选择${fieldName}`;
    $('pickerHelp').textContent = typeof targetId === 'object' ? '' : '“替换”会清空当前字段，“追加”会接在后面。';
    if (kind === 'character') {
      const active = new Set(Workbench.selectedCharacterIds());
      pickerItems = Characters.characters().filter(character => Characters.characterPrompt(character) || character.forms?.length).map(character => ({
        person:character, ...pickerRecordInfo(character, 'characters'), source: [active.has(character.id) ? '当前使用' : '人物', ...(character.roles || [])].join(' · '),
        id: character.id, name: character.name, value: Characters.characterPrompt(character), favorite: Boolean(character.favorite),
        search: searchableText(character.name, character.forms?.map(f=>[f.name,f.text,f.roles]), Characters.characterPrompt(character), character.roles, character.tags, character.note, character.sourceUrl)
      }));
    } else {
      const wordsOnly = kind === 'positive' || kind === 'negative';
      const recipeItems = kind === 'scene' || wordsOnly ? [] : Library.recipes.map(recipe => ({
        ...pickerRecordInfo(recipe, 'recipes'),
        id: `recipe-${recipe.id}`, name: recipe.name, source: '配方档案', value: recipe[`${kind}Prompt`] || '', favorite: Boolean(recipe.favorite),
        search: searchableText(recipe.name, recipe[`${kind}Prompt`], recipe.tags, recipe.author, recipe.note, recipe.sourceUrl)
      }));
      const wordItems = Words.words().flatMap(word => {
        if (wordsOnly && word.kind !== kind) return [];
        const value = word.kind === kind ? word.content || '' : word.kind === 'bundle' ? Words.bundleData(word)[`${kind}Prompt`] || '' : '';
        if (!value) return [];
        return [{ ...pickerRecordInfo(word, 'words'), id: `${word.kind}-${word.id}`, name: word.name, source: word.kind === 'bundle' ? '整套配方' : '散词库', value, favorite: Boolean(word.favorite), search: searchableText(word.name, value, word.category, word.tags, word.author, word.note, word.sourceUrl) }];
      });
      pickerItems = [...recipeItems, ...wordItems].filter(item => item.value);
    }
    $('pickerMultiSelectBtn').hidden = kind !== 'character' || typeof targetId === 'object';
    setPickerMulti(false);
    showDialog('pickerDialog');
    requestAnimationFrame(() => {
      if (pickerKind !== kind || !$('pickerDialog').open) return;
      if (document.activeElement === $('pickerDialog')) $('pickerDialog').querySelector('[data-close-dialog]').focus({ preventScroll: true });
      $('pickerList').scrollTop = Number.isFinite(viewState.scrollTop) ? viewState.scrollTop : 0;
      $('pickerDialog').scrollTop = Number.isFinite(viewState.dialogScrollTop) ? viewState.dialogScrollTop : 0;
    });
  }

  $('pickerSearch').addEventListener('input', renderPickerList);

  document.querySelectorAll('[data-pick]').forEach(button => button.onclick = () => openPicker(button.dataset.pick));
  document.querySelectorAll('[data-recipe-pick]').forEach(button => button.onclick = () => openPicker(button.dataset.recipePick, `recipe${button.dataset.recipePick[0].toUpperCase()}${button.dataset.recipePick.slice(1)}`));

  return Object.freeze({
    openPicker, rememberPickerView, applyPickedCharacters, initPickerTools,
  });
})();
