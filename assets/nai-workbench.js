'use strict';

const Workbench = (() => {
  // Current prompts, source links, model parameters and their saved settings.
  let currentRecipe = null;
  let restoredRecipeId = null;

  let originalSeed = '';

  const settingFields = [
    'scenePrompt', 'clothingPrompt', 'characterPrompt', 'characterSelectIds', 'artistPrompt', 'positivePrompt', 'negativePrompt', 'model',
    'size', 'recipeSelect', 'tags', 'steps', 'scale', 'cfgRescale', 'decrisper', 'seed', 'sampler',
    'noiseSchedule', 'varietyPlus', 'transparentBg', 'apiMode', 'endpoint', 'rememberToken', 'gallerySort', 'wordSort', 'characterSort', 'librarySort', 'enableVibe', 'syncSceneMarkers'
  ];

  let reusedImagePrompt = null;

  function orderedPromptParts(separateCharacters = false) {
    const roles = SceneRoles.resolve();
    return promptOrder.current().filter(id => id !== 'characterPrompt' || !(separateCharacters || roles.marked))
      .map(id => id === 'scenePrompt' ? SceneRoles.expand(roles) : $(id).value.trim()).filter(Boolean);
  }

  function fullPrompt(separateCharacters = false) {
    const parts = orderedPromptParts(separateCharacters);
    if (reusedImagePrompt?.raw && JSON.stringify(parts) === reusedImagePrompt.parts) return reusedImagePrompt.raw;
    return parts.join(', ');
  }

  function seedReference(value) {
    if (value === null || value === undefined) return '';
    const text = String(value).trim();
    return /^\d+$/.test(text) && Number(text) <= 4294967295 ? String(Number(text)) : '';
  }
  function renderOriginalSeed() {
    $('originalSeedHint').textContent = `原始种子：${originalSeed || '未记录'}`;
  }
  function resetSeedForSource(source = {}, keepPrevious = true) {
    const reference = seedReference(source.seed) || seedReference(source.defaultParams?.seed) || seedReference(source.requestedSeed);
    originalSeed = reference || (keepPrevious ? seedReference($('seed').value) || originalSeed : '');
    $('seed').value = '';
    renderOriginalSeed();
  }

  // Preserve explicit step edits when a recipe supplies its defaults.
  let manualSteps = null;
  function rememberManualSteps() {
    const field = $('steps');
    manualSteps = field.value && field.checkValidity() ? field.valueAsNumber : null;
  }
  $('steps').addEventListener('input', rememberManualSteps);
  $('steps').addEventListener('change', rememberManualSteps);
  $('followRecipeSteps').onclick = () => {
    manualSteps = null;
    const recipe = Library.recipes.find(item => item.id === $('recipeSelect').value);
    $('steps').value = recipe?.defaultParams?.steps || 28;
    saveSettings();
  };

  function updateAdvancedSummary() {
    $('followRecipeSteps').hidden = !manualSteps || $('steps').disabled;
    const variety = Generation.varietySupported($('model').value) && $('varietyPlus').checked;
    $('varietyState').textContent = $('varietyPlus').disabled ? '当前模型不支持' : variety ? '已开启' : '已关闭';
    const rescale = $('cfgRescale');
    if (rescale.validity.valid) $('rescaleSlider').value = rescale.value || '0';
    const extras = [];
    if (!rescale.disabled && rescale.validity.valid && rescale.valueAsNumber > 0) extras.push('Rescale\u00a0' + rescale.valueAsNumber);
    if (!$('decrisper').disabled && $('decrisper').checked) extras.push('Decrisper');
    $('advancedSummary').textContent = `${$('steps').value || 28} Steps · Guidance ${$('scale').value || 7} · ${samplerName($('sampler').value)} · ${$('noiseSchedule').value || 'karras'}${variety ? ' · Variety+' : ''}`;
    if (extras.length) $('advancedSummary').textContent += ' · ' + extras.join(' · ');
  }

  let characterNegativeSuffix = '';

  function baseNegativePrompt() {
    const value = $('negativePrompt').value;
    if (!characterNegativeSuffix) return value;
    if (value === characterNegativeSuffix || characterNegativeSuffix.startsWith(', ') && value.endsWith(characterNegativeSuffix)) {
      return value.slice(0, -characterNegativeSuffix.length);
    }
    const entries = splitPrompt(value), automatic = splitPrompt(characterNegativeSuffix);
    for (let index = entries.length - automatic.length; index >= 0; index--) {
      if (!automatic.every((tag, offset) => entries[index + offset] === tag)) continue;
      entries.splice(index, automatic.length);
      return entries.join(', ');
    }
    return value;
  }

  function selectedPromptCharacters() {
    const ids = selectedCharacterIds();
    if (!ids.length) return [];
    const active = SceneRoles.resolve().active;
    const byId = new Map(Characters.characters().map(person => [person.id, person]));
    return ids.flatMap(id => {
      const person = byId.get(id);
      const rows = active.filter(row=>row.id===id);
      if (!person || !rows.length) return [];
      const negativePrompt = rows.map(row => row.lookNegative ?? Looks.negative(person,row.formId)).filter(Boolean).join(', ');
      return [{...person,negativePrompt}];
    });
  }

  function syncCharacterNegativePrompt(base = baseNegativePrompt(), people = selectedPromptCharacters()) {
    const manual = new Set(splitPrompt(base));
    const additions = [...new Set(people.flatMap(character => splitPrompt(character.negativePrompt)))]
      .filter(tag => !manual.has(tag)).join(', ');
    characterNegativeSuffix = additions ? `${base ? ', ' : ''}${additions}` : '';
    const element = $('negativePrompt'), value = base + characterNegativeSuffix;
    if (element.value !== value) {
      const start = element.selectionStart, end = element.selectionEnd;
      element.value = value;
      if (document.activeElement === element) element.setSelectionRange(start, end);
    }
    return base;
  }

  function saveSettings() {
    SceneRoles.changeScene();
    const negative = updateActiveCharacterLabel();
    const data = SceneRoles.snapshot();
    settingFields.forEach(id => {
      const element = $(id);
      if (!element) return;
      data[id] = element.type === 'checkbox' ? element.checked : element.value;
    });
    data.negativePrompt = negative;
    data.originalSeed = originalSeed;
    data.manualSteps = manualSteps;
    data.reusedImagePrompt = reusedImagePrompt;
    data.adapterId = NaiAdapters.selectedId();
    data.wordSources = collectedWordSources(data);
    trackedWordSources = data.wordSources;
    followSceneEdits(data.scenePrompt);
    data.sceneLinks = sceneLinks;
    data.regularSampling = regularSampling;
    const saved = StudioStorage.savePreference(SETTINGS_KEY, JSON.stringify(data));
    Settings.updateApiStatus();
    updateAdvancedSummary();
    return saved;
  }

  function loadSettings() {
    characterNegativeSuffix = '';
    let data = {};
    try { data = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch {}
    if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
    restoredRecipeId = String(data.recipeSelect || '');
    if (!localStorage.getItem(STEPS_28_MIGRATION_KEY)) {
      if (data.steps === undefined || Number(data.steps) === 23) data.steps = '28';
      StudioStorage.savePreference(STEPS_28_MIGRATION_KEY, new Date().toISOString());
    }
    settingFields.forEach(id => {
      const element = $(id);
      if (!element || data[id] === undefined) return;
      if (element.type === 'checkbox') element.checked = Boolean(data[id]);
      else element.value = data[id];
    });
    manualSteps = Number.isInteger(data.manualSteps) && data.manualSteps >= 1 && data.manualSteps <= 50 ? data.manualSteps : null;
    originalSeed = seedReference(data.originalSeed);
    reusedImagePrompt = data.reusedImagePrompt && typeof data.reusedImagePrompt.parts === 'string' ? data.reusedImagePrompt : null;
    // Retire seeds remembered by older builds; only later manual input stays fixed.
    if (!Object.prototype.hasOwnProperty.call(data, 'originalSeed')) {
      originalSeed = seedReference(data.seed);
      $('seed').value = '';
      data.seed = '';
      data.originalSeed = originalSeed;
      StudioStorage.savePreference(SETTINGS_KEY, JSON.stringify(data));
    }
    renderOriginalSeed();
    NaiAdapters.setSelected(data.adapterId || '');
    trackedWordSources = Array.isArray(data.wordSources) ? data.wordSources.filter(source => source && WORD_PROMPT_FIELDS.includes(source.field) && typeof source.content === 'string') : [];
    linkedScene = $('scenePrompt').value;
    sceneLinks = Array.isArray(data.sceneLinks) ? data.sceneLinks.filter(link =>
      typeof link?.content === 'string' && Array.isArray(link.ranges) && link.ranges.every(range =>
        Number.isInteger(range?.start) && Number.isInteger(range.end) && Number.isInteger(range.offset) &&
        range.start >= 0 && range.start < range.end && range.end <= linkedScene.length && range.offset >= 0)) : [];
    if (data.rememberToken) $('token').value = localStorage.getItem(TOKEN_KEY) || '';
    regularSampling = data.regularSampling || null;
    SceneRoles.restore(data, selectedCharacterIds(), true);
    updateActiveCharacterLabel();
    Settings.updateApiStatus();
    updateModelUI();
    updateAdvancedSummary();
  }

  let regularSampling = null;
  function restoreRegularSampling() {
    if (!regularSampling) return;
    $('steps').value = regularSampling.steps;
    $('sampler').value = regularSampling.sampler;
    regularSampling = null;
  }
  function updateModelUI() {
    Vibes.renderVibePanel();
    const model = $('model').value;
    const isV5 = model.startsWith('nai-diffusion-5-');
    const isMedium = model === 'nai-diffusion-5-full-medium';
    if (isMedium && !regularSampling) {
      regularSampling = { steps: $('steps').value, sampler: $('sampler').value };
    } else if (!isMedium) restoreRegularSampling();
    $('modelBadge').textContent = isV5 ? 'V5' : model.includes('4-5') ? 'V4.5' : model.includes('diffusion-4-') ? 'V4' : 'V3';
    $('modelHelp').textContent = isMedium
      ? 'V5 Full Medium（Turbo）· 官方蒸馏版'
      : isV5
      ? (model.endsWith('full') ? 'V5 Full · 长提示词、多角色与透明背景' : 'V5 Curated · 更干净、聚焦的训练集')
      : (model.includes('4-5') ? 'V4.5 · 兼容传统 TAG 与角色提示' : model.includes('diffusion-4-') ? 'V4 · 多角色与 Vibe 参考' : 'Anime V3 · 传统标签模型');
    $('steps').disabled = isMedium;
    $('cfgRescale').disabled = $('rescaleSlider').disabled = isMedium;
    $('decrisper').disabled = model !== 'nai-diffusion-3';
    $('sampler').disabled = isMedium;
    $('varietyPlus').disabled = !Generation.varietySupported(model);
    $('negativePrompt').disabled = isMedium;
    $('modelConstraintNote').hidden = !isMedium;
    if (isMedium) {
      $('steps').value = '14';
      $('sampler').value = 'k_euler_ancestral';
    } else if (manualSteps) $('steps').value = manualSteps;
    $('transparentWrap').style.opacity = isV5 ? '1' : '.42';
    $('transparentBg').disabled = !isV5;
  }

  function selectedCharacterIds() {
    try {
      const ids = JSON.parse($('characterSelectIds')?.value || '[]');
      return Array.isArray(ids) ? [...new Set(ids.map(String))] : [];
    } catch { return []; }
  }

  function setSelectedCharacterIds(ids = []) {
    const existing = new Set(Characters.characters().map(character => character.id));
    const clean = [...new Set(ids.map(String))].filter(id => existing.has(id));
    $('characterSelectIds').value = JSON.stringify(clean);
    SceneRoles.forgetExcept(clean);
    updateActiveCharacterLabel();
  }

  function updateActiveCharacterLabel() {
    const selected = selectedPromptCharacters();
    const negative = syncCharacterNegativePrompt(baseNegativePrompt(), selected);
    const label = selected.length
      ? `已关联人物：<strong>${selected.map(character => escapeHTML(character.name)).join(' + ')}</strong>`
      : selectedCharacterIds().length ? '本次未使用关联人物' : '未关联人物档案';
    if ($('activeCharacterNames').innerHTML !== label) $('activeCharacterNames').innerHTML = label;
    $('clearCharacterLinks').hidden = !selectedCharacterIds().length;
    return negative;
  }

  function renderRecipeOptions() {
    const current = restoredRecipeId ?? $('recipeSelect').value;
    restoredRecipeId = null;
    const options = Library.recipes.map(recipe => `<option value="${escapeHTML(recipe.id)}">${escapeHTML(recipe.name)}</option>`).join('');
    const optional = '<option value="">未关联配方</option>' + options;
    // A background generation can finish while either dialog is open. A removed
    // destination must leave no selection, never silently move to the first recipe.
    const sync = (select, html, selected) => {
      select.innerHTML = html;
      if (selected === null) select.selectedIndex = -1;
      else if (selected !== undefined) select.value = selected;
    };
    sync($('recipeSelect'), optional, Library.recipes.some(recipe => recipe.id === current) ? current : '');
    const importing = $('importRecipeSelect'), moving = $('moveRecipeSelect');
    sync(importing, options || '<option value="">还没有配方</option>', ImageImport.active ? importing.value : undefined);
    const moveTarget = moving.selectedIndex < 0 ? null : moving.value;
    sync(moving, optional, $('moveDialog').open ? moveTarget : undefined);
    if ($('moveDialog').open && moving.selectedIndex < 0) toast('目标配方已删除，请重新选择');
    updateActiveRecipeLabel();
  }

  function updateActiveRecipeLabel() {
    currentRecipe = Library.recipes.find(recipe => recipe.id === $('recipeSelect').value) || null;
    $('activeRecipeName').textContent = currentRecipe ? currentRecipe.name : '未选择配方档案';
    $('activeRecipeHint').textContent = currentRecipe
      ? '生成图片会自动保存到这份配方档案'
      : '生成后暂不关联配方，也可以先选择或新建配方';
  }

  function setRecipeAssociation(recipe) {
    const previous = currentRecipe;
    const sceneTag = localStorage.getItem(AUTO_SCENE_TAG_KEY) || '';
    const oldTags = new Set(previous?.tags || []);
    const retained = splitTags($('tags').value).filter(tag => !oldTags.has(tag) || tag === sceneTag);
    $('tags').value = [...new Set([...retained, ...(recipe?.tags || [])])].join(', ');
    $('recipeSelect').value = recipe?.id || '';
    updateActiveRecipeLabel();
  }
  function syncArtistRecipe(preferredId = '') {
    const prompt = normalizedWordPrompt($('artistPrompt').value);
    const matches = Library.recipes.filter(recipe => prompt && normalizedWordPrompt(recipe.artistPrompt) === prompt);
    const preferred = matches.find(recipe => String(recipe.id) === String(preferredId));
    const recipe = preferred || (matches.length === 1 ? matches[0] : null);
    setRecipeAssociation(recipe);
    if (recipe) {
      applyRecipeParams(recipe);
      updateModelUI();
    }
  }

  function applyRecipeParams(recipe) {
    if (recipe.defaultParams?.model && recipe.defaultParams.model !== 'nai-diffusion-5-full-medium') restoreRegularSampling();
    if ($('enableVibe').checked && Array.isArray(recipe.defaultParams?.vibes)) Vibes.restoreVibeSelection(recipe.defaultParams.vibes, recipe.defaultParams.model);
    Object.entries(Library.pickParams(recipe.defaultParams || {})).forEach(([key, value]) => {
      const element = $(key);
      if (!element || key === 'size' || value === undefined || value === null || (key === 'model' && !value)) return;
      if (element.tagName === 'SELECT' && !Array.from(element.options).some(option => option.value === value)) return;
      if (element.type === 'checkbox') element.checked = Boolean(value);
      else element.value = value;
    });
  }

  function applyRecipe(recipe, includeParams = true) {
    if (!recipe) return;
    if (Array.isArray(recipe.characterRows) && recipe.characterRows.length &&
        JSON.stringify(recipe.characterRows) !== JSON.stringify(SceneRoles.snapshot().characterRows) &&
        confirm('这份配方含人物造型。同步载入人物快照？取消则保留当前人物。')) {
      SceneRoles.restore(recipe, Characters.characters().map(person => person.id));
    }
    reusedImagePrompt = null;
    trackedWordSources = trackedWordSources.filter(source => !['artistPrompt', 'positivePrompt', 'negativePrompt'].includes(source.field));
    $('artistPrompt').value = recipe.artistPrompt || '';
    $('positivePrompt').value = recipe.positivePrompt || '';
    $('negativePrompt').value = recipe.negativePrompt || '';
    characterNegativeSuffix = '';
    setRecipeAssociation(recipe);
    resetSeedForSource(recipe);
    if (includeParams) applyRecipeParams(recipe);
    $('recipeSelect').value = recipe.id;
    updateActiveRecipeLabel();
    updateModelUI();
    saveSettings();
  }

  $('recipeSelect').addEventListener('change', () => {
    const recipe = Library.recipes.find(item => item.id === $('recipeSelect').value);
    if (recipe) {
      applyRecipe(recipe);
      toast(`已载入配方：${recipe.name}`);
    } else {
      setRecipeAssociation(null);
      saveSettings();
    }
  });

  const WORD_PROMPT_FIELDS = ['clothingPrompt', 'scenePrompt', 'artistPrompt', 'positivePrompt', 'negativePrompt'];
  let trackedWordSources = [];
  let wordSourceIndexRaw = null, wordSourceIndex = [];
  function normalizedWordPrompt(value) {
    return String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').replace(/\s*,\s*/g, ',').trim().replace(/^,+|,+$/g, '');
  }
  function wordPromptParts(word) {
    if (word.kind === 'bundle') return WORD_PROMPT_FIELDS.map(field => ({ field, content: Words.bundleData(word)[field] || '' })).filter(part => part.content.trim());
    const field = word.kind + 'Prompt';
    return WORD_PROMPT_FIELDS.includes(field) && word.content ? [{ field, content: word.content }] : [];
  }
  function buildWordSourceIndex(records) {
    return records.map(word => ({ word, parts: wordPromptParts(word).map(part => ({ ...part, normalized: normalizedWordPrompt(part.content) })) }));
  }
  function currentWordSourceIndex() {
    const raw = localStorage.getItem(WORDS_KEY);
    if (raw !== wordSourceIndexRaw) {
      wordSourceIndexRaw = raw;
      wordSourceIndex = buildWordSourceIndex(Words.words());
    }
    return wordSourceIndex;
  }
  function promptContainsWord(prompt, content, explicit = false) {
    return normalizedPromptContainsWord(normalizedWordPrompt(prompt), normalizedWordPrompt(content), explicit);
  }
  function normalizedPromptContainsWord(haystack, needle, explicit = false) {
    if (!needle) return false;
    if (haystack === needle) return true;
    // Old images need a substantial complete phrase, not one common tag.
    return (explicit || (needle.length >= 30 && needle.split(',').length >= 3)) && (',' + haystack + ',').includes(',' + needle + ',');
  }
  function snapshotWordSource(word, field, content) {
    return { wordId: String(word.id), field, content, author: word.author || '', sourceUrl: word.sourceUrl || '', name: word.name || '' };
  }
  function trackWordSource(word, field, content, append = false) {
    if (!WORD_PROMPT_FIELDS.includes(field)) return;
    if (field === 'scenePrompt') {
      const draft = $('scenePrompt').value;
      if (!append) sceneLinks = [];
      followSceneEdits(draft);
      const text = content.replace(/\r\n?/g, '\n');
      if (word?.kind === 'scene' && text && draft.endsWith(text)) {
        sceneLinks.push({ wordId: word.id, content, ranges: [{ start: draft.length - text.length, end: draft.length, offset: 0 }] });
      }
    }
    if (!append) trackedWordSources = trackedWordSources.filter(source => source.field !== field);
    if (word) trackedWordSources.push(snapshotWordSource(word, field, content));
  }

  // Only explicit library picks are writable. Gallery associations also include
  // inferred matches and must never decide which library entry gets edited.
  let linkedScene = '', sceneLinks = [];
  function followSceneEdits(draft, start, end) {
    if (draft === linkedScene) return;
    const delta = draft.length - linkedScene.length;
    if (start === undefined) {
      start = 0;
      end = linkedScene.length;
      while (start < end && draft[start] === linkedScene[start]) start++;
      while (end > start && end + delta > start && draft[end + delta - 1] === linkedScene[end - 1]) end--;
    }
    // Keep only untouched slices. Temporary text has no writable destination.
    for (const link of sceneLinks) {
      link.ranges = link.ranges.flatMap(range => {
        const parts = [];
        if (range.start < start) parts.push({ ...range, end: Math.min(start, range.end) });
        if (range.end > end) {
          const from = Math.max(end, range.start);
          parts.push({ start: from + delta, end: range.end + delta, offset: range.offset + from - range.start });
        }
        return parts;
      });
    }
    sceneLinks = sceneLinks.filter(link => link.ranges.length);
    linkedScene = draft;
  }

  function sceneMarkerAdded(old, start, end, marker) {
    followSceneEdits(old);
    const draft = $('scenePrompt').value;
    if (!$('syncSceneMarkers').checked) return followSceneEdits(draft, start, end);
    try {
      const matches = [];
      for (const link of sceneLinks) for (const range of link.ranges) {
        if (start >= range.start && end <= range.end) matches.push({ link, range });
      }
      if (matches.length !== 1) return toast('标记已留在创作台，未找到唯一的原文位置');
      const { link, range } = matches[0];
      const list = StudioStorage.readLocalLibrary(WORDS_KEY, 'word').filter(StudioStorage.active);
      const word = list.find(item => item.id === link.wordId && item.kind === 'scene');
      if (!word || word.content !== link.content) return toast('来源画面词已变更，标记仅留在创作台');
      const source = word.content.replace(/\r\n?/g, '\n');
      const from = range.offset + start - range.start;
      const to = from + end - start;
      if (source.slice(range.offset, range.offset + range.end - range.start) !== old.slice(range.start, range.end)) {
        return toast('原文位置已变化，标记仅留在创作台');
      }
      // Textareas normalize line breaks. Preserve the library's original line endings.
      function rawIndex(index) {
        for (const match of word.content.matchAll(/\r\n/g)) {
          if (match.index >= index) break;
          index++;
        }
        return index;
      }
      word.content = word.content.slice(0, rawIndex(from)) + marker + word.content.slice(rawIndex(to));
      word.updatedAt = Date.now();
      Words.saveWords(list);
      link.content = word.content;
      const delta = draft.length - old.length;
      for (const entry of sceneLinks) for (const part of entry.ranges) {
        if (part === range) part.end += delta;
        else if (part.start >= end) {
          part.start += delta;
          part.end += delta;
          if (entry === link) part.offset += delta;
        }
      }
      linkedScene = draft;
      trackedWordSources = trackedWordSources.filter(source => source.field !== 'scenePrompt' || source.wordId !== word.id);
      trackedWordSources.push(snapshotWordSource(word, 'scenePrompt', word.content));
      toast('人物标记已同步到「' + word.name + '」');
    } catch (error) {
      toast('标记已留在创作台，散词同步失败：' + error.message);
    } finally {
      followSceneEdits(draft, start, end);
    }
  }

  function inferredWordSources(item, index = currentWordSourceIndex()) {
    const result = [];
    const prompts = Object.fromEntries(WORD_PROMPT_FIELDS.map(field => [field, normalizedWordPrompt(item[field])]));
    for (const {word, parts} of index) {
      if (!parts.length || !parts.every(part => normalizedPromptContainsWord(prompts[part.field], part.normalized))) continue;
      // Identical contents cannot tell us which entry was used.
      if (parts.some(part => index.some(other => other.word.id !== word.id && other.parts.some(candidate => candidate.field === part.field && candidate.normalized === part.normalized)))) continue;
      for (const part of parts) result.push(snapshotWordSource(word, part.field, part.content));
    }
    return result;
  }
  function collectedWordSources(item) {
    const explicit = trackedWordSources.filter(source => promptContainsWord(item[source.field], source.content, true));
    const seen = new Set(explicit.map(source => source.field + ':' + normalizedWordPrompt(source.content)));
    return [...explicit, ...inferredWordSources(item).filter(source => !seen.has(source.field + ':' + normalizedWordPrompt(source.content)))].map(source => {
      const word = currentWordSourceIndex().find(entry => String(entry.word.id) === String(source.wordId))?.word;
      return word ? { ...source, author: word.author || '', sourceUrl: word.sourceUrl || '', name: word.name || '' } : source;
    });
  }

  function useWord(id) {
    const word = Words.words().find(item => item.id === id);
    if (!word) return;
    Folders.recordLibraryUse('words', word.id);
    if (word.kind === 'bundle') {
      const bundle = Words.bundleData(word);
      if (bundle.negativePrompt !== undefined) characterNegativeSuffix = '';
      ['artistPrompt', 'positivePrompt', 'negativePrompt'].forEach(key => {
        if (bundle[key] !== undefined) { $(key).value = bundle[key]; trackWordSource(word, key, bundle[key]); }
      });
    } else {
      if (word.kind === 'negative') characterNegativeSuffix = '';
      $(`${word.kind}Prompt`).value = word.content || '';
      trackWordSource(word, `${word.kind}Prompt`, word.content || '');
      if (word.kind === 'scene') setAutoSceneTag(word.name);
    }
    if (word.kind === 'artist' || word.kind === 'bundle') syncArtistRecipe();
    resetSeedForSource(word);
    saveSettings();
    toast('已放入创作台');
  }

  $('rescaleSlider').oninput = () => {
    $('cfgRescale').value = $('rescaleSlider').value;
    $('cfgRescale').dispatchEvent(new Event('input', { bubbles: true }));
  };
  $('model').addEventListener('change', () => { updateModelUI(); saveSettings(); });
  $('characterPrompt').addEventListener('input', () => {
    const ids = selectedCharacterIds();
    if (!ids.length && !$('characterPrompt').hidden) return;
    const remaining = Characters.characters().filter(person => ids.includes(person.id) &&
      promptContainsWord($('characterPrompt').value, Characters.characterPrompt(person), true));
    SceneRoles.restore({}, remaining.map(person => person.id));
  });
  settingFields.forEach(id => {
    const element = $(id);
    if (!element || id === 'recipeSelect' || id === 'model' || id === 'apiMode') return;
    element.addEventListener('input', saveSettings);
    element.addEventListener('change', saveSettings);
  });
  // A preset and the manually remembered credential have separate lifetimes.

  $('copyAllBtn').onclick = () => copyText(fullPrompt());

  $('testPresetBtn').onclick = () => {
    regularSampling = null;
    manualSteps = null;
    reusedImagePrompt = null;
    $('model').value = 'nai-diffusion-5-full';
    $('size').value = '512x768';
    $('steps').value = '28';
    $('scale').value = '7';
    $('cfgRescale').value = '0';
    $('decrisper').checked = false;
    $('sampler').value = 'k_euler_ancestral';
    $('noiseSchedule').value = 'karras';
    $('varietyPlus').checked = false;
    if (!$('scenePrompt').value.trim()) $('scenePrompt').value = '1girl, simple background';
    updateModelUI();
    saveSettings();
    toast('已套用 V5 Full 小尺寸 28 步测试参数');
  };

  function reuseArtwork(item) {
    if (item.model && item.model !== 'nai-diffusion-5-full-medium') restoreRegularSampling();
    characterNegativeSuffix = '';
    resetSeedForSource(item, false);
    trackedWordSources = structuredClone(Array.isArray(item.wordSources) ? item.wordSources : inferredWordSources(item));
    sceneLinks = [];
    if ($('enableVibe').checked) Vibes.restoreVibeSelection(item.vibes || [], item.model);
    const raw = item.sourcePrompt || '';
    const captions = Array.isArray(item.characterCaptions?.positive)
      ? item.characterCaptions : imageCharacterCaptions(item.rawMetadata?.parsed);
    for (const key of ['scenePrompt', 'clothingPrompt', 'characterPrompt', 'artistPrompt', 'positivePrompt', 'negativePrompt']) {
      $(key).value = item[key] || '';
    }
    if (item.imported && raw && item.scenePrompt === raw) $('scenePrompt').value = '';
    if (captions.positive.length) $('characterPrompt').value = captions.positive.map(caption => caption.char_caption).filter(Boolean).join(', ');
    if (item.imported && raw && item.artistPrompt === undefined && item.positivePrompt === undefined) $('positivePrompt').value = raw;
    const ids = Characters.inferredArtworkCharacterIds(item);
    SceneRoles.restore(item, ids);
    const split = extractArtistPrompt(raw);
    const originalSplit = raw && $('artistPrompt').value === split.artist && $('positivePrompt').value === split.remaining;
    const separate = captions.positive.length > 0;
    const restoredOrder = promptOrder.restore(promptOrder.forArtwork(item));
    reusedImagePrompt = {
      raw: (originalSplit ? raw : item.baseCaption) || '',
      parts: JSON.stringify(orderedPromptParts(separate)),
      characterText: $('characterPrompt').value, captions
    };
    const params = item.imported && item.rawMetadata?.parsed
      ? { model: item.model, size: item.size, ...ImageDialog.reportedImageValues({ text: { metadata: item.rawMetadata.parsed } }) } : item;
    ['model', 'size', 'steps', 'scale', 'sampler', 'noiseSchedule'].forEach(key => {
      const value = params[key], field = $(key);
      if (value === undefined || value === null || value === '') return;
      if (field.options && !Array.from(field.options).some(option => option.value === String(value))) return;
      const previous = field.value;
      field.value = value;
      if (!field.value || !field.checkValidity()) field.value = previous;
      else if (key === 'steps') manualSteps = null;
    });
    if (typeof item.baseNegativePrompt === 'string') $('negativePrompt').value = item.baseNegativePrompt;
    $('tags').value = (Array.isArray(item.tags) ? item.tags : splitTags(item.tags)).join(', ');
    setSelectedCharacterIds(ids);
    $('transparentBg').checked = Boolean(item.transparentBg);
    $('varietyPlus').checked = item.varietyPlus === true;
    $('cfgRescale').value = params.cfgRescale ?? item.cfgRescale ?? 0;
    $('decrisper').checked = (params.decrisper ?? item.decrisper) === true;
    $('recipeSelect').value = item.recipeId || '';
    updateActiveRecipeLabel();
    updateModelUI();
    saveSettings();
    if (restoredOrder) toast('图片配方已带回创作台');
  }

  function restoredCaptions(text) {
    return reusedImagePrompt?.characterText === text ? reusedImagePrompt.captions : null;
  }

  function resetCharacterSuffix() { characterNegativeSuffix = ''; }
  function discardReusedPrompt() { reusedImagePrompt = null; }

  return Object.freeze({
    restoredCaptions, resetCharacterSuffix, discardReusedPrompt, updateModelUI,
    renderRecipeOptions, currentWordSourceIndex, inferredWordSources, WORD_PROMPT_FIELDS,
    promptContainsWord, saveSettings, updateActiveCharacterLabel, setSelectedCharacterIds,
    baseNegativePrompt, applyRecipe, updateActiveRecipeLabel, selectedCharacterIds, useWord,
    reuseArtwork, trackWordSource, sceneMarkerAdded, syncArtistRecipe, resetSeedForSource,
    selectedPromptCharacters, syncCharacterNegativePrompt, collectedWordSources, fullPrompt,
    seedReference, buildWordSourceIndex, loadSettings,
  });
})();
