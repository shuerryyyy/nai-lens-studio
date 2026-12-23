'use strict';

const WordGallery = (() => {
  /* Two views share the existing word records, controls and image library. */

  const WORD_FORMAT_KEY = 'nai_studio_word_format_v1';
  let wordGalleryImages = new Map();
  let wordGalleryArtworks = null, wordGallerySourceIndex = null;

  function resetWordGalleryInspector() {
    const inspector = $('wordInspector');
    if (inspector.parentElement !== $('wordGalleryLayout')) $('wordGalleryLayout').append(inspector);
    inspector.hidden = true;
    inspector.replaceChildren();
  }

  function wordLibraryFormat() {
    try { return localStorage.getItem(WORD_FORMAT_KEY) === 'gallery' ? 'gallery' : 'list'; }
    catch { return 'list'; }
  }

  $('wordLibraryFormat').value = wordLibraryFormat();
  $('wordLibraryFormat').onchange = () => {
    try { localStorage.setItem(WORD_FORMAT_KEY, $('wordLibraryFormat').value); }
    catch { $('wordLibraryFormat').value = wordLibraryFormat(); toast('无法保存散词库格式，请检查浏览器存储空间'); return; }
    Words.renderWords();
  };

  function updateWordGalleryImages() {
    const index = Workbench.currentWordSourceIndex();
    if (wordGalleryArtworks === Library.artworks && wordGallerySourceIndex === index) return;
    wordGalleryArtworks = Library.artworks;
    wordGallerySourceIndex = index;
    wordGalleryImages = buildWordGalleryImages(Library.artworks, index);
  }

  function buildWordGalleryImages(images, index) {
    const byWord = new Map(index.map(({ word }) => [String(word.id), []]));
    const sceneIds = new Set(index.filter(({ word }) => word.kind === 'scene').map(({ word }) => String(word.id)));
    for (const image of images) {
      const sources = Array.isArray(image.wordSources) ? image.wordSources : Workbench.inferredWordSources(image, index);
      const ids = new Set([...sources.map(source => String(source?.wordId || '')), ...(Array.isArray(image.exampleWordIds) ? image.exampleWordIds.map(String) : [])]);
      if (image.sceneWordId) {
        for (const id of ids) if (sceneIds.has(id)) ids.delete(id);
        ids.add(String(image.sceneWordId));
      }
      for (const id of ids) byWord.get(id)?.push(image);
    }
    return byWord;
  }

  function renderWordGallery(list) {
    updateWordGalleryImages();
    $('wordList').innerHTML = list.map(word => {
      const images = wordGalleryImages.get(String(word.id));
      const selected = SelectionTools.selecting('words') && SelectionTools.hasRecord('words', word.id);
      const active = !SelectionTools.selecting('words') && Words.expandedId === String(word.id);
      const visual = images.length
        ? `<img class="recipe-cover" loading="lazy" decoding="async" data-art-thumb="${images[0].id}" alt="${escapeHTML(word.name)}例图">`
        : '<div class="recipe-cover empty-cover">等待第一张立图</div>';
      return `<article class="word-gallery-card"><button class="recipe-card${active ? ' active' : ''}${selected ? ' selected' : ''}" type="button" data-word-gallery-id="${escapeHTML(word.id)}" ${SelectionTools.selecting('words') ? `aria-pressed="${selected}"` : `aria-expanded="${active}" aria-controls="wordInspector"`}>${SelectionTools.selecting('words') ? `<span class="select-mark" aria-hidden="true">${icon('check')}</span>` : ''}${visual}${cardCaption(word, images.length)}</button>${quickUseButton(word, 'words')}<div class="word-actions"></div></article>`;
    }).join('') || '<div class="empty"><div><b>散词库还是空的</b><span>保存单独词条，或用结构化表单保存整套配方。</span></div></div>';
    $('wordList').querySelectorAll('[data-quick-use]').forEach(button => {
      button.onclick = () => Workbench.useWord(button.dataset.quickUse);
    });
    $('wordList').querySelectorAll('[data-word-gallery-id]').forEach(button => button.onclick = () => {
      const id = button.dataset.wordGalleryId;
      if (SelectionTools.selecting('words')) { SelectionTools.toggleAuthorSelection('words', id); return; }
      Words.toggleWord(id);
      renderWordGalleryInspector(list);
      Words.bindWordActions();
      button.focus({ preventScroll: true });
    });
  }

  function renderWordGalleryInspector(list) {
    resetWordGalleryInspector();
    if (SelectionTools.selecting('words')) return;
    $('wordList').querySelectorAll('[data-word-gallery-id]').forEach(button => {
      const active = button.dataset.wordGalleryId === Words.expandedId;
      button.classList.toggle('active', active);
      button.setAttribute('aria-expanded', String(active));
    });
    const word = list.find(item => String(item.id) === Words.expandedId);
    if (!word) return;
    const images = wordGalleryImages.get(String(word.id)) || [];
    const ids = images.map(item => item.id);
    const inspector = $('wordInspector');
    inspector.hidden = false;
    inspector.setAttribute('aria-label', `${word.name}的内容和例图`);
    inspector.innerHTML = `${Words.wordRowHTML(word, true)}<div class="recipe-images-head"><b>立图 · ${images.length}</b><div class="tools"><button class="mini-action" id="selectWordImages" type="button">${SelectionTools.selectingImages ? '退出多选' : '多选'}</button><button class="mini-action" id="importWordExample" type="button">导入例图</button></div></div>${SelectionTools.batchBarHTML(ids)}<div class="recipe-images${images.length <= 3 ? ' single-row' : ''}${SelectionTools.selectingImages ? ' selection-mode' : ''}">${images.map(item => `<button class="recipe-image${SelectionTools.hasArtwork(item.id) ? ' selected' : ''}" data-image-id="${item.id}" aria-label="${SelectionTools.selectingImages ? '选择' : '查看'}${escapeHTML(item.title || '图片')}">${SelectionTools.selectionMark(item)}<img draggable="false" loading="lazy" decoding="async" data-art-thumb="${item.id}" alt="${escapeHTML(item.title || word.name)}">${SelectionTools.selectingImages ? '' : '<span class="recipe-image-more" aria-hidden="true">•••</span>'}</button>`).join('') || '<div class="empty-inline">还没有立图。使用这个词条生成，或导入例图。</div>'}</div>`;
    if (matchMedia('(max-width:1100px)').matches) $('wordList').querySelector(`[data-word-gallery-id="${CSS.escape(String(word.id))}"]`).closest('.word-gallery-card').after(inspector);
    $('selectWordImages').onclick = () => SelectionTools.setArtworkSelectionMode(!SelectionTools.selectingImages);
    $('importWordExample').onclick = () => { $('wordExampleFile').dataset.wordId = word.id; $('wordExampleFile').click(); };
    inspector.querySelectorAll('[data-image-id]').forEach(button => Library.bindImageAction(button, Number(button.dataset.imageId)));
    SelectionTools.bindBatchBar(inspector, ids);
  }

  $('wordExampleFile').onchange = event => {
    const file = event.target.files[0], id = event.target.dataset.wordId;
    event.target.value = '';
    if (file && id) ImageImport.beginImageImport(file, '', id);
  };

  // One setting for both image grids, including folders. Follow the original breakpoints until customized.
  const cardColumns = $('cardColumns');
  const columnsKey = 'nai_studio_card_columns_v1';
  const narrowGrid = matchMedia('(max-width:760px), (max-width:1100px) and (pointer:coarse)');
  const mediumGrid = matchMedia('(max-width:1100px)');
  function displayColumns(count) {
    cardColumns.value = String(count);
    $('columnCount').textContent = `每行 ${count} 张`;
    document.documentElement.style.setProperty('--library-columns', count);
    document.documentElement.dataset.denseCards = String(count >= 5 || (narrowGrid.matches && count >= 3));
  }
  function loadColumns() {
    let count;
    try { count = Number(localStorage.getItem(columnsKey)); } catch { /* Keep responsive defaults. */ }
    displayColumns(Number.isInteger(count) && count >= 2 && count <= 8 ? count : narrowGrid.matches ? 2 : mediumGrid.matches ? 3 : 4);
  }
  cardColumns.oninput = () => displayColumns(cardColumns.valueAsNumber);
  cardColumns.onchange = () => {
    try { localStorage.setItem(columnsKey, cardColumns.value); }
    catch { toast('列数只在本次打开时生效'); }
  };
  narrowGrid.addEventListener('change', loadColumns);
  mediumGrid.addEventListener('change', loadColumns);
  loadColumns();

  function resetIndex() {
    wordGalleryArtworks = null;
    wordGallerySourceIndex = null;
    wordGalleryImages.clear();
  }

  return Object.freeze({
    resetIndex, WORD_FORMAT_KEY, displayColumns, wordLibraryFormat, resetWordGalleryInspector,
    renderWordGallery, renderWordGalleryInspector, buildWordGalleryImages,
  });
})();
