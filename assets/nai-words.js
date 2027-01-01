'use strict';

const Words = (() => {
  // Word list and editor. Both list and gallery views share the same expanded word.
  let expandedWordId = '';

  function words() {
    return StudioStorage.libraryForDisplay(WORDS_KEY, 'word');
  }

  function saveWords(list) {
    StudioStorage.writeLocalLibrary(WORDS_KEY, 'word', list);
    renderWords();
  }

  function bundleData(word) {
    if (word.bundle && typeof word.bundle === 'object') return word.bundle;
    try {
      const parsed = JSON.parse(word.content || '{}');
      return {
        artistPrompt: parsed.artistPrompt || '',
        positivePrompt: parsed.positivePrompt || '',
        negativePrompt: parsed.negativePrompt || '',
        scenePrompt: parsed.scenePrompt || ''
      };
    } catch {
      return { artistPrompt: '', positivePrompt: word.content || '', negativePrompt: '', scenePrompt: '' };
    }
  }

  function kindName(kind) {
    return ({ scene: '画面描述词', clothing: '服装', artist: '画师串', positive: '正面词', negative: '负面词', bundle: '整套配方' })[kind] || '散词';
  }

  function wordRowHTML(word, inGallery = false) {
      const bundle = word.kind === 'bundle' ? bundleData(word) : null;
      const summary = bundle
        ? `<div class="word-summary"><span>画师：${escapeHTML(bundle.artistPrompt || '—')}</span><span>正面：${escapeHTML(bundle.positivePrompt || '—')}</span><span>负面：${escapeHTML(bundle.negativePrompt || '—')}</span></div>`
        : `<p>${escapeHTML(word.content || '')}</p>`;
      const copyActions = bundle
        ? `<button class="secondary" data-bundle-copy="artistPrompt" data-word-id="${escapeHTML(word.id)}" type="button">画师</button><button class="secondary" data-bundle-copy="positivePrompt" data-word-id="${escapeHTML(word.id)}" type="button">正面</button><button class="secondary" data-bundle-copy="negativePrompt" data-word-id="${escapeHTML(word.id)}" type="button">负面</button>`
        : `<button class="copy-btn" data-word-copy="${escapeHTML(word.id)}" aria-label="复制${escapeHTML(word.name)}">${icon('copy')}</button>`;
      const safeSource = safeHttpUrl(word.sourceUrl);
      const provenance = word.author || word.note || word.sourceUrl
        ? `<div class="word-provenance">${word.author ? `<span title="${escapeHTML(word.author)}">作者：${escapeHTML(word.author)}</span>` : ''}${word.note ? `<span title="${escapeHTML(word.note)}">备注：${escapeHTML(word.note)}</span>` : ''}${safeSource ? `<a class="source-link" href="${escapeHTML(safeSource)}" target="_blank" rel="noopener noreferrer">打开来源</a>` : word.sourceUrl ? `<span>来源：${escapeHTML(word.sourceUrl)}</span>` : ''}</div>`
        : '';
      return `<article class="word-row${SelectionTools.selecting('words') ? ' word-selection-mode' : ''}${SelectionTools.selecting('words') && SelectionTools.hasRecord('words', word.id) ? ' selected' : ''}${expandedWordId === String(word.id) ? ' expanded' : ''}">${SelectionTools.selecting('words') ? `<label class="word-bulk-select"><input type="checkbox" data-word-select="${escapeHTML(word.id)}" aria-label="选择${escapeHTML(word.name)}" ${SelectionTools.hasRecord('words', word.id) ? 'checked' : ''}></label>` : ''}<button class="word-mobile-summary" data-word-expand="${escapeHTML(word.id)}" type="button" ${SelectionTools.selecting('words') ? `aria-pressed="${SelectionTools.hasRecord('words', word.id)}"` : `aria-expanded="${expandedWordId === String(word.id)}"`}><span><b>${escapeHTML(word.name)}</b> · ${kindName(word.kind)}</span><span>${SelectionTools.selecting('words') ? (SelectionTools.hasRecord('words', word.id) ? '已选择' : '未选择') : expandedWordId === String(word.id) ? '收起' : '展开'}</span></button><div class="word-row-details"><div class="word-kind"><span class="kind-dot ${word.kind}"></span>${kindName(word.kind)}</div><div class="word-content">${inGallery ? extraCardTags(word) : `<b>${escapeHTML(word.name)}</b>`}${summary}${provenance}</div><div class="word-actions">${recordTimeButton(word)}${copyActions}<button type="button" class="icon-btn" data-word-front="${escapeHTML(word.id)}" aria-label="移到最前">${icon('arrow-up-to-line')}</button><button class="icon-btn${word.favorite ? ' favorite-active' : ''}" data-word-favorite="${escapeHTML(word.id)}" type="button" aria-label="${word.favorite ? '取消收藏' : '收藏'}${escapeHTML(word.name)}" aria-pressed="${Boolean(word.favorite)}">${icon('star')}</button>${inGallery ? '' : `<button class="secondary" data-word-use="${escapeHTML(word.id)}" type="button" style="padding:7px 10px">使用</button>`}<button class="secondary" data-word-edit="${escapeHTML(word.id)}" type="button" style="padding:7px 10px">修改</button><button class="icon-btn" data-word-del="${escapeHTML(word.id)}" type="button" aria-label="删除${escapeHTML(word.name)}">${icon('trash')}</button></div></div></article>`;

  }

  let wordKindFilter = '';
  const wordTabs = [
    ['', '全部散词', 'grid'], ['character', '人物', 'user'],
    ['clothing', '服装', 'shirt'], ['scene', '画面描述词', 'aperture'], ['bundle', '整套配方', 'library'],
    ['positive', '正面词', 'plus'], ['negative', '负面词', 'minus']
  ];
  $('wordTabs').innerHTML = wordTabs.map(([kind, label, glyph]) =>
    `<button type="button" data-kind="${kind}" aria-label="${label}" title="${label}" aria-pressed="${!kind}">${icon(glyph)}<span>${label}</span></button>`
  ).join('');
  const categoryPositions = new Map();
  $('wordTabs').onclick = event => {
    const button = event.target.closest('[data-kind]');
    if (!button || button.getAttribute('aria-pressed') === 'true') return;
    const scroller = dragScroller($('wordTabs'));
    const previous = $('wordTabs').querySelector('[aria-pressed=true]').dataset.kind;
    categoryPositions.set(previous, scroller.scrollTop);
    for (const tab of $('wordTabs').children) tab.setAttribute('aria-pressed', String(tab === button));
    const people = button.dataset.kind === 'character';
    $('characterPanel').hidden = !people;
    $('wordPanel').hidden = people;
    if (!people) {
      wordKindFilter = button.dataset.kind;
      expandedWordId = '';
      renderWords();
    }
    scroller.scrollTo({ top: categoryPositions.get(button.dataset.kind) || 0, behavior: 'instant' });
  };

  for (const [id, render] of [['wordSort', renderWords], ['characterSort', Characters.renderCharacters]]) {
    const sort = $(id);
    sort.innerHTML = $('gallerySort').innerHTML;
    sort.querySelector('[value=recent]').textContent = '最近使用';
    sort.addEventListener('change', render);
  }

  function batchWords(ids, action) {
    const list = words(), picked = list.filter(item => ids.has(item.id));
    if (!picked.length) return;
    if (!['category', 'add', 'remove'].includes(action)) return;
    const label = { category: '移动到分类', add: '加标签', remove: '移除标签' }[action];
    const value = prompt(label + (action === 'category' ? '' : '（多个用逗号分隔）'))?.trim();
    if (!value) return;
    const tags = splitTags(value);
    if (action !== 'category' && !tags.length) return;
    if (!confirm('将对 ' + picked.length + ' 个词条' + label + '“' + value + '”，是否继续？')) return;
    for (const word of picked) {
      if (action === 'category') word.category = value;
      else if (action === 'add') word.tags = [...new Set([...word.tags, ...tags])];
      else word.tags = word.tags.filter(tag => !tags.includes(tag));
      word.updatedAt = Date.now();
    }
    try { saveWords(list); toast('已修改 ' + picked.length + ' 个词条'); }
    catch (error) { toast(error.message); }
  }
  window.addEventListener('storage', event => {
    if (event.key === WORDS_KEY) renderWords();
    if (event.key === CHARACTERS_KEY) { Characters.renderCharacters(); SceneRoles.render(); }
  });

  function filteredWords() {
    const query = $('wordSearch').value.trim().toLowerCase();
    const filter = wordKindFilter;
    return words().filter(word => {
      if (Backup.workspace && !Backup.workspace.includes('words', word)) return false;
      const bundle = word.kind === 'bundle' ? bundleData(word) : {};
      return (!filter || word.kind === filter) && (!query || [
        word.name, word.content, bundle.artistPrompt, bundle.positivePrompt, bundle.negativePrompt,
        word.category, word.author, word.note, word.sourceUrl, ...(word.tags || [])
      ].join(' ').toLowerCase().includes(query));
    });
  }

  function renderWords() {
    updateSortIcon($('wordSort'));
    const gallery = WordGallery.wordLibraryFormat() === 'gallery';
    WordGallery.resetWordGalleryInspector();
    $('wordGalleryLayout').classList.toggle('gallery-layout', gallery);
    if (!gallery) {
      WordGallery.resetIndex();
    }
    const list = sortLibraryRecords(filteredWords(), $('wordSort').value);
    Backup.workspace?.updateWordResults(list);
    SelectionTools.renderAuthorSelection('words', list.map(word => word.id));
    if (StudioStorage.libraryError(WORDS_KEY)) {
      $('wordList').textContent = StudioStorage.libraryError(WORDS_KEY);
      return;
    }
    $('wordList').className = gallery ? 'recipe-grid word-gallery' : 'word-list';
    if (gallery) WordGallery.renderWordGallery(list);
    else $('wordList').innerHTML = list.length ? list.map(word => wordRowHTML(word)).join('') : '<div class="empty"><div><b>散词库还是空的</b><span>保存单独词条，或用结构化表单保存整套配方。</span></div></div>';
    Folders.groupRenderedLibrary('words', list, $('wordList'), gallery ? '.word-gallery-card' : '.word-row');
    if (gallery) WordGallery.renderWordGalleryInspector(list);
    bindWordActions();
  }

  function moveLocalRecordToFront(type, id) {
    const person = type === 'character';
    const list = person ? Characters.characters() : words();
    const record = list.find(item => item.id === id);
    if (!record) return;
    record.manualOrder = list.reduce((rank, item) => Math.min(rank, manualLibraryRank(item)), 0) - 1;
    record.updatedAt = Date.now();
    try {
      StudioStorage.writeLocalLibrary(person ? CHARACTERS_KEY : WORDS_KEY, type, list);
      const sort = $(type + 'Sort');
      sort.value = 'manual';
      sort.dispatchEvent(new Event('change'));
      toast('已移到最前，当前按手动顺序排列');
    } catch (error) { toast(error.message); }
  }

  function bindWordActions() {
    document.querySelectorAll('[data-word-front]').forEach(button => button.onclick = () => moveLocalRecordToFront('word', button.dataset.wordFront));
    document.querySelectorAll('[data-word-copy]').forEach(button => button.onclick = () => {
      const word = words().find(item => item.id === button.dataset.wordCopy);
      copyText(word?.content || '', button);
    });
    document.querySelectorAll('[data-bundle-copy]').forEach(button => button.onclick = () => {
      const word = words().find(item => item.id === button.dataset.wordId);
      copyText(bundleData(word)[button.dataset.bundleCopy] || '', button);
    });
    document.querySelectorAll('[data-word-use]').forEach(button => button.onclick = () => Workbench.useWord(button.dataset.wordUse));
    $('wordList').querySelectorAll('[data-word-select]').forEach(input => input.onchange = () => SelectionTools.toggleAuthorSelection('words', input.dataset.wordSelect));
    document.querySelectorAll('[data-word-expand]').forEach(button => button.onclick = () => {
      if (SelectionTools.selecting('words')) { SelectionTools.toggleAuthorSelection('words', button.dataset.wordExpand); return; }
      toggleWord(button.dataset.wordExpand);
      renderWords();
    });
    document.querySelectorAll('[data-word-favorite]').forEach(button => button.onclick = () => {
      const list = words();
      const word = list.find(item => String(item.id) === button.dataset.wordFavorite);
      if (!word) return;
      word.favorite = !word.favorite;
      word.updatedAt = Date.now();
      try { saveWords(list); } catch (error) { return toast(`保存失败：${error.message}`); }
      toast(word.favorite ? '已收藏词条' : '已取消收藏');
    });
    document.querySelectorAll('[data-word-edit]').forEach(button => button.onclick = () => openWordEditor(button.dataset.wordEdit));
    document.querySelectorAll('[data-word-del]').forEach(button => button.onclick = async () => {
      if (!confirm('将这个词条移入回收站？')) return;
      try { await StudioStorage.changeTrash('words', [button.dataset.wordDel], 'move'); renderWords(); }
      catch (error) { return toast(`删除失败：${error.message}`); }
      toast('词条已删除');
    });
  }

  function resetWordForm() {
    $('wordKind').querySelector('[value="artist"]')?.remove();
    $('wordForm').reset();
    $('wordEditId').value = '';
    $('wordFormTitle').textContent = '新增词条';
    $('saveWordBtn').querySelector('span').textContent = '保存词条';
    $('cancelWordEdit').hidden = true;
    updateWordForm();
  }

  function openWordEditor(id) {
    const word = words().find(item => item.id === id);
    if (!word) return;
    const bundle = word.kind === 'bundle' ? bundleData(word) : null;
    $('wordEditId').value = word.id;
    $('wordName').value = word.name || '';
    const kind = $('wordKind');
    kind.querySelector('[value="artist"]')?.remove();
    if (word.kind === 'artist') kind.add(new Option('画师串（旧词条）', 'artist'));
    kind.value = word.kind || 'scene';
    $('wordContent').value = bundle ? '' : word.content || '';
    $('wordArtist').value = bundle?.artistPrompt || '';
    $('wordPositive').value = bundle?.positivePrompt || '';
    $('wordNegative').value = bundle?.negativePrompt || '';
    $('wordCategory').value = word.category || '';
    $('wordTags').value = (word.tags || []).join(', ');
    $('wordAuthor').value = word.author || '';
    $('wordNote').value = word.note || '';
    $('wordSourceUrl').value = word.sourceUrl || '';
    $('wordFormTitle').textContent = '修改词条';
    $('saveWordBtn').querySelector('span').textContent = '保存修改';
    $('cancelWordEdit').hidden = false;
    updateWordForm();
    openWordPanel();
  }

  function updateWordForm() {
    const bundle = $('wordKind').value === 'bundle';
    $('wordSingleFields').hidden = bundle;
    $('wordBundleFields').hidden = !bundle;
    $('wordContent').required = !bundle;
    SceneRoles.updateEditor();
  }

  $('wordKind').addEventListener('change', updateWordForm);
  $('wordSearch').addEventListener('input', debounce(renderWords));

  $('cancelWordEdit').onclick = () => { resetWordForm(); closeDialog('wordEditorDialog'); };
  let wordPanelScroll = 0;
  function openWordPanel() {
    wordPanelScroll = window.scrollY;
    openLibraryEditor('wordEditorDialog', 'wordName');
  }
  $('newWordBtn').onclick = () => {
    if ($('wordEditId').value) resetWordForm();
    if (wordKindFilter && !$('wordName').value && !$('wordContent').value) { $('wordKind').value = wordKindFilter; updateWordForm(); }
    openWordPanel();
  };
  $('closeWordEditor').onclick = () => closeDialog('wordEditorDialog');
  $('wordEditorDialog').addEventListener('close', () => {
    if (!$('wordEditorDialog').open) window.scrollTo({ top: wordPanelScroll, behavior: 'instant' });
  });

  $('wordForm').onsubmit = event => {
    event.preventDefault();
    const kind = $('wordKind').value;
    const bundle = kind === 'bundle' ? {
      artistPrompt: $('wordArtist').value.trim(),
      positivePrompt: $('wordPositive').value.trim(),
      negativePrompt: $('wordNegative').value.trim()
    } : null;
    if (!$('wordName').value.trim()) { $('wordName').focus(); toast('请填写词条名称'); return; }
    if (!bundle && !$('wordContent').value.trim()) { $('wordContent').focus(); toast('请填写词条内容'); return; }
    if (bundle && !bundle.artistPrompt && !bundle.positivePrompt && !bundle.negativePrompt) {
      toast('整套配方至少填写一项');
      return;
    }
    let list;
    try { list = words(); } catch (error) { toast(error.message); return; }
    const editId = $('wordEditId').value;
    const old = list.find(item => item.id === editId);
    if (editId && !old) return toast('词条已删除，请重新打开编辑器');
    const word = {
      ...old,
      id: editId || makeId(), name: $('wordName').value.trim(), kind,
      content: bundle ? JSON.stringify(bundle) : $('wordContent').value.trim(), bundle,
      category: $('wordCategory').value.trim() || '未分类', tags: splitTags($('wordTags').value),
      author: $('wordAuthor').value.trim(), note: $('wordNote').value.trim(), sourceUrl: $('wordSourceUrl').value.trim(),
      favorite: Boolean(old?.favorite), createdAt: old?.createdAt || Date.now(), updatedAt: Date.now()
    };
    if (old) list.splice(list.findIndex(item => item.id === editId), 1, word);
    else list.unshift(word);
    try { saveWords(list); } catch (error) { toast(`保存失败：${error.message}`); return; }
    resetWordForm();
    closeDialog('wordEditorDialog');
    toast(old ? '词条已更新' : '词条已保存');
  };

  function toggleWord(id) { expandedWordId = expandedWordId === id ? '' : id; }
  function expandWord(id) { expandedWordId = id; }

  return Object.freeze({
    batchWords, expandWord, toggleWord, openWordEditor, bundleData, words, filteredWords, renderWords,
    moveLocalRecordToFront, saveWords, bindWordActions, wordRowHTML, kindName, updateWordForm,
    get expandedId() { return expandedWordId; },
  });
})();
