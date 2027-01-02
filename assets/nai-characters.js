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

  const editorFields = {
    name:'characterName',fullPrompt:'characterFullPrompt',negativePrompt:'characterNegativePrompt',
    gender:'characterGender',hair:'characterHair',eyes:'characterEyes',skin:'characterSkin',body:'characterBody',
    features:'characterFeatures',outfit:'characterOutfit',naturalAppearance:'characterNatural'
  };
  let initialFields = {};
  function readFields() {
    return Object.fromEntries(Object.entries(editorFields).map(([key,id])=>[key,$(id).value]));
  }

  function saveFromRow(row, key, selected) {
    const person = characters().find(item => item.id === row.id);
    if (!person) return toast('人物已失效，请重新选择');
    const scope = {formId:row.formId || '',baseOnly:!row.formId};
    const initial = key === 'forms' ? {text:row.text,roles:row.roles} : key === 'lookCombinations'
      ? {formId:row.formId,styleIds:row.styleIds || [],outfitId:row.outfitId,text:row.text}
      : {...scope, text:selected, ...(key === 'lookStyles' ? {part:'发型'} : {})};
    openCharacterEditor(person.id);
    Looks.add(key,null,initial,key === 'lookStyles' || key === 'outfits' ? row.text : '');
  }

  function imageKey(item) {
    return item.transferId || Backup.withTransferId(item,'artwork',Backup.deviceId()).transferId;
  }
  function coverImage(person,id,images) {
    const ref = (id ? Looks.formOf(person,id) : person)?.coverRef;
    return (ref && images.find(image => imageKey(image) === ref)) || images[0];
  }
  function setCover(item,{personId,formId,label}) {
    const list = characters(), person = list.find(p => p.id === personId);
    if (!person) throw new Error('人物已失效');
    const target = formId ? Looks.formOf(person,formId) : person;
    if (!target) throw new Error('该形态已失效');
    if (item.deletedAt || !Library.artworks.some(image => image.id === item.id)) throw new Error('图片已删除');
    target.coverRef = imageKey(item);
    person.updatedAt = Date.now();
    saveCharacters(list);
    toast('已设为「' + person.name + (label ? ' · ' + label : '') + '」封面');
  }
  function updateCover(person,id,images,card) {
    const cover = coverImage(person,id,images);
    const img = card.querySelector('img');
    if (img && cover && img.dataset.artThumb !== String(cover.id)) {
      const next = img.cloneNode(false);
      next.removeAttribute('src');
      next.dataset.artThumb = cover.id;
      img.replaceWith(next);
    }
  }

  let imageFilter = null;
  function showLooks(person, inspector, images, selected) {
    const article = inspector.querySelector('.character-card');
    const prompt = article.querySelector('.character-prompt');
    const negative = document.createElement('p');
    negative.className = 'character-prompt';
    prompt.after(negative);
    const head = inspector.querySelector('.recipe-images-head');
    const grid = inspector.querySelector('.recipe-images');
    function filter(id) {
      imageFilter = id;
      grid.replaceChildren();
      for (const item of images) {
        const rows = item.characterRows?.filter(row => row.id === person.id);
        const ids = rows?.length ? rows.map(row => row.formId || '') : [''];
        if (id !== null && !ids.includes(id)) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'recipe-image' + (SelectionTools.hasArtwork(item.id) ? ' selected' : '');
        button.dataset.imageId = item.id;
        button.innerHTML = `${SelectionTools.selectionMark(item)}<img loading="lazy" decoding="async" data-art-thumb="${item.id}" alt="${escapeHTML(item.title || person.name)}">`;
        Library.bindImageAction(button,Number(item.id),() => {
          // A group image can include the same character in several forms.
          const preferred = ids.length > 1 ? Looks.selectedForm(person) : ids[0];
          const formId = id ?? (ids.includes(preferred) ? preferred : ids[0]);
          const label = formId ? Looks.formOf(person,formId)?.name : person.forms?.length ? '原设' : '';
          return {personId:person.id, formId, label};
        });
        grid.append(button);
      }
      grid.classList.toggle('single-row', grid.childElementCount <= 3);
      head.querySelector('b').textContent = '立图 · ' + grid.childElementCount;
    }
    function preview(id) {
      const labels = article.querySelector('.person-labels');
      if (labels) {
        labels.querySelector('.person-identities')?.remove();
        const {roles} = SceneRoles.identity(person,Looks.formOf(person,id));
        if (roles.length) {
          const tags = document.createElement('div');
          tags.className = 'person-identities';
          tags.innerHTML = roles.map(name=>'<span>'+escapeHTML(name)+'</span>').join('');
          labels.append(tags);
        }
      }
      prompt.textContent = Looks.preferred(person,id).text || '还没有完整人物提示词';
      const text = Looks.negative(person,id);
      negative.hidden = !text;
      negative.textContent = text ? '专属负面词：'+text : '';
      updateCover(person,id,images,selected);
    }
    if (imageFilter && !Looks.formOf(person,imageFilter)) imageFilter = null;
    if (person.forms?.length) {
      const control = document.createElement('div');
      control.className = 'import-form';
      const title = document.createElement('span');
      title.textContent = '导入形态';
      control.append(title,Looks.importControl(person,preview));
      article.querySelector('.person-summary').append(control);
      const filters = document.createElement('div');
      filters.className = 'import-form';
      filters.append(Looks.filterControl(person,filter,imageFilter));
      head.append(filters);
    }
    preview(Looks.selectedForm(person));
    filter(imageFilter);
  }

  // Saved identities are matching metadata, never part of the character prompt.
  function roleEditor(prefix) {
    const shape = prefix === 'shape';
    let manual = false;
    function selectRole(name) {
      const sex = SceneRoles.gender(name);
      if (shape && sex) {
        for (const alias of selectedRoles) {
          if (SceneRoles.gender(alias) && SceneRoles.gender(alias) !== sex) selectedRoles.delete(alias);
        }
        selectedRoles = new Set([name,...selectedRoles]);
      } else selectedRoles.add(name);
    }
    const roleInput = $(prefix+'Role');
    let selectedRoles = new Set();
    function showRoles() {
      const host = $(prefix+'Roles');
      const names = new Set([...selectedRoles,...(shape ? ['男生','女生'] : []), ...SceneRoles.knownRoles().keys()]);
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
          if (!selectedRoles.delete(name)) selectRole(name);
          if (SceneRoles.gender(name)) manual = true;
          showRoles();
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
      selectRole(name);
      if (SceneRoles.gender(name)) manual = true;
      roleInput.value = '';
      showRoles();
      return true;
    }
    $(shape ? 'addShapeRole' : 'addCharacterRole').onclick = () => { addRole(); roleInput.focus(); };
    roleInput.onkeydown = event => {
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      addRole();
    };
    return {
      reset(names = []) {
        manual = false;
        selectedRoles = new Set(names);
        roleInput.value = '';
        showRoles();
      },
      sync(text) {
        const sex = SceneRoles.gender(text);
        if (!manual && sex && [...selectedRoles].some(name => SceneRoles.gender(name) && SceneRoles.gender(name) !== sex)) {
          selectRole(sex);
          showRoles();
        }
      },
      get values() { return [...selectedRoles]; },
      add:addRole, show:showRoles
    };
  }
  const baseRoles = roleEditor('character'), shapeRoles = roleEditor('shape');

  function resetCharacterForm() {
    baseRoles.reset();
    Looks.edit();
    $('characterForm').reset();
    $('characterEditId').value = '';
    $('characterFormTitle').textContent = '新增人物';
    $('saveCharacterBtn').querySelector('span').textContent = '保存人物';
    $('cancelCharacterEdit').hidden = true;
  }

  function openCharacterEditor(id) {
    const character = characters().find(item => item.id === id);
    if (!character) return;
    Looks.edit(character);
    $('characterEditId').value = character.id;
    for (const [key,field] of Object.entries(editorFields)) $(field).value = character[key] || '';
    initialFields = readFields();
    baseRoles.reset(character.roles);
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
      character.name, ...(character.forms || []).flatMap(f=>[f.name,f.text,...(f.roles || [])]), character.fullPrompt, character.gender, character.hair, character.eyes,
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
      const chosen = coverImage(person,Looks.selectedForm(person),images);
      const cover = images.length
        ? `<img class="recipe-cover" loading="lazy" decoding="async" data-art-thumb="${chosen.id}" alt="${escapeHTML(person.name)}">`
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
      inspector.setAttribute('aria-label', character.name);
      inspector.innerHTML = characterDetailCard(character) + `<div class="recipe-images-head"><b>立图 · ${images.length}</b></div>
        <div class="recipe-images${SelectionTools.selectingImages ? ' selection-mode' : ''}"></div>`;
      if (matchMedia('(max-width:1100px)').matches) selected.closest('.word-gallery-card').after(inspector);
      showLooks(character, inspector, images, selected);
      bindCharacterActions(inspector);
    }
    if (selectingPeople) {
      const byId = new Map(list.map(person=>[person.id,person]));
      for (const card of cards) {
        const person = byId.get(card.dataset.personCard);
        if (person?.forms?.length && SelectionTools.hasRecord('characters',person.id))
          card.after(Looks.buttons(person,id=>updateCover(person,id,groups.get('id:'+person.id),card)));
      }
    }
    cards.forEach(card => card.onclick = () => {
      if (selectingPeople) return SelectionTools.toggleAuthorSelection('characters', card.dataset.personCard);
      imageFilter = null;
      expandedCharacterId = expandedCharacterId === card.dataset.personCard ? '' : card.dataset.personCard;
      showPerson();
    });
    bindCharacterActions(listElement);
    if (!selectingPeople) showPerson();
  }

  function characterDetailCard(character) {
    const prompt = characterPrompt(character);
    const labels = extraCardTags(character);
    const summary = labels || character.roles?.length || character.forms?.length
      ? `<div class="person-summary"><div class="person-labels">${labels}</div></div>` : '';
    return `<article class="character-card">${summary}<p class="character-prompt">${escapeHTML(prompt || '还没有完整人物提示词')}</p><div class="character-actions"><button class="secondary" data-character-copy="${escapeHTML(character.id)}" type="button">复制完整描述</button><button class="icon-btn" type="button" data-character-front="${escapeHTML(character.id)}" aria-label="移到最前">${icon('arrow-up-to-line')}</button><button class="icon-btn${character.favorite ? ' favorite-active' : ''}" data-character-favorite="${escapeHTML(character.id)}" type="button" aria-label="${character.favorite ? '取消收藏' : '收藏'}${escapeHTML(character.name)}" aria-pressed="${Boolean(character.favorite)}">${icon('star')}</button><button class="secondary" data-character-edit="${escapeHTML(character.id)}" type="button">修改</button><button class="secondary" type="button" data-character-details aria-expanded="false" aria-controls="character-fields-${escapeHTML(character.id)}">查看并复制分类资料</button><button class="danger-btn" data-character-delete="${escapeHTML(character.id)}" type="button">删除</button></div><div class="character-details" id="character-fields-${escapeHTML(character.id)}" hidden><div class="character-fields">${Object.keys(characterFieldLabels).map(key => characterDetailHTML(character, key)).join('')}</div></div></article>`;
  }

  function bindCharacterActions(listElement) {
    listElement.querySelectorAll('[data-character-use]').forEach(button => button.onclick = () => useCharacter(button.dataset.characterUse, button.dataset.mode));
    listElement.querySelectorAll('[data-character-copy]').forEach(button => button.onclick = () => {
      const character = characters().find(item => item.id === button.dataset.characterCopy);
      copyText(character ? Looks.preferred(character).text : '', button, '已复制完整人物提示词');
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
      if (!baseRoles.add()) return;
      const list = characters();
      const editId = $('characterEditId').value;
      const old = list.find(item => item.id === editId);
      if (editId && !old) return toast('人物已删除，请重新打开编辑器');
      const character = old ? {...old} : {id:makeId(),favorite:false,createdAt:Date.now()};
      // Editing just a form must preserve the original prompt, line endings,
      // tags and optional fields byte-for-byte, including imported metadata.
      for (const [key,value] of Object.entries(readFields())) {
        if (!old || initialFields[key] !== value) character[key] = value.trim();
      }
      if (!old || $('characterTags').value !== old.tags.join(', ')) character.tags = splitTags($('characterTags').value);
      if (!old || JSON.stringify(old.roles || []) !== JSON.stringify(baseRoles.values)) character.roles = baseRoles.values;
      Object.assign(character,Looks.collect(character));
      character.updatedAt = Date.now();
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
    baseRoles.show();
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

  function collapseCharacter() { expandedCharacterId = ''; imageFilter = null; }

  return Object.freeze({
    baseRoles, shapeRoles, readFields, saveFromRow, collapseCharacter, useCharacter, characterPrompt, renderCharacters, characters,
    inferredArtworkCharacterIds, saveCharacters, setCover, artworkCharacterNames, characterFieldLabels,
  });
})();
