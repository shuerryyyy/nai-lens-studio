'use strict';

const Gallery = (() => {
  // Image grid, paging observer and filters. The active image belongs to ImageDialog.
  async function deleteLibraryTag(tag) {
    const affected = Library.artworks.filter(item => (item.tags || []).includes(tag));
    if (!affected.length) return;
    if (!confirm(`删除图片标签“${tag}”？\n\n它会从 ${affected.length} 张图片中移除，但不会删除图片。`)) return;
    const updated = await StudioStorage.changeGalleryArtworks(affected.map(item => item.id), item => ({ tags: (item.tags || []).filter(value => value !== tag) }));
    await Library.refreshData();
    toast(`已从 ${updated.length} 张图片中删除标签“${tag}”`);
  }

  function restoreLibraryResultsHome() {
    const results = $('libraryResults');
    const shell = $('libraryShell');
    if (results && shell && results.parentElement !== shell) shell.appendChild(results);
  }

  let libraryPagerObserver, filteredLibraryImages = [];
  function clearLibraryGrid() {
    libraryPagerObserver?.disconnect();
    if ($('libraryImageGrid').childElementCount) $('libraryImageGrid').replaceChildren();
  }

  function appendLibraryPages(host, records, folderMode) {
    let offset = 0;
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'secondary library-more';
    more.textContent = '加载更多图片';
    const append = () => {
      libraryPagerObserver?.unobserve(more);
      more.remove();
      const chunk = document.createDocumentFragment();
      for (const item of records.slice(offset, offset + 40)) {
        const title = item.title || '未命名镜头';
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'library-image';
        card.classList.toggle('selected', SelectionTools.hasArtwork(item.id));
        card.dataset.libraryImage = item.id;
        card.setAttribute('aria-label', (SelectionTools.selectingImages ? '选择' : '查看') + title);
        card.title = title;
        card.innerHTML = SelectionTools.selectionMark(item) + (item.favorite ? '<span class="library-favorite-mark" aria-label="已收藏">' + icon('star') + '</span>' : '') + '<img decoding="async">';
        const img = card.querySelector('img');
        img.alt = title;
        img.dataset.artOriginal = item.id;
        Backup.workspace?.markImage(card);
        card.onclick = () => Backup.workspace ? Backup.workspace.toggleImage(item.id) : SelectionTools.selectingImages ? SelectionTools.toggleArtworkSelection(item.id) : ImageDialog.openImageDialog(item);
        if (folderMode) {
          const wrapper = document.createElement('div');
          wrapper.className = 'folder-item';
          const move = quietTool('folder-input', '移动到文件夹');
          move.dataset.folderMove = item.id;
          move.onclick = () => Folders.openCollectionMove('artworks', item.id);
          wrapper.append(card, move);
          chunk.append(wrapper);
        } else chunk.append(card);
      }
      offset += 40;
      host.append(chunk);
      if (offset < records.length) {
        host.append(more);
        libraryPagerObserver?.observe(more);
      }
    };
    more.onclick = append;
    if (folderMode && libraryPagerObserver) {
      host.append(more);
      libraryPagerObserver.observe(more);
    } else append();
  }

  function renderImageLibrary() {
    clearLibraryGrid();
    if (!$('view-library').classList.contains('active')) return;
    if (typeof IntersectionObserver !== 'undefined') {
      libraryPagerObserver = new IntersectionObserver(entries => {
        if (!$('view-library').classList.contains('active')) return;
        for (const { target, isIntersecting } of entries) if (isIntersecting && target.isConnected) target.click();
      }, { rootMargin: '200px' });
    }
    const filterList = $('libraryFilterList');
    const imageGrid = $('libraryImageGrid');
    if (!filterList || !imageGrid) return;
    restoreLibraryResultsHome();
    const query = $('librarySearch').value.trim().toLowerCase();
    const characterFacets = query ? galleryCharacterIndex(Library.artworks, Characters.characters()) : null;
    renderGalleryFacets(filterList);
    let images = Library.artworks.filter(item => matchesGalleryFacets(item)).filter(item => !query || [
      Library.artworkSearchText(item), ...characterFacets.get(item).map(([, name]) => name), ...(item.characterNames || []), item.characterName
    ].join(' ').toLowerCase().includes(query));
    if ($('librarySort').value === 'oldest') images = [...images].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    else images = [...images].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (Backup.workspace) images = images.filter(item => Backup.workspace.includes('artworks', item));
    filteredLibraryImages = images;
    $('libraryCount').textContent = `${images.length} 张`;
    $('librarySelectBtn').textContent = SelectionTools.selectingImages ? '退出多选' : '多选';
    $('librarySelectBtn').onclick = () => SelectionTools.setArtworkSelectionMode(!SelectionTools.selectingImages);
    $('libraryBatchBar').innerHTML = SelectionTools.batchBarHTML(images.map(item => item.id));
    SelectionTools.bindBatchBar($('libraryBatchBar'), images.map(item => item.id));
    imageGrid.classList.toggle('single-row', images.length > 0 && images.length <= 3);
    if (!Folders.orderedCollections('artworks').length) {
      imageGrid.classList.remove('folder-mode');
      if (images.length) appendLibraryPages(imageGrid, images, false);
      else imageGrid.innerHTML = '<div class="empty"><div><b>没有符合条件的图片</b><span>可以取消筛选条件，或换个关键词搜索。</span></div></div>';
    } else Folders.groupRenderedLibrary('artworks', images, imageGrid, '.library-image');
    imageGrid.classList.toggle('selection-mode', SelectionTools.selectingImages);
    const results = $('libraryResults');
    results.hidden = false;
    restoreLibraryResultsHome();
  }

  $('librarySearch').addEventListener('input', debounce(renderImageLibrary));
  $('librarySort').addEventListener('change', renderImageLibrary);

  const galleryFacets = { recipe: '', tag: '', model: '', favorite: false };
  $('toggleLibrarySort').onclick = () => {
    const sort = $('librarySort');
    sort.value = sort.value === 'oldest' ? 'newest' : 'oldest';
    sort.dispatchEvent(new Event('change'));
  };
  $('onlyFavorites').onclick = () => {
    galleryFacets.favorite = !galleryFacets.favorite;
    renderImageLibrary();
  };
  $('toggleFilters').onclick = () => {
    const toggle = $('toggleFilters');
    $('galleryFields').hidden = !$('galleryFields').hidden;
    toggle.setAttribute('aria-expanded', String(!$('galleryFields').hidden));
  };

  function galleryCharacterIndex(images, people) {
    const byId = new Map(people.map(person => [String(person.id), person]));
    const aliases = new Map();
    const remember = (name, id) => {
      if (name) aliases.set(name, aliases.has(name) && aliases.get(name) !== id ? null : id);
    };
    people.forEach(person => remember(person.name, String(person.id)));
    const savedNames = item => Array.isArray(item.characterNames) ? item.characterNames : (item.characterName ? [item.characterName] : []);
    for (const item of images) {
      const names = savedNames(item), ids = Backup.artworkCharacterIds(item);
      if (ids.length === names.length) ids.forEach((id, i) => remember(names[i], String(id)));
    }
    return new Map(images.map(item => {
      const names = savedNames(item);
      let ids = Backup.artworkCharacterIds(item);
      if (!ids.length && !names.length) ids = Characters.inferredArtworkCharacterIds(item, people);
      const entries = Array.from({ length: Math.max(ids.length, names.length) }, (_, i) => {
        const id = ids[i] || aliases.get(names[i]);
        return [id ? 'id:' + id : 'name:' + names[i], byId.get(String(id))?.name || names[i]];
      });
      return [item, entries.filter(([, name]) => name)];
    }));
  }
  function matchesGalleryFacets(item) {
    return (!galleryFacets.recipe || (galleryFacets.recipe === '__none__' ? !Library.recipes.some(recipe => recipe.id === item.recipeId) : String(item.recipeId) === galleryFacets.recipe))
      && (!galleryFacets.tag || (item.tags || []).includes(galleryFacets.tag))
      && (!galleryFacets.model || item.model === galleryFacets.model)
      && (!galleryFacets.favorite || Boolean(item.favorite));
  }
  function renderGalleryFacets(host) {
    const oldest = $('librarySort').value === 'oldest';
    const sort = $('toggleLibrarySort');
    sort.innerHTML = icon(oldest ? 'sort-up' : 'sort-down');
    sort.dataset.flatTooltip = oldest ? '最早图片在前，点击切换为最新' : '最新图片在前，点击切换为最早';
    sort.setAttribute('aria-label', sort.dataset.flatTooltip);
    $('onlyFavorites').setAttribute('aria-pressed', String(galleryFacets.favorite));
    const choices = {
      recipe: [['__none__', '未关联配方'], ...Library.recipes.map(item => [String(item.id), item.name])],
      tag: [...new Set(Library.artworks.flatMap(item => item.tags || []))].map(name => [name, name]),
      model: [...new Set(Library.artworks.map(item => item.model).filter(Boolean))].map(name => [name, shortModel(name)])
    };
    const labels = { recipe: '配方', tag: '标签', model: '模型', favorite: '仅收藏' };
    for (const key of Object.keys(choices)) if (galleryFacets[key] && !choices[key].some(([value]) => value === galleryFacets[key])) galleryFacets[key] = '';
    const active = Object.keys(galleryFacets).filter(key => galleryFacets[key]);
    const expanded = $('toggleFilters').getAttribute('aria-expanded') === 'true';
    $('toggleFilters').classList.toggle('filtered', active.some(key => key !== 'favorite'));
    const fields = Object.entries(choices).map(([key, values]) => {
      const options = values.map(([value, label]) => `<option value="${escapeHTML(value)}" ${galleryFacets[key] === value ? 'selected' : ''}>${escapeHTML(label)}</option>`).join('');
      return `<select data-gallery-facet="${key}" aria-label="${labels[key]}"><option value="">全部${labels[key]}</option>${options}</select>`;
    }).join('');
    const chips = active.map(key => {
      const name = key === 'favorite' ? '仅收藏' : labels[key] + '：' + choices[key].find(([value]) => value === galleryFacets[key])[1];
      return `<button class="secondary" type="button" data-clear-facet="${key}" aria-label="取消筛选：${escapeHTML(name)}">${escapeHTML(name)} ${icon('x')}</button>`;
    }).join('');
    host.innerHTML = `<div id="galleryFields" class="gallery-facet-fields" ${expanded ? '' : 'hidden'}>${fields}</div>
      ${active.length ? `<div class="gallery-active-filters">${chips}<div class="facet-actions"><button type="button" class="secondary" id="clearGalleryFacets">清除筛选</button>${galleryFacets.tag ? '<button type="button" id="removeGalleryTag" class="danger-btn">从所有图片移除此标签</button>' : ''}</div></div>` : ''}`;
    host.querySelectorAll('[data-gallery-facet]').forEach(control => control.onchange = () => {
      galleryFacets[control.dataset.galleryFacet] = control.value;
      renderImageLibrary();
    });
    host.querySelectorAll('[data-clear-facet]').forEach(button => button.onclick = () => { const key = button.dataset.clearFacet; galleryFacets[key] = key === 'favorite' ? false : ''; renderImageLibrary(); });
    const clear = host.querySelector('#clearGalleryFacets');
    if (clear) clear.onclick = () => { Object.keys(galleryFacets).forEach(key => galleryFacets[key] = key === 'favorite' ? false : ''); renderImageLibrary(); };
    const remove = host.querySelector('#removeGalleryTag');
    if (remove) remove.onclick = () => deleteLibraryTag(galleryFacets.tag).catch(error => toast(error.message));
  }

  return Object.freeze({
    clearLibraryGrid, renderImageLibrary, galleryCharacterIndex, appendLibraryPages,
    get filteredImages() { return filteredLibraryImages; },
    get favoritesOnly() { return galleryFacets.favorite; },
  });
})();
