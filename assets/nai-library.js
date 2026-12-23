'use strict';

const Library = (() => {
  // Shared gallery metadata. Only this module replaces the lists or updates cached fields.
  let recipesCache = [];
  let artworksCache = [];

  async function migrateLegacyData() {
    if (localStorage.getItem(MIGRATION_KEY)) return;
    const legacyArtworks = await StudioStorage.dbAll('artworks');
    const grouped = new Map();
    legacyArtworks.forEach(item => {
      if (item.recipeId || !item.category || item.category === '未分类') return;
      if (!grouped.has(item.category)) grouped.set(item.category, []);
      grouped.get(item.category).push(item);
    });
    for (const [name, items] of grouped) {
      items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      const source = items[0];
      const recipe = {
        id: makeId(), name, artistPrompt: source.artistPrompt || '',
        positivePrompt: source.positivePrompt || '', negativePrompt: source.negativePrompt || '',
        tags: source.tags || [], coverArtworkId: source.id, createdAt: Date.now(), updatedAt: Date.now(),
        manualOrder: -(source.createdAt || Date.now()), defaultParams: pickParams(source), migratedFrom: 'category'
      };
      await StudioStorage.commitRecords({ recipes: [recipe], artworks: items.map(artwork => ({ ...artwork, recipeId: recipe.id })) });
    }
    const existingRecipes = await StudioStorage.dbAll('recipes');
    for (const word of Words.words().filter(item => item.kind === 'bundle')) {
      if (existingRecipes.some(recipe => recipe.name === word.name)) continue;
      const bundle = Words.bundleData(word);
      await StudioStorage.dbAdd('recipes', {
        id: makeId(), name: word.name || '旧版整套配方', artistPrompt: bundle.artistPrompt,
        positivePrompt: bundle.positivePrompt, negativePrompt: bundle.negativePrompt,
        tags: word.tags || [], coverArtworkId: null, createdAt: word.createdAt || Date.now(),
        updatedAt: Date.now(), manualOrder: -(word.createdAt || Date.now()), defaultParams: {}, migratedFrom: 'word-bundle'
      });
    }
    if (!StudioStorage.libraryError(WORDS_KEY)) StudioStorage.savePreference(MIGRATION_KEY, new Date().toISOString());
  }

  function pickParams(source = {}) {
    const result = {};
    ['model', 'size', 'steps', 'scale', 'sampler', 'noiseSchedule', 'varietyPlus', 'transparentBg', 'vibes'].forEach(key => {
      if (source[key] !== undefined) result[key] = source[key];
    });
    return result;
  }

  async function refreshData() {
    await Folders.refreshCollections();
    recipesCache = (await StudioStorage.dbAll('recipes')).map(item => StudioStorage.normalizeLibraryRecord(item, 'recipe')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    artworksCache = (await StudioStorage.backupArtworkMetadata({ omitEncodings: true })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    Workbench.renderRecipeOptions();
    Recipes.renderRecipes();
    Gallery.renderImageLibrary();
    Words.renderWords();
    Characters.renderCharacters();
  }

  function artworkWordSearchText(item) {
    const index = Workbench.currentWordSourceIndex();
    const sources = Array.isArray(item.wordSources) ? item.wordSources : Workbench.inferredWordSources(item);
    return sources.flatMap(source => {
      if (!source || !Workbench.WORD_PROMPT_FIELDS.includes(source.field) || !Workbench.promptContainsWord(item[source.field], source.content, true)) return [];
      const word = index.find(entry => String(entry.word.id) === String(source.wordId))?.word;
      return word ? [word.author, word.sourceUrl] : [source.author, source.sourceUrl];
    }).join(' ');
  }

  function artworkSearchText(item) {
    const recipe = recipesCache.find(value => value.id === item.recipeId);
    return [
      item.title, item.scenePrompt, item.characterPrompt, item.sourcePrompt, item.fullPrompt, item.artistPrompt,
      item.positivePrompt, item.clothingPrompt, item.negativePrompt, item.category, ...(item.tags || []),
      item.sourceUrl, artworkWordSearchText(item), recipe?.name, recipe?.author, recipe?.sourceUrl, ...(recipe?.tags || [])
    ].join(' ').toLowerCase();
  }

  function artworksForView(recipe) {
    if (recipe.virtualKind === 'search') return artworksCache.filter(item => recipe.artworkIds.includes(item.id));
    return artworksCache.filter(item => recipe.virtual ? !item.recipeId : item.recipeId === recipe.id);
  }

  function recipeViews() {
    const list = [...recipesCache];
    const uncategorized = artworksCache.filter(item => !item.recipeId);
    if (uncategorized.length) list.unshift({
      id: '__uncategorized__', name: '未关联配方', artistPrompt: '', positivePrompt: '',
      negativePrompt: '', tags: ['待整理'], coverArtworkId: null, virtual: true, updatedAt: Date.now()
    });
    return list;
  }

  function bindImageAction(button, id) {
    let timer = 0;
    const open = () => ImageDialog.openImageDialog(artworksCache.find(item => item.id === id));
    Backup.workspace?.markImage(button);
    button.onclick = () => Backup.workspace ? Backup.workspace.toggleImage(id) : SelectionTools.selectingImages ? SelectionTools.toggleArtworkSelection(id) : open();
    button.oncontextmenu = event => { event.preventDefault(); open(); };
    button.onpointerdown = event => {
      if (event.pointerType === 'mouse' || SelectionTools.selectingImages || Backup.workspace) return;
      timer = window.setTimeout(open, 520);
    };
    ['pointerup', 'pointercancel', 'pointermove'].forEach(name => button.addEventListener(name, () => clearTimeout(timer)));
  }

  function updateRecipeUsage(id, lastUsedAt) {
    const recipe = recipesCache.find(item => item.id === id);
    if (recipe) recipe.lastUsedAt = lastUsedAt;
  }

  function updateFavorite({ id, favorite, updatedAt }) {
    const artwork = artworksCache.find(item => item.id === id);
    if (artwork) Object.assign(artwork, { favorite, updatedAt });
  }

  return Object.freeze({
    updateFavorite, updateRecipeUsage, pickParams, bindImageAction, refreshData, recipeViews,
    artworkSearchText, artworksForView, migrateLegacyData,
    get recipes() { return recipesCache; },
    get artworks() { return artworksCache; },
  });
})();
