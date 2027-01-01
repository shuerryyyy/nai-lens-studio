'use strict';

const Recipes = (() => {
  // Recipe editor, cards and inspector. The active creation recipe belongs to Workbench.
  let currentGalleryRecipeId = '';

  function setRecipeSelectValue(select, value = '', label = value) {
    select.querySelector('[data-custom-option]')?.remove();
    if (value && !Array.from(select.options).some(option => option.value === value)) {
      const option = new Option(label, value);
      option.dataset.customOption = '';
      select.add(option);
    }
    select.value = value;
  }

  function fillRecipeEditor(recipe = {}, useDefaults = false) {
    const hasLook = SceneRoles.snapshot().characterRows.some(row => row.formId || row.outfitId || row.styleIds?.length);
    $('recipeLooksWrap').hidden = !hasLook;
    $('recipeLooks').checked = false;
    const params = recipe.defaultParams || {};
    $('recipeEditId').value = recipe.id || '';
    $('recipeName').value = recipe.name || '';
    $('recipeArtist').value = recipe.artistPrompt || '';
    $('recipePositive').value = recipe.positivePrompt || '';
    $('recipeNegative').value = recipe.negativePrompt || '';
    $('recipeTags').value = (recipe.tags || []).join(', ');
    $('recipeAuthor').value = recipe.author || '';
    $('recipeNote').value = recipe.note || '';
    $('recipeSourceUrl').value = recipe.sourceUrl || '';
    const steps = $('recipeSteps');
    steps.max = Math.max(50, Number(params.steps) || 0);
    steps.value = Number(params.steps) || (useDefaults ? 28 : '');
    const scale = $('recipeScale');
    scale.max = Math.max(20, Number(params.scale) || 0);
    scale.step = useDefaults ? '0.1' : 'any';
    scale.value = params.scale ?? '';
    $('recipeCfgRescale').value = params.cfgRescale ?? '';
    $('recipeDecrisper').value = typeof params.decrisper === 'boolean' ? String(params.decrisper) : '';
    setRecipeSelectValue($('recipeModel'), params.model || '');
    const sampler = params.sampler || (useDefaults ? 'k_euler_ancestral' : '');
    setRecipeSelectValue($('recipeSampler'), sampler, samplerName(sampler));
    const noiseSchedule = $('recipeNoiseSchedule');
    noiseSchedule.replaceChildren(noiseSchedule.options[0], ...Array.from($('noiseSchedule').options, option => option.cloneNode(true)));
    setRecipeSelectValue(noiseSchedule, params.noiseSchedule || '');
    $('recipeVarietyPlus').value = typeof params.varietyPlus === 'boolean' ? String(params.varietyPlus) : '';
  }

  function openRecipeEditor(recipe = null, prefillCurrent = false) {
    ImageImport.resetImageImport();
    ImageImport.updateImportMode();
    $('recipeDialogTitle').textContent = recipe ? '编辑配方档案' : '新建配方档案';
    $('saveRecipeBtn').disabled = false;
    const draft = prefillCurrent ? {
      artistPrompt: $('artistPrompt').value,
      positivePrompt: $('positivePrompt').value,
      negativePrompt: Workbench.baseNegativePrompt(),
      tags: splitTags($('tags').value),
      defaultParams: Generation.collectMeta()
    } : {};
    fillRecipeEditor(recipe || draft, !recipe);
    $('recipeLooks').checked = prefillCurrent && !$('recipeLooksWrap').hidden;
    openLibraryEditor('recipeDialog', 'recipeName');
  }

  $('newRecipeBtn').onclick = () => openRecipeEditor(null, true);
  $('galleryNewRecipeBtn').onclick = () => openRecipeEditor();

  function readRecipeEditor(old, initialParams) {
    const now = Date.now();
    return {
      ...old,
      ...($('recipeLooks').checked && !ImageImport.active ? SceneRoles.snapshot(null,true) : {}),
      id: old?.id || makeId(),
      name: $('recipeName').value.trim(),
      artistPrompt: $('recipeArtist').value.trim(),
      positivePrompt: $('recipePositive').value.trim(),
      negativePrompt: $('recipeNegative').value.trim(),
      tags: splitTags($('recipeTags').value),
      author: $('recipeAuthor').value.trim(),
      note: $('recipeNote').value.trim(),
      sourceUrl: $('recipeSourceUrl').value.trim(),
      coverArtworkId: old?.coverArtworkId || null,
      createdAt: old?.createdAt || now,
      updatedAt: now,
      manualOrder: old?.manualOrder ?? -now,
      defaultParams: {
        ...initialParams,
        model: $('recipeModel').value || undefined,
        cfgRescale: $('recipeCfgRescale').value === '' ? undefined : $('recipeCfgRescale').valueAsNumber,
        decrisper: $('recipeDecrisper').value === '' ? undefined : $('recipeDecrisper').value === 'true',
        scale: $('recipeScale').value.trim() === '' ? undefined : Number($('recipeScale').value),
        steps: $('recipeSteps').value === '' ? undefined : Number($('recipeSteps').value),
        sampler: $('recipeSampler').value || undefined,
        noiseSchedule: $('recipeNoiseSchedule').value || undefined,
        varietyPlus: $('recipeVarietyPlus').value === '' ? undefined : $('recipeVarietyPlus').value === 'true'
      }
    };
  }

  $('recipeForm').onsubmit = async event => {
    event.preventDefault();
    const submit = $('saveRecipeBtn');
    if (submit.disabled) return;
    if (ImageImport.active) return ImageImport.saveImageImport();
    submit.disabled = true;
    let saved = false;
    try {
      const id = $('recipeEditId').value;
      const old = id ? await StudioStorage.dbGet('recipes', id) : null;
      if (id && (!old || old.deletedAt)) throw new Error('配方已被删除，请重新打开编辑器');
      const recipe = readRecipeEditor(old, old?.defaultParams || Library.pickParams(Generation.collectMeta()));
      await StudioStorage.dbPut('recipes', recipe);
      saved = true;
      closeDialog('recipeDialog');
      await Library.refreshData({ recipesOnly: true });
      Workbench.applyRecipe(Library.recipes.find(item => item.id === recipe.id));
      toast(id ? '配方已更新' : '配方档案已创建');
    } catch (error) { toast(saved ? `配方已保存，但后续更新未完成：${error.message}。请刷新查看。` : `操作失败：${error.message}`); }
    finally { submit.disabled = false; }
  };

  function recipeCopyRow(label, value, key) {
    return `<div class="recipe-copy-row"><header><b>${label}</b><button class="copy-btn with-text" data-recipe-copy="${key}">${icon('copy')}<span>复制</span></button></header><p>${escapeHTML(value || '—')}</p></div>`;
  }

  function coverFor(recipe) {
    if (recipe.virtualKind === 'search') return Library.artworks.find(item => recipe.artworkIds.includes(item.id)) || null;
    if (recipe.virtual) return Library.artworks.find(item => !item.recipeId) || null;
    return Library.artworks.find(item => item.id === recipe.coverArtworkId && item.recipeId === recipe.id)
      || Library.artworks.find(item => item.recipeId === recipe.id)
      || null;
  }

  function restoreRecipeInspectorHome() {
    const inspector = $('recipeInspector');
    const grid = $('recipeGrid');
    if (inspector && grid?.contains(inspector)) grid.parentElement.appendChild(inspector);
  }

  function collapseRecipeInspector() {
    currentGalleryRecipeId = '';
    const inspector = $('recipeInspector');
    restoreRecipeInspectorHome();
    inspector.hidden = true;
    $('recipeGrid').querySelectorAll('[data-recipe-id]').forEach(button => button.classList.remove('active'));
  }

  function useRecipeInStudio(recipe) {
    Workbench.applyRecipe(recipe);
    toast('配方已放入创作台');
  }

  function renderRecipes() {
    updateSortIcon($('gallerySort'));
    if (!StudioStorage.ready) return;
    restoreRecipeInspectorHome();
    const query = $('gallerySearch').value.trim().toLowerCase();
    const views = sortLibraryRecords(Library.recipeViews(), $('gallerySort').value);
    const authors = new Set(Library.recipes.map(recipe => String(recipe.author || '').trim().toLowerCase()).filter(Boolean));
    const matchingAuthors = new Set([...authors].filter(author => authors.has(query) ? author === query : query && author.includes(query)));
    const authorSearch = matchingAuthors.size > 0;
    const matchingArtworks = query && !authorSearch ? Library.artworks.filter(item => Library.artworkSearchText(item).includes(query)) : [];
    const matchingRecipeIds = new Set(matchingArtworks.map(item => item.recipeId || '__uncategorized__'));
    let list = views.filter(recipe => authorSearch ? matchingAuthors.has(String(recipe.author || '').trim().toLowerCase()) : !query || matchingRecipeIds.has(recipe.id) || [
      recipe.name, recipe.artistPrompt, recipe.positivePrompt, recipe.negativePrompt,
      recipe.author, recipe.note, recipe.sourceUrl, ...(recipe.tags || [])
    ].join(' ').toLowerCase().includes(query));
    if (SelectionTools.selecting('recipes')) list = list.filter(recipe => !recipe.virtual);
    if (query && matchingArtworks.length && !SelectionTools.selecting('recipes')) {
      const searchView = {
        id: '__search__', name: `图片搜索：${$('gallerySearch').value.trim()}`, artistPrompt: '',
        positivePrompt: '', negativePrompt: '', tags: [`${matchingArtworks.length} 张命中`], virtual: true,
        virtualKind: 'search', artworkIds: matchingArtworks.map(item => item.id)
      };
      list.unshift(searchView);
      views.unshift(searchView);
      currentGalleryRecipeId = searchView.id;
    } else if (currentGalleryRecipeId === '__search__') currentGalleryRecipeId = '';
    if (Backup.workspace) list = list.filter(item => Backup.workspace.includes('recipes', item));
    SelectionTools.renderAuthorSelection('recipes', list.filter(recipe => !recipe.virtual).map(recipe => recipe.id));
    const grid = $('recipeGrid');
    grid.classList.toggle('recipe-selection-mode', SelectionTools.selecting('recipes'));
    if (!list.length) {
      grid.innerHTML = `<div class="empty"><div><b>${Library.recipes.length ? '没有匹配的配方' : '还没有配方档案'}</b><span>解析一张 NovelAI PNG，或手动建立第一份画师配方。</span><div class="empty-recipe-call"><button class="secondary" id="emptyImport">解析图片</button><button class="primary" id="emptyCreate">新建配方</button></div></div></div>`;
      $('emptyImport').onclick = () => ImageImport.chooseRecipeImage();
      $('emptyCreate').onclick = () => openRecipeEditor();
    } else {
      grid.innerHTML = list.map(recipe => {
        const cover = coverFor(recipe);
        const count = Library.artworksForView(recipe).length;
        const visual = cover
          ? `<img class="recipe-cover" data-art-thumb="${cover.id}" alt="${escapeHTML(recipe.name)}封面">`
          : '<div class="recipe-cover empty-cover">等待第一张立图</div>';
        return `<article class="recipe-tile"><button type="button" class="recipe-card${currentGalleryRecipeId === recipe.id ? ' active' : ''}${SelectionTools.selecting('recipes') && SelectionTools.hasRecord('recipes', recipe.id) ? ' selected' : ''}" ${SelectionTools.selecting('recipes') ? `aria-pressed="${SelectionTools.hasRecord('recipes', recipe.id)}"` : ''} data-recipe-id="${escapeHTML(recipe.id)}">${SelectionTools.selecting('recipes') ? `<span class="select-mark" aria-hidden="true">${icon('check')}</span>` : ''}${visual}${cardCaption(recipe, count)}</button>${quickUseButton(recipe, 'recipes')}</article>`;
      }).join('');
      grid.querySelectorAll('[data-quick-use]').forEach(button => {
        button.onclick = () => useRecipeInStudio(list.find(recipe => String(recipe.id) === button.dataset.quickUse));
      });
      grid.querySelectorAll('[data-recipe-id]').forEach(button => {
        button.onclick = () => SelectionTools.selecting('recipes') ? SelectionTools.toggleAuthorSelection('recipes', button.dataset.recipeId) : currentGalleryRecipeId === button.dataset.recipeId ? collapseRecipeInspector() : inspectRecipe(list.find(recipe => recipe.id === button.dataset.recipeId));
      });
    }
    Folders.groupRenderedLibrary('recipes', list, grid, '.recipe-tile');
    if (currentGalleryRecipeId && !SelectionTools.selecting('recipes')) {
      const fresh = list.find(recipe => recipe.id === currentGalleryRecipeId);
      if (fresh) inspectRecipe(fresh);
      else collapseRecipeInspector();
    }
  }

  function inspectRecipe(recipe) {
    if (!recipe) return;
    currentGalleryRecipeId = recipe.id;
    const inspector = $('recipeInspector');
    inspector.hidden = false;
    inspector.classList.remove('detail-enter');
    void inspector.offsetWidth;
    const images = Library.artworksForView(recipe);
    inspector.className = 'sheet recipe-inspector detail-enter' + (recipe.virtual ? ' virtual-inspector' : '');
    inspector.setAttribute('aria-label', recipe.name);
    const recipeTools = recipe.virtualKind === 'search'
      ? '<div class="tools"><button class="secondary" id="clearGallerySearch" type="button">清空搜索</button></div>'
      : recipe.virtual
      ? `<button class="secondary" id="organizeFirst" type="button">${icon("plus")}新建配方</button>`
      : `<div class="tools">${recordTimeButton(recipe)}${extraCardTags(recipe)}<button class="secondary" id="moveRecipeFront" type="button">移到最前</button><button class="icon-btn${recipe.favorite ? ' favorite-active' : ''}" id="favoriteRecipe" type="button" aria-label="${recipe.favorite ? '取消收藏' : '收藏'}配方" aria-pressed="${Boolean(recipe.favorite)}">${icon('star')}</button><button class="icon-btn" id="editRecipe" type="button" aria-label="编辑配方">${icon('settings')}</button></div>`;
    const reusable = recipe.virtualKind === 'search'
      ? '<p class="security-note">集中展示命中图片标签、标题、画面提示词或所属配方的结果。打开图片可以继续补标签。</p>'
      : recipe.virtual ? '<p class="security-note">这里收纳尚未归入配方的图片。打开任一图片即可移动、复制或删除。</p>'
      : `<div class="recipe-copy-list">${recipeCopyRow('画师串', recipe.artistPrompt, 'artistPrompt')}${recipeCopyRow('正面提示词', recipe.positivePrompt, 'positivePrompt')}${recipeCopyRow('负面提示词', recipe.negativePrompt, 'negativePrompt')}</div>${recipe.author || recipe.note || recipe.sourceUrl ? `<div class="recipe-notes"><b>作者、备注与来源</b>${recipe.author ? `<p>作者：${escapeHTML(recipe.author)}</p>` : ''}${recipe.note ? `<p>${escapeHTML(recipe.note)}</p>` : ''}${safeHttpUrl(recipe.sourceUrl) ? `<a class="source-link" href="${escapeHTML(safeHttpUrl(recipe.sourceUrl))}" target="_blank" rel="noopener noreferrer">打开来源链接</a>` : recipe.sourceUrl ? `<p>${escapeHTML(recipe.sourceUrl)}</p>` : ''}</div>` : ''}`;
    const deleteAction = recipe.virtual ? '' : '<button class="danger-btn" id="deleteRecipe" type="button">删除配方</button>';
    const imageIds = images.map(item => item.id);
    const selectionTools = `<button class="mini-action" id="selectRecipeImages" type="button">${SelectionTools.selectingImages ? '退出多选' : '多选'}</button>`;
    inspector.innerHTML = `${recipe.virtual ? "" : recipeTools}${reusable}<div class="recipe-images-head"><b>立图 · ${images.length}</b><div class="tools">${recipe.virtual ? recipeTools : ""}${selectionTools}${recipe.virtualKind === 'search' ? '' : '<button class="mini-action" id="importIntoRecipe" type="button">导入图片</button>'}${deleteAction}</div></div>${SelectionTools.batchBarHTML(imageIds)}<div class="recipe-images${images.length <= 3 ? ' single-row' : ''}${SelectionTools.selectingImages ? ' selection-mode' : ''}">${images.map(item => `<button class="recipe-image${SelectionTools.hasArtwork(item.id) ? ' selected' : ''}" data-image-id="${item.id}" aria-label="${SelectionTools.selectingImages ? '选择' : '查看'}${escapeHTML(item.title || '图片')}">${SelectionTools.selectionMark(item)}<img draggable="false" loading="lazy" decoding="async" data-art-thumb="${item.id}" alt="${escapeHTML(item.title || recipe.name)}">${SelectionTools.selectingImages ? '' : '<span class="recipe-image-more" aria-hidden="true">•••</span>'}</button>`).join('') || '<div class="empty-inline">还没有立图。去创作台生成，或导入外部 PNG。</div>'}</div>`;
    $('selectRecipeImages').onclick = () => SelectionTools.setArtworkSelectionMode(!SelectionTools.selectingImages);
    SelectionTools.bindBatchBar(inspector, imageIds);
    inspector.querySelectorAll('[data-recipe-copy]').forEach(button => {
      button.onclick = () => copyText(recipe[button.dataset.recipeCopy] || '', button, `已复制${button.dataset.recipeCopy === 'artistPrompt' ? '画师串' : button.dataset.recipeCopy === 'positivePrompt' ? '正面词' : '负面词'}`);
    });
    if (recipe.virtualKind === 'search') {
      $('clearGallerySearch').onclick = () => { $('gallerySearch').value = ''; renderRecipes(); };
    } else if (recipe.virtual) {
      $('organizeFirst').onclick = () => openRecipeEditor();
      $('importIntoRecipe').onclick = () => ImageImport.chooseRecipeImage();
    } else {
      $('moveRecipeFront').onclick = () => moveRecipeToFront(recipe).catch(error => toast(error.message));
      $('favoriteRecipe').onclick = async () => {
      try {
        const updated = await StudioStorage.patchRecipe(recipe.id, current => ({ favorite: !current.favorite, updatedAt: Date.now() }));
        await Library.refreshData({ recipesOnly: true });
        inspectRecipe(Library.recipes.find(item => item.id === recipe.id));
        toast(updated.favorite ? '已收藏配方' : '已取消收藏');
      } catch (error) { toast(`保存失败：${error.message}`); }
      };
      $('editRecipe').onclick = () => openRecipeEditor(recipe);
      $('importIntoRecipe').onclick = () => ImageImport.chooseRecipeImage(recipe.id);
      $('deleteRecipe').onclick = () => deleteRecipe(recipe).catch(error => toast(error.message));
    }
    inspector.querySelectorAll('[data-image-id]').forEach(button => Library.bindImageAction(button, Number(button.dataset.imageId)));
    const grid = $('recipeGrid');
    grid.querySelectorAll('[data-recipe-id]').forEach(button => button.classList.toggle('active', button.dataset.recipeId === recipe.id));
    if (matchMedia('(max-width:1100px)').matches) {
      const card = grid.querySelector('.recipe-card.active');
      (card?.closest('.folder-item') || card?.closest('.recipe-tile'))?.after(inspector);
    } else {
      restoreRecipeInspectorHome();
    }
  }

  async function moveRecipeToFront(recipe) {
    const ranks = Library.recipes.filter(item => item.id !== recipe.id).map(manualLibraryRank);
    await StudioStorage.patchRecipe(recipe.id, () => ({ manualOrder: (ranks.length ? Math.min(...ranks) : 0) - 1, updatedAt: Date.now() }));
    $('gallerySort').value = 'manual';
    Workbench.saveSettings();
    await Library.refreshData({ recipesOnly: true });
    inspectRecipe(Library.recipes.find(item => item.id === recipe.id));
    toast('已切换为手动顺序，并把这份配方移到最前');
  }

  function deleteRecipe(recipe) { return deleteRecipes([recipe]); }

  async function deleteRecipes(records) {
    if (!records.length) return;
    const ids = new Set(records.map(recipe => recipe.id));
    const count = Library.artworks.filter(item => ids.has(item.recipeId)).length;
    const label = ids.size === 1 ? `配方“${records[0].name}”` : `所选的 ${ids.size} 份配方`;
    if (!confirm(`将${label}移入回收站？${count} 张图片仍保留，恢复配方后重新显示关联。`)) return;
    await StudioStorage.changeTrash('recipes', [...ids], 'move');
    if (ids.has($('recipeSelect').value)) {
      $('recipeSelect').value = '';
      Workbench.updateActiveRecipeLabel();
      Workbench.saveSettings();
    }
    SelectionTools.resetAuthorSelection('recipes');
    collapseRecipeInspector();
    await Library.refreshData();
    toast(`已删除 ${ids.size} 份配方，图片已保留`);
  }

  $('gallerySearch').addEventListener('input', debounce(renderRecipes));
  $('gallerySort').addEventListener('change', renderRecipes);

  return Object.freeze({
    renderRecipes, collapseRecipeInspector, deleteRecipes, fillRecipeEditor, readRecipeEditor,
    inspectRecipe,
  });
})();
