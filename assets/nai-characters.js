'use strict';

const Characters = (() => {
  // Character cards, editor and expanded card. Prompt links belong to Workbench.
  function characters() {
    return StudioStorage.libraryForDisplay(CHARACTERS_KEY, 'character');
  }

  function saveCharacters(list) {
    StudioStorage.writeLocalLibrary(CHARACTERS_KEY, 'character', list);
    renderCharacters();
    Workbench.updateActiveCharacterLabel();
    Gallery.renderImageLibrary();
  }

  const characterFieldLabels = {
    gender: '性别', hair: '头发', eyes: '眼睛', skin: '肤色', body: '体型',
    features: '标志特征', outfit: '固定着装', naturalAppearance: '自然语言外貌'
  };

  function characterPrompt(character) {
    if (!character) return '';
    if (character.fullPrompt?.trim()) return character.fullPrompt.trim();
    return Object.keys(characterFieldLabels).map(key => character[key]?.trim()).filter(Boolean).join(', ');
  }

  let looks = { forms: [], outfits: [] };
  function editLooks(person = {}) {
    looks = { forms: structuredClone(person.forms || []), outfits: structuredClone(person.outfits || []) };
    $('lookEditor').open = false;
    renderLooks();
  }

  function renderLooks() {
    const host = $('lookOptions');
    host.replaceChildren();
    for (const key of ['forms', 'outfits']) for (const item of looks[key]) {
      const form = key === 'forms', label = form ? '形态' : '服装';
      const group = document.createElement('div');
      group.className = 'field';
      group.innerHTML = '<b></b><input required><textarea></textarea><div class="archive-actions"><button type="button" class="secondary">复制方案</button><button type="button" class="danger-btn">删除方案</button></div>';
      const name = group.querySelector('input'), text = group.querySelector('textarea');
      group.firstChild.textContent = label;
      name.value = item.name;
      name.setAttribute('aria-label', label + '名称');
      name.oninput = () => {
        item.name = name.value;
        if (form) for (const select of host.querySelectorAll('select')) {
          const option = [...select.options].find(option => option.value === item.id);
          if (option) option.text = item.name;
        }
      };
      text.value = item.text;
      text.required = form;
      text.setAttribute('aria-label', label + '提示词');
      text.oninput = () => { item.text = text.value; };
      if (!form) {
        const bind = document.createElement('select');
        bind.setAttribute('aria-label','适用形态');
        bind.add(new Option('通用服装',''));
        for (const entry of looks.forms) bind.add(new Option(entry.name,entry.id));
        bind.value = item.formId || '';
        bind.onchange = () => { item.formId = bind.value; };
        text.before(bind);
      }
      group.querySelector('.secondary').onclick = () => addLook(key, item);
      group.querySelector('.danger-btn').onclick = () => {
        if (form && looks.outfits.some(outfit => outfit.formId === item.id)) return toast('请先更改关联服装的适用形态');
        if (!confirm('删除该' + label + '方案？保存人物后生效，原有图片快照保留。')) return;
        looks[key] = looks[key].filter(entry => entry !== item);
        renderLooks();
      };
      host.append(group);
    }
  }

  function addLook(key, source) {
    const name = key === 'forms' ? '形态' : '服装';
    looks[key].push({ text: '', ...source, id: makeId(), name: source ? source.name + ' 副本' : name + (looks[key].length + 1) });
    renderLooks();
    const field = [...$('lookOptions').querySelectorAll('input')][key === 'forms' ? looks.forms.length-1 : looks.forms.length+looks.outfits.length-1];
    field.select();
    field.focus();
  }
  $('addForm').onclick = () => addLook('forms');
  $('addOutfit').onclick = () => addLook('outfits');
  $('lookOptions').addEventListener('invalid', () => { $('lookEditor').open = true; }, true);

  // Saved identities are matching metadata, never part of the character prompt.
  const roleInput = $('characterRole');
  let selectedRoles = new Set();
  function showRoles() {
    const host = $('characterRoles');
    const names = new Set([...selectedRoles, ...SceneRoles.knownRoles().keys()]);
    host.replaceChildren();
    for (const name of names) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'role-chip';
      const show = () => {
        const active = selectedRoles.has(name);
        button.setAttribute('aria-pressed', String(active));
        button.innerHTML = icon(active ? 'check' : 'plus') + escapeHTML(name);
      };
      button.onclick = () => {
        if (!selectedRoles.delete(name)) selectedRoles.add(name);
        show();
      };
      show();
      host.append(button);
    }
  }

  function addRole() {
    const name = roleInput.value.trim();
    if (!name) return true;
    if (/[【】|]/.test(name)) {
      roleInput.focus();
      toast('请填写身份名称，避免使用【】和竖线');
      return false;
    }
    selectedRoles.add(name);
    roleInput.value = '';
    showRoles();
    return true;
  }
  $('addCharacterRole').onclick = () => { addRole(); roleInput.focus(); };
  roleInput.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    addRole();
  };

  function resetCharacterForm() {
    selectedRoles.clear();
    editLooks();
    $('characterForm').reset();
    $('characterEditId').value = '';
    $('characterFormTitle').textContent = '新增人物';
    $('saveCharacterBtn').querySelector('span').textContent = '保存人物';
    $('cancelCharacterEdit').hidden = true;
  }

  function openCharacterEditor(id) {
    const character = characters().find(item => item.id === id);
    if (!character) return;
    editLooks(character);
    $('characterEditId').value = character.id;
    $('characterName').value = character.name || '';
    selectedRoles = new Set(character.roles || []);
    roleInput.value = '';
    showRoles();
    $('characterFullPrompt').value = character.fullPrompt || '';
    $('characterNegativePrompt').value = character.negativePrompt || '';
    $('characterGender').value = character.gender || '';
    $('characterHair').value = character.hair || '';
    $('characterEyes').value = character.eyes || '';
    $('characterSkin').value = character.skin || '';
    $('characterBody').value = character.body || '';
    $('characterFeatures').value = character.features || '';
    $('characterOutfit').value = character.outfit || '';
    $('characterNatural').value = character.naturalAppearance || '';
    $('characterTags').value = (character.tags || []).join(', ');
    $('characterFormTitle').textContent = '修改人物';
    $('saveCharacterBtn').querySelector('span').textContent = '保存修改';
    $('cancelCharacterEdit').hidden = false;
    openLibraryEditor('characterEditorDialog', 'characterName');
  }

  function useCharacter(id, mode = 'replace') {
    return Picker.applyPickedCharacters([id], mode);
  }

  function characterDetailHTML(character, key) {
    const value = character[key] || '';
    return `<div class="character-field${['features', 'outfit', 'naturalAppearance'].includes(key) ? ' wide' : ''}"><header><b>${characterFieldLabels[key]}</b><button class="copy-btn" data-character-field="${key}" data-character-id="${escapeHTML(character.id)}" type="button" aria-label="复制${characterFieldLabels[key]}">${icon('copy')}</button></header><p>${escapeHTML(value || '—')}</p></div>`;
  }

  let expandedCharacterId = '';
  function renderCharacters() {
    const listElement = $('characterList');
    if (!listElement) return;
    const query = $('characterSearch').value.trim().toLowerCase();
    const people = characters();
    const selectingPeople = SelectionTools.selecting('characters');
    if (StudioStorage.libraryError(CHARACTERS_KEY)) {
      listElement.textContent = StudioStorage.libraryError(CHARACTERS_KEY);
      return;
    }
    updateSortIcon($('characterSort'));
    const list = sortLibraryRecords(people.filter(character => !Backup.workspace || Backup.workspace.includes('characters', character)).filter(character => !query || [
      character.name, character.fullPrompt, character.gender, character.hair, character.eyes,
      character.skin, character.body, character.features, character.outfit,
      character.naturalAppearance, character.negativePrompt, character.sourceUrl, ...(character.tags || []), ...(character.roles || [])
    ].join(' ').toLowerCase().includes(query)), $('characterSort').value);
    SelectionTools.renderAuthorSelection('characters', list.map(person => person.id));
    listElement.classList.toggle('selection-mode', selectingPeople);
    const inspector = $('characterInspector');
    $('characterLayout').append(inspector);
    inspector.hidden = true;
    inspector.replaceChildren();
    const groups = new Map(list.map(person => ['id:' + person.id, []]));
    if (groups.size) {
      for (const [image, links] of Gallery.galleryCharacterIndex(Library.artworks, people)) {
        for (const key of new Set(links.map(([id]) => id))) groups.get(key)?.push(image);
      }
    }
    listElement.innerHTML = list.map(person => {
      const images = groups.get('id:' + person.id);
      const id = escapeHTML(person.id);
      const cover = images.length
        ? `<img class="recipe-cover" loading="lazy" decoding="async" data-art-thumb="${images[0].id}" alt="${escapeHTML(person.name)}">`
        : '<div class="recipe-cover empty-cover">暂无立图</div>';
      const selected = SelectionTools.hasRecord('characters', person.id);
      const attributes = selectingPeople ? `aria-pressed="${selected}"` : 'aria-controls="characterInspector" aria-expanded="false"';
      const mark = selectingPeople ? `<span class="select-mark" aria-hidden="true">${icon('check')}</span>` : '';
      const use = selectingPeople ? '' : `<div class="character-quick">
        <button class="card-use icon-btn" type="button" data-character-use="${id}" data-mode="replace" aria-label="替换创作台人物为“${escapeHTML(person.name)}”">${icon('replace')}</button>
        <button class="card-use icon-btn" type="button" data-character-use="${id}" data-mode="append" aria-label="追加“${escapeHTML(person.name)}”到创作台">${icon('plus')}</button>
      </div>`;
      return `<article class="word-gallery-card"><button class="recipe-card${selected ? ' selected' : ''}" type="button" data-person-card="${id}" ${attributes}>${mark}${cover}${cardCaption(person, images.length)}</button>${use}<div class="word-actions"></div></article>`;
    }).join('') || '<div class="empty">暂无人物</div>';
    Folders.groupRenderedLibrary('characters', list, listElement, '.word-gallery-card');
    const cards = listElement.querySelectorAll('[data-person-card]');
    function showPerson() {
      let selected;
      cards.forEach(card => {
        const active = card.dataset.personCard === expandedCharacterId;
        card.setAttribute('aria-expanded', String(active));
        card.classList.toggle('active', active);
        if (active) selected = card;
      });
      inspector.hidden = !selected;
      inspector.replaceChildren();
      if (!selected) return;
      const character = list.find(person => String(person.id) === expandedCharacterId);
      const images = groups.get('id:' + character.id);
      const thumbs = images.map(item => `<button type="button" class="recipe-image${SelectionTools.hasArtwork(item.id) ? ' selected' : ''}" data-image-id="${item.id}">${SelectionTools.selectionMark(item)}<img loading="lazy" decoding="async" data-art-thumb="${item.id}" alt="${escapeHTML(item.title || character.name)}"></button>`).join('');
      inspector.setAttribute('aria-label', character.name);
      inspector.innerHTML = characterDetailCard(character) + `<div class="recipe-images-head"><b>立图 · ${images.length}</b></div>
        <div class="recipe-images${SelectionTools.selectingImages ? ' selection-mode' : ''}">${thumbs}</div>`;
      if (matchMedia('(max-width:1100px)').matches) selected.closest('.word-gallery-card').after(inspector);
      inspector.querySelectorAll('[data-image-id]').forEach(button => Library.bindImageAction(button, Number(button.dataset.imageId)));
      bindCharacterActions(inspector);
    }
    cards.forEach(card => card.onclick = () => {
      if (selectingPeople) return SelectionTools.toggleAuthorSelection('characters', card.dataset.personCard);
      expandedCharacterId = expandedCharacterId === card.dataset.personCard ? '' : card.dataset.personCard;
      showPerson();
    });
    bindCharacterActions(listElement);
    if (!selectingPeople) showPerson();
  }

  function characterDetailCard(character) {
    const prompt = characterPrompt(character);
    return `<article class="character-card">${extraCardTags(character)}${character.roles?.length ? '<div class="person-identities">' + character.roles.map(name => '<span>' + escapeHTML(name) + '</span>').join('') + '</div>' : ''}<p class="character-prompt">${escapeHTML(prompt || '还没有完整人物提示词')}</p>${character.negativePrompt ? `<p class="character-prompt">专属负面词：${escapeHTML(character.negativePrompt)}</p>` : ''}<div class="character-actions"><button class="secondary" data-character-copy="${escapeHTML(character.id)}" type="button">复制完整描述</button><button class="icon-btn" type="button" data-character-front="${escapeHTML(character.id)}" aria-label="移到最前">${icon('arrow-up-to-line')}</button><button class="icon-btn${character.favorite ? ' favorite-active' : ''}" data-character-favorite="${escapeHTML(character.id)}" type="button" aria-label="${character.favorite ? '取消收藏' : '收藏'}${escapeHTML(character.name)}" aria-pressed="${Boolean(character.favorite)}">${icon('star')}</button><button class="secondary" data-character-edit="${escapeHTML(character.id)}" type="button">修改</button><button class="secondary" type="button" data-character-details aria-expanded="false" aria-controls="character-fields-${escapeHTML(character.id)}">查看并复制分类资料</button><button class="danger-btn" data-character-delete="${escapeHTML(character.id)}" type="button">删除</button></div><div class="character-details" id="character-fields-${escapeHTML(character.id)}" hidden><div class="character-fields">${Object.keys(characterFieldLabels).map(key => characterDetailHTML(character, key)).join('')}</div></div></article>`;
  }

  function bindCharacterActions(listElement) {
    listElement.querySelectorAll('[data-character-use]').forEach(button => button.onclick = () => useCharacter(button.dataset.characterUse, button.dataset.mode));
    listElement.querySelectorAll('[data-character-copy]').forEach(button => button.onclick = () => {
      const character = characters().find(item => item.id === button.dataset.characterCopy);
      copyText(characterPrompt(character || {}), button, '已复制完整人物提示词');
    });
    listElement.querySelectorAll('[data-character-field]').forEach(button => button.onclick = () => {
      const character = characters().find(item => item.id === button.dataset.characterId);
      copyText(character?.[button.dataset.characterField] || '', button, `已复制${characterFieldLabels[button.dataset.characterField]}`);
    });
    listElement.querySelectorAll('[data-character-details]').forEach(button => button.onclick = () => {
      const panel = $(button.getAttribute('aria-controls'));
      panel.hidden = !panel.hidden;
      button.setAttribute('aria-expanded', String(!panel.hidden));
    });
    listElement.querySelectorAll('[data-character-front]').forEach(button => button.onclick = () => Words.moveLocalRecordToFront('character', button.dataset.characterFront));
    listElement.querySelectorAll('[data-character-edit]').forEach(button => button.onclick = () => openCharacterEditor(button.dataset.characterEdit));
    listElement.querySelectorAll('[data-character-favorite]').forEach(button => button.onclick = () => {
      const list = characters();
      const character = list.find(item => item.id === button.dataset.characterFavorite);
      if (!character) return;
      character.favorite = !character.favorite;
      character.updatedAt = Date.now();
      try { saveCharacters(list); } catch (error) { return toast(`保存失败：${error.message}`); }
      toast(character.favorite ? '已收藏人物' : '已取消收藏');
    });
    listElement.querySelectorAll('[data-character-delete]').forEach(button => button.onclick = async () => {
      const character = characters().find(item => item.id === button.dataset.characterDelete);
      if (!character || !confirm(`将人物“${character.name}”移入回收站？`)) return;
      try { await StudioStorage.changeTrash('characters', [character.id], 'move');
        renderCharacters(); SceneRoles.render(); Workbench.updateActiveCharacterLabel(); Gallery.renderImageLibrary(); }
      catch (error) { return toast(`删除失败：${error.message}`); }
      toast('人物档案已删除');
    });
  }

  $('characterForm').onsubmit = event => {
    try {
      event.preventDefault();
      if (!addRole()) return;
      const list = characters();
      const editId = $('characterEditId').value;
      const old = list.find(item => item.id === editId);
      if (editId && !old) return toast('人物已删除，请重新打开编辑器');
      if (looks.forms.some(item => !item.text.trim()) || [...looks.forms, ...looks.outfits].some(item => !item.name.trim()))
        return toast('请填写方案名称和形态外貌');
      const character = {
        ...old, ...looks,
        id: editId || makeId(), name: $('characterName').value.trim(),
        roles: [...selectedRoles],
        fullPrompt: $('characterFullPrompt').value.trim(), gender: $('characterGender').value.trim(),
        negativePrompt: $('characterNegativePrompt').value.trim(),
        hair: $('characterHair').value.trim(), eyes: $('characterEyes').value.trim(),
        skin: $('characterSkin').value.trim(), body: $('characterBody').value.trim(),
        features: $('characterFeatures').value.trim(), outfit: $('characterOutfit').value.trim(),
        naturalAppearance: $('characterNatural').value.trim(), tags: splitTags($('characterTags').value),
        favorite: Boolean(old?.favorite), createdAt: old?.createdAt || Date.now(), updatedAt: Date.now()
      };
      if (old) list.splice(list.findIndex(item => item.id === editId), 1, character);
      else list.unshift(character);
      saveCharacters(list);
      SceneRoles.refreshPerson(character, old);
      resetCharacterForm();
      closeDialog('characterEditorDialog');
      toast(old ? '人物档案已更新' : '人物档案已保存');
    } catch (error) { toast(`保存失败：${error.message}`); }
  };

  $('newCharacterBtn').onclick = () => {
    if ($('characterEditId').value) resetCharacterForm();
    showRoles();
    openLibraryEditor('characterEditorDialog', 'characterName');
  };
  $('cancelCharacterEdit').onclick = () => { resetCharacterForm(); closeDialog('characterEditorDialog'); };
  $('characterSearch').addEventListener('input', debounce(renderCharacters));
  $('clearCharacterLinks').onclick = () => {
    Workbench.setSelectedCharacterIds([]);
    Workbench.saveSettings();
    toast('已取消人物档案关联，提示词内容仍然保留');
  };

  function inferredArtworkCharacterIds(item = {}, people = characters()) {
    // Only legacy records without explicit links use prompt matching. Backup IDs stay exact.
    if (Array.isArray(item.characterIds) || item.characterId) return Backup.artworkCharacterIds(item);
    const prompt = String(item.characterPrompt || '');
    return people.filter(character => {
      const savedPrompt = characterPrompt(character);
      return savedPrompt && Workbench.promptContainsWord(prompt, savedPrompt, true);
    }).map(character => character.id);
  }

  function artworkCharacterNames(item) {
    const savedNames = Array.isArray(item.characterNames) ? item.characterNames : (item.characterName ? [item.characterName] : []);
    if (savedNames.length) return [...new Set(savedNames.filter(Boolean))];
    return inferredArtworkCharacterIds(item).map(id => characters().find(character => character.id === id)?.name).filter(Boolean);
  }

  function collapseCharacter() { expandedCharacterId = ''; }

  return Object.freeze({
    collapseCharacter, useCharacter, characterPrompt, renderCharacters, characters,
    inferredArtworkCharacterIds, saveCharacters, artworkCharacterNames, characterFieldLabels,
  });
})();
