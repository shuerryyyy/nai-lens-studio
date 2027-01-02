'use strict';

const BackupRestore = (() => {
  // Import planning and rollback share one restore lock. Preview state stays in Backup.
  let restoreInProgress = false;

  function mergeCharacterRevision(existing, incoming) {
    // Stable backup identity distinguishes an edited character from a lookalike.
    if (!existing.transferId || existing.transferId !== incoming.transferId) return null;
    const revision = item => {
      const value = Number(item.updatedAt);
      return Number.isFinite(value) && value > 0 ? value : 0;
    };
    const incomingRevision = revision(incoming), existingRevision = revision(existing);
    if (!incomingRevision || incomingRevision <= existingRevision) return { record: { ...existing }, changed: false };
    const record = { ...existing };
    const editable = ['name', 'fullPrompt', 'negativePrompt', ...Object.keys(Characters.characterFieldLabels), 'roles', 'coverRef', 'forms', 'outfits', 'lookStyles', 'lookCombinations', 'tags', 'favorite', 'note', 'sourceUrl', 'author'];
    for (const key of editable) {
      // An explicit empty value is an edit; a field absent in old formats is not.
      if (Object.prototype.hasOwnProperty.call(incoming, key)) record[key] = incoming[key];
    }
    // An older editor can still update a character without knowing form roles.
    if (incoming.forms && existing.forms) {
      const byId = new Map(existing.forms.map(form => [form.id,form]));
      record.forms = incoming.forms.map(form => {
        const roles = byId.get(form.id)?.roles;
        return !form.roles && roles ? {...form,roles} : form;
      });
    }
    record.updatedAt = incomingRevision;
    return { record, changed: JSON.stringify(record) !== JSON.stringify(existing) };
  }

  function mergeRecord(existing, incoming, type = '') {
    if (type === 'character') {
      const revision = mergeCharacterRevision(existing, incoming);
      if (revision) return revision;
    }
    const merged = { ...existing };
    const before = JSON.stringify(merged);
    // Role markers are part of the scene text. Only a shared backup identity
    // can establish that a changed prompt is a revision of the same word.
    const scene = type === 'word' && existing.kind === 'scene' && incoming.kind === 'scene';
    if (scene && existing.transferId && existing.transferId === incoming.transferId
        && Number(existing.updatedAt) > 0 && Number.isFinite(Number(incoming.updatedAt))
        && Number(incoming.updatedAt) > Number(existing.updatedAt)
        && SceneRoles.hasMarker(incoming.content)) {
      merged.content = incoming.content;
    }
    merged.tags = [...new Set([...(existing.tags || []), ...(incoming.tags || [])])];
    ['name', 'category', 'note', 'author', 'sourceUrl', 'transferId', 'folderId'].forEach(key => {
      if (!merged[key] && incoming[key]) merged[key] = incoming[key];
    });
    if (existing.favorite || incoming.favorite) merged.favorite = true;
    if (type === 'character' && !merged.negativePrompt && incoming.negativePrompt) merged.negativePrompt = incoming.negativePrompt;
    if (type === 'character' && incoming.roles?.length) merged.roles = [...new Set([...(existing.roles || []), ...incoming.roles])];
    if (existing.lastUsedAt || incoming.lastUsedAt) merged.lastUsedAt = Math.max(existing.lastUsedAt || 0, incoming.lastUsedAt || 0);
    if (type === 'recipe') merged.defaultParams = { ...(incoming.defaultParams || {}), ...(existing.defaultParams || {}) };
    // A partial transfer strips references to omitted libraries. Only fill
    // missing links for the very same revision, never override later edits.
    const sameRevision = existing.transferId && existing.transferId === incoming.transferId &&
      existing.updatedAt === incoming.updatedAt;
    if (sameRevision && type === 'recipe') {
      if (!Array.isArray(existing.characterRows) && Array.isArray(incoming.characterRows) &&
          existing.scenePrompt === incoming.scenePrompt && existing.characterPrompt === incoming.characterPrompt) {
        merged.characterRows = incoming.characterRows;
        merged.roleBindings = incoming.roleBindings;
      }
      if (!existing.defaultParams?.vibes?.length && incoming.defaultParams?.vibes?.length)
        merged.defaultParams.vibes = incoming.defaultParams.vibes;
    }
    if (type === 'collection' && Number.isSafeInteger(incoming.manualOrder) && (existing.manualOrder === undefined || existing.transferId && existing.transferId === incoming.transferId && Number(incoming.updatedAt) > Number(existing.updatedAt))) merged.manualOrder = incoming.manualOrder;
    if (type === 'recipe' && !merged.coverArtworkId && incoming.coverArtworkId) merged._incomingCoverArtworkId = incoming.coverArtworkId;
    if (type === 'artwork') {
      if (sameRevision && !existing.vibes?.length && incoming.vibes?.length) merged.vibes = incoming.vibes;
      if (incoming.sceneWordId && (!existing.sceneWordId || Number(incoming.updatedAt) > Number(existing.updatedAt))) merged.sceneWordId = incoming.sceneWordId;
      if (Array.isArray(existing.exampleWordIds) || Array.isArray(incoming.exampleWordIds)) merged.exampleWordIds = [...new Set([...(Array.isArray(existing.exampleWordIds) ? existing.exampleWordIds : []), ...(Array.isArray(incoming.exampleWordIds) ? incoming.exampleWordIds : [])])];
      if (Array.isArray(incoming.wordSources)) {
        if (!Array.isArray(existing.wordSources) || sameRevision && !existing.wordSources.length) {
          merged.wordSources = incoming.wordSources;
        } else if (sameRevision) {
          merged.wordSources = existing.wordSources.map((entry,i) => {
            const other = incoming.wordSources[i];
            return entry && !entry.wordId && other?.wordId && entry.content === other.content
              ? {...entry,wordId:other.wordId} : entry;
          });
        }
      }
      if (!promptOrder.valid(existing.promptOrder) && promptOrder.valid(incoming.promptOrder) && existing.fullPrompt === incoming.fullPrompt
        && incoming.promptOrder.every(id => (existing[id] || '') === (incoming[id] || ''))) {
        merged.promptOrder = incoming.promptOrder;
      }
      if (existing.fullPrompt === incoming.fullPrompt && existing.scenePrompt === incoming.scenePrompt && Array.isArray(incoming.characterRows)) {
        if (!Array.isArray(merged.characterRows)) {
          merged.characterRows = incoming.characterRows;
          merged.roleBindings = incoming.roleBindings;
          merged.sceneExpanded = incoming.sceneExpanded;
        } else merged.characterRows = merged.characterRows.map((row, i) => {
          const other = incoming.characterRows[i];
          return !row.id && other?.id && other.text === row.text ? { ...row, id: other.id, name: other.name } : row;
        });
      }
      merged.characterIds = [...new Set([...Backup.artworkCharacterIds(existing), ...Backup.artworkCharacterIds(incoming)])];
      merged.characterId = merged.characterIds[0] || '';
    }
    const changed = before !== JSON.stringify(merged);
    if (changed) merged.updatedAt = Math.max(existing.updatedAt || 0, incoming.updatedAt || 0, type === 'character' || scene ? 0 : Date.now());
    return { record: merged, changed };
  }

  function recipeBackupKey(recipe) {
    // Old backups lack transfer IDs. Require the original ID plus creation details.
    const originalId = String(recipe.backupSourceId ?? recipe.id ?? '');
    const createdAt = Number(recipe.createdAt);
    if (!originalId) return '';
    return JSON.stringify(Number.isFinite(createdAt) && createdAt > 0
      ? [originalId, createdAt]
      : [originalId, recipe.name || '', recipeContentKey(recipe)]);
  }

  function prepareRecordPlan(incoming, existing, keyFn, type) {
    const idMap = new Map();
    const additions = [];
    const merges = [];
    let skipped = 0;
    let conflicts = 0;
    const byId = new Map(existing.map(item => [String(item.id), item]));
    const byTransferId = new Map(existing.filter(item => item.transferId).map(item => [item.transferId, item]));
    const byContent = new Map(existing.map(item => [keyFn(item), item]).filter(([key]) => key));
    const usedIds = new Set(existing.map(item => String(item.id)));
    const pendingIds = new Set();
    incoming.forEach(source => {
      const oldKey = String(source.id ?? '');
      const contentKey = keyFn(source);
      const sameId = byId.get(oldKey);
      const fallback = contentKey && (sameId && keyFn(sameId) === contentKey ? sameId : byContent.get(contentKey));
      const differentIdentity = fallback && (
        source.transferId && fallback.transferId ||
        Boolean(source.deletedAt) !== Boolean(fallback.deletedAt) ||
        type !== 'recipe' && oldKey && oldKey !== String(fallback.id) && !source.transferId && !fallback.transferId
      );
      const matched = (source.transferId && byTransferId.get(source.transferId)) || (!differentIdentity && fallback);
      if (matched) {
        if (oldKey) idMap.set(oldKey, matched.id);
        const merged = mergeRecord(matched, source, type);
        if (merged.changed) {
          const previousContentKey = keyFn(matched);
          Object.assign(matched, merged.record);
          if (previousContentKey && byContent.get(previousContentKey) === matched) byContent.delete(previousContentKey);
          const nextContentKey = keyFn(matched);
          if (nextContentKey) byContent.set(nextContentKey, matched);
          if (matched.transferId) byTransferId.set(matched.transferId, matched);
          if (!pendingIds.has(String(matched.id)) && !merges.includes(matched)) merges.push(matched);
        } else skipped += 1;
        return;
      }
      const idMatch = oldKey ? byId.get(oldKey) : null;
      let newId = source.id;
      if (newId === undefined || newId === null || usedIds.has(String(newId))) {
        if (idMatch) conflicts += 1;
        newId = makeId();
      }
      const record = { ...source, id: newId };
      if (type === 'recipe' && oldKey && String(newId) !== oldKey) record.backupSourceId = source.backupSourceId ?? oldKey;
      usedIds.add(String(newId));
      if (oldKey) idMap.set(oldKey, newId);
      additions.push(record);
      pendingIds.add(String(newId));
      byId.set(String(newId), record);
      if (record.transferId) byTransferId.set(record.transferId, record);
      if (contentKey) byContent.set(contentKey, record);
    });
    return { idMap, additions, merges, skipped, conflicts };
  }

  function normalizeBackupPayload(input) {
    if (!input || typeof input !== 'object') throw new Error('备份内容不是有效对象');
    if (Number(input.version ?? input.data?.version) > 9) throw new Error('备份版本较新，请升级镜头台后再恢复');
    const nested = input.data && typeof input.data === 'object' ? input.data : {};
    const source = { ...nested, ...input };
    if (Array.isArray(input)) {
      if (input.some(row => !row || !['content','prompt','value'].some(key => typeof row[key] === 'string')))
        throw new Error('未识别的旧词库列表');
      source.words = input;
    }
    const readArray = names => {
      for (const name of names) {
        const value = source[name];
        if (Array.isArray(value)) return value;
        if (typeof value === 'string') {
          try { const parsed = JSON.parse(value); if (Array.isArray(parsed)) return parsed; }
          catch { throw new Error('备份中的资料列表损坏'); }
        }
        if (value && typeof value === 'object') return Object.values(value);
      }
      return [];
    };
    const artworkSource = readArray(['artworks', 'images', 'gallery', 'pictures']);
    const recipeSource = readArray(['recipes', 'recipeLibrary', 'folders', 'presets']);
    const wordSource = readArray(['words', 'wordLibrary', 'promptLibrary', 'promptWords']);
    const characterSource = readArray(['characters', 'characterLibrary', 'charactersLibrary', 'people']);
    const vibeSource = readArray(['vibeRecords', 'vibes']);
    const collectionSource = readArray(['collections']);
    for (const list of [collectionSource, artworkSource, recipeSource, wordSource, characterSource, vibeSource]) {
      for (const field of ['id', 'transferId']) {
        const keys = list.map(item => String(item?.[field] ?? '')).filter(Boolean);
        if (new Set(keys).size !== keys.length) throw new Error('备份存在重复编号，请先检查原文件');
      }
    }
    const recognized = collectionSource.length || artworkSource.length || recipeSource.length || wordSource.length || characterSource.length || vibeSource.length || source.app || source.version;
    if (!recognized) throw new Error('没有找到图片、配方、人物或散词数据，请确认选择的是镜头台 JSON 备份');
    return {
      ...source,
      vibeRecords: vibeSource,
      rolePlaceholders: SceneRoles.normalizeAliases(source.rolePlaceholders ?? []),
      collections: collectionSource.map(Folders.normalizeCollection),
      artworks: artworkSource.map(item => StudioStorage.normalizeLibraryRecord(item, 'artwork', true)),
      recipes: recipeSource.map(item => StudioStorage.normalizeLibraryRecord({ ...item, artistPrompt: item.artistPrompt ?? item.artist ?? '', positivePrompt: item.positivePrompt ?? item.positive ?? '', negativePrompt: item.negativePrompt ?? item.negative ?? '' }, 'recipe', true)),
      words: wordSource.map(item => StudioStorage.normalizeLibraryRecord({ ...item, kind: item.kind || item.type || 'artist', content: item.content ?? item.value ?? item.prompt ?? '' }, 'word', true)),
      characters: characterSource.map(item => StudioStorage.normalizeLibraryRecord({ ...item, fullPrompt: item.fullPrompt ?? item.prompt ?? item.description ?? '' }, 'character', true))
    };
  }

  function snapshot(rows) {
    return new Map(rows.map(row => [row.id, JSON.stringify(row)]));
  }

  async function analyzeBackupImport(data, restoreRecipeLinks = false, check = () => {}) {
    data = normalizeBackupPayload(data);
    const part = data.backupSet;
    if (part && (!Number.isSafeInteger(part.index) || !Number.isSafeInteger(part.total) ||
        part.index < 1 || part.index > part.total || !part.id)) throw new Error('备份分卷信息无效');
    if (part?.counts) {
      for (const type of ['artworks','recipes','words','characters','vibeRecords','collections'])
        if (part.counts[type] !== data[type].length) throw new Error('备份分卷记录不完整，请核对文件');
    }
    const aliasAdditions = [];
    if (data.rolePlaceholders.length) {
      const current = SceneRoles.readAliases();
      if (!current) throw new Error('本机占位符规则读取失败，已保留原数据');
      const known = new Set(current.map(item => item.text));
      for (const item of data.rolePlaceholders) if (!known.has(item.text)) {
        aliasAdditions.push(item);
        known.add(item.text);
      }
    }
    const folders = await StudioStorage.dbAll('collections');
    const before = { collections: snapshot(folders) };
    const collectionPlan = prepareRecordPlan(data.collections, folders, item => `${item.libraryType}:${item.name.trim().toLocaleLowerCase()}`, 'collection');
    for (const type of ['artworks', 'recipes', 'words', 'characters']) {
      for (const item of data[type]) {
        const folder = data.collections.find(folder => folder.libraryType === type && folder.id === String(item.folderId || ''));
        item.folderId = folder ? collectionPlan.idMap.get(folder.id) || '' : '';
      }
    }
    const vibeRecords = await Vibes.planVibeImport(data.vibeRecords);
    for (const artwork of data.artworks) if(Array.isArray(artwork.vibes)) artwork.vibes = artwork.vibes.map(item => ({...item,id:vibeRecords.idMap.get(String(item.id))||item.id}));
    for (const recipe of data.recipes) if(Array.isArray(recipe.defaultParams?.vibes)) recipe.defaultParams = { ...recipe.defaultParams, vibes: recipe.defaultParams.vibes.map(item => ({ ...item, id: vibeRecords.idMap.get(String(item.id)) || item.id })) };
    const existingRecipes = await StudioStorage.dbAll('recipes');
    before.recipes = snapshot(existingRecipes);
    before.vibes = vibeRecords.before;
    const existingArtworks = data.artworks.length ? await StudioStorage.backupArtworkMetadata() : [];
    const existingWords = StudioStorage.readLocalLibrary(WORDS_KEY, 'word');
    const existingCharacters = StudioStorage.readLocalLibrary(CHARACTERS_KEY, 'character');
    const characterPlan = prepareRecordPlan(data.characters, existingCharacters, characterContentKey, 'character');
    for (const recipe of data.recipes) {
      if (Array.isArray(recipe.characterRows)) recipe.characterRows = recipe.characterRows.map(row =>
        ({ ...row, id: characterPlan.idMap.get(String(row?.id)) || '' }));
    }
    const recipePlan = prepareRecordPlan(data.recipes, existingRecipes, recipeBackupKey, 'recipe');
    const sourceRecipeNames = new Map(data.recipes.map(recipe => [String(recipe.id), recipe.name]));
    const wordPlan = prepareRecordPlan(data.words, existingWords, wordContentKey, 'word');
    for (const artwork of data.artworks) {
      if (Array.isArray(artwork.wordSources)) artwork.wordSources = artwork.wordSources.filter(source => source && typeof source.content === 'string').map(source => ({ ...source, wordId: wordPlan.idMap.get(String(source.wordId)) || '' }));
      if (Array.isArray(artwork.characterRows)) artwork.characterRows = artwork.characterRows.map(row => ({ ...row, id: characterPlan.idMap.get(String(row?.id)) || row?.id || '' }));
      if (artwork.sceneWordId) artwork.sceneWordId = wordPlan.idMap.get(String(artwork.sceneWordId)) || '';
      if (Array.isArray(artwork.exampleWordIds)) artwork.exampleWordIds = artwork.exampleWordIds.map(id => wordPlan.idMap.get(String(id))).filter(Boolean);
    }
    const artworkIdMap = new Map();
    const additions = [];
    const merges = [];
    const restoredRecipeLinks = new Map();
    let artworkRecipeLinkCount = 0;
    let skipped = 0;
    const byHash = new Map();
    const knownHashes = new Map();
    for (const item of existingArtworks) {
      check();
      const cached = crypto.subtle ? /^[a-f0-9]{64}$/.test(item.contentHash || '') : /^fnv-/.test(item.contentHash || '');
      const hash = cached ? item.contentHash : await Backup.blobFingerprint((await StudioStorage.dbGet('artworks', item.id)).blob);
      const { _backupBlobSize, ...record } = item;
      if (item.transferId) knownHashes.set(item.transferId, hash);
      if (!byHash.has(hash)) byHash.set(hash, []);
      byHash.get(hash).push(record);
    }
    for (const source of data.artworks) {
      check();
      const blob = source.blob instanceof Blob ? source.blob : await Generation.b64Blob(source.blob);
      const hash = await Backup.blobFingerprint(blob);
      if (source.contentHash && hash.startsWith('fnv-') === String(source.contentHash).startsWith('fnv-') && source.contentHash !== hash)
        throw new Error('图片校验失败，请重新选择完整备份');
      if (source.transferId && knownHashes.has(source.transferId) && knownHashes.get(source.transferId) !== hash)
        throw new Error('相同迁移编号对应不同图片，已保留本机资料，请核对备份');
      const candidates = byHash.get(hash) || [];
      const oldKey = String(source.id ?? '');
      const sourceRecipeId = source.recipeId || '';
      const mappedRecipeId = recipePlan.idMap.get(String(sourceRecipeId));
      const recipeId = mappedRecipeId || sourceRecipeId;
      const sameArtwork = source.transferId && candidates.find(item => item.transferId === source.transferId);
      const matched = sameArtwork || candidates.find(item => Boolean(source.deletedAt) === Boolean(item.deletedAt) && !(source.transferId && item.transferId) && (!recipeId || item.recipeId === recipeId));
      const mappedCharacterIds = Backup.artworkCharacterIds(source).map(id => characterPlan.idMap.get(String(id)) || id);
      if (matched) {
        if (oldKey) {
          if (matched._oldIds) matched._oldIds.push(oldKey);
          else artworkIdMap.set(oldKey, matched.id);
        }
        const mappedSource = { ...source, characterIds: mappedCharacterIds, blob, contentHash: hash };
        const merged = mergeRecord(matched, mappedSource, 'artwork');
        if (sameArtwork && mappedRecipeId && matched.recipeId !== mappedRecipeId && !matched._oldIds) {
          artworkRecipeLinkCount += 1;
          if (restoreRecipeLinks) {
            restoredRecipeLinks.set(matched.id, { recipeId: matched.recipeId, updatedAt: matched.updatedAt });
            merged.record.recipeId = mappedRecipeId;
            merged.record.category = source.category || sourceRecipeNames.get(String(sourceRecipeId)) || '';
            merged.record.updatedAt = Date.now();
            merged.changed = true;
          }
        }
        if (merged.changed) {
          merged.record.blob = matched.blob || blob;
          merged.record.contentHash = hash;
          Object.assign(matched, merged.record);
          if (!matched._oldIds && !merges.includes(matched)) merges.push(matched);
        }
        else skipped += 1;
        continue;
      }
      const record = { ...source, id: undefined, recipeId, characterIds: mappedCharacterIds, characterId: mappedCharacterIds[0] || '', blob, contentHash: hash, _oldIds: oldKey ? [oldKey] : [] };
      additions.push(record);
      candidates.push(record);
      byHash.set(hash, candidates);
    }
    for (const recipe of existingRecipes) {
      const previous = restoredRecipeLinks.get(recipe.coverArtworkId);
      if (!previous || previous.recipeId !== recipe.id) continue;
      recipe.coverArtworkId = null;
      if (!recipePlan.merges.includes(recipe)) recipePlan.merges.push(recipe);
    }
    const plans = { before, data, aliasAdditions, collectionPlan, vibeRecords, characterPlan, recipePlan, wordPlan, artworkPlan: { additions, merges, skipped, idMap: artworkIdMap, originals: new Map(existingArtworks.map(item => [item.id, item])), restoredRecipeLinks } };
    plans.stats = {
      added: additions.length + recipePlan.additions.length + wordPlan.additions.length + characterPlan.additions.length,
      merged: merges.length + recipePlan.merges.length + wordPlan.merges.length + characterPlan.merges.length,
      skipped: skipped + recipePlan.skipped + wordPlan.skipped + characterPlan.skipped,
      conflicts: recipePlan.conflicts + wordPlan.conflicts + characterPlan.conflicts,
      artworkCount: additions.length, recipeCount: recipePlan.additions.length, wordCount: wordPlan.additions.length, characterCount: characterPlan.additions.length,
      artworkMerged: merges.length, recipeMerged: recipePlan.merges.length, wordMerged: wordPlan.merges.length, characterMerged: characterPlan.merges.length,
      artworkSkipped: skipped, recipeSkipped: recipePlan.skipped, wordSkipped: wordPlan.skipped, characterSkipped: characterPlan.skipped
    };
    plans.stats.vibeCount = vibeRecords.length;
    plans.stats.artworkRecipeLinkCount = artworkRecipeLinkCount;
    plans.stats.artworkRecipeLinksRestored = restoredRecipeLinks.size;
    plans.stats.collectionCount = collectionPlan.additions.length;
    plans.stats.added += collectionPlan.additions.length;
    plans.stats.merged += collectionPlan.merges.length;
    plans.stats.skipped += collectionPlan.skipped;
    plans.stats.conflicts += collectionPlan.conflicts;
    plans.stats.added += vibeRecords.newCount + aliasAdditions.length;
    plans.stats.merged += vibeRecords.length-vibeRecords.newCount;
    return plans;
  }

  function prepareLocalChanges(plan, originals, localWrites) {
    const existingCharacters = StudioStorage.readLocalLibrary(CHARACTERS_KEY, "character");
    const existingWords = StudioStorage.readLocalLibrary(WORDS_KEY, "word");
    if (plan.aliasAdditions.length) {
      const key = SceneRoles.aliasKey, before = originals.get(key);
      const written = JSON.stringify([...JSON.parse(before || '[]'), ...plan.aliasAdditions]);
      localWrites.push({key,before,written});
    }
    const replaceMerged = (existing, merges) => {
      const map = new Map(merges.map(item => [String(item.id), item]));
      return existing.map(item => map.get(String(item.id)) || item);
    };
    for (const [key, existing, changes] of [
      [CHARACTERS_KEY, existingCharacters, plan.characterPlan],
      [WORDS_KEY, existingWords, plan.wordPlan]
    ]) {
      if (!changes.additions.length && !changes.merges.length) continue;
      if (localStorage.getItem(key) !== originals.get(key)) throw new Error('恢复期间资料库已修改，请重新预览备份');
      const next = [...changes.additions, ...replaceMerged(existing, changes.merges)];

      localWrites.push({ key, before: originals.get(key), written: JSON.stringify(next) });
    }
  }

  // Resolve image IDs in the same transaction before writing recipe covers.
  async function commitArchive(plan) {
    await StudioStorage.withArtworkStorage(async () => {
      async function convert(list) {
        const result = [];
        for (const item of list) result.push(await StudioStorage.artworkForStorage(item));
        return result;
      }
      const artworkAdditions = await convert(plan.artworkPlan.additions);
      const artworkMerges = await convert(plan.artworkPlan.merges);
      await new Promise((resolve, reject) => {
        const transaction = StudioStorage.transaction(['artworks', 'recipes', 'vibes', 'collections'], 'readwrite');
        let failure;
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(failure || transaction.error || new Error('备份恢复写入失败，图片与配方已撤销'));
        transaction.onerror = () => {};
        // Schedule reads before all writes. An abort rolls back the entire transaction,
        // including deletion of the recovery log.
        for (const [type, records] of [
          ['collections', [...plan.collectionPlan.additions, ...plan.collectionPlan.merges]],
          ['recipes', [...plan.recipePlan.additions, ...plan.recipePlan.merges]],
          ['vibes', plan.vibeRecords]
        ]) for (const record of records) {
          const get = transaction.objectStore(type).get(record.id);
          get.onsuccess = () => {
            if (JSON.stringify(get.result) !== plan.before[type].get(record.id)) {
              failure = new Error('恢复期间资料已被其他窗口修改，请重新预览');
              transaction.abort();
            }
          };
        }
        transaction.objectStore('collections').delete(StudioStorage.restoreKey);
        const artworks = transaction.objectStore('artworks');
        const recipes = transaction.objectStore('recipes');
        const writeRecipes = () => {
          for (const record of plan.recipePlan.merges) {
            const recipe = { ...record };
            if (!recipe.coverArtworkId && recipe._incomingCoverArtworkId) recipe.coverArtworkId = plan.artworkPlan.idMap.get(String(recipe._incomingCoverArtworkId)) || null;
            delete recipe._incomingCoverArtworkId;
            recipes.put(recipe);
          }
          for (const source of plan.recipePlan.additions) {
            recipes.put({ ...source, coverArtworkId: plan.artworkPlan.idMap.get(String(source.coverArtworkId ?? '')) || null });
          }
        };
        try {
          for (const record of [...plan.collectionPlan.additions, ...plan.collectionPlan.merges]) transaction.objectStore('collections').put(record);
          for (const record of plan.vibeRecords || []) transaction.objectStore('vibes').put(record);
          for (const record of artworkMerges) {
            const previous = plan.artworkPlan.originals.get(record.id);
            const request = artworks.get(record.id);
            request.onsuccess = () => {
              const current = request.result;
              if (!current || JSON.stringify(StudioStorage.artworkMetadata(current)) !== JSON.stringify(previous)) {
                failure = new Error('恢复期间图片归属或资料已修改，请重新预览备份');
                transaction.abort();
                return;
              }
              artworks.put(record);
            };
          }
          let remaining = artworkAdditions.length;
          if (!remaining) writeRecipes();
          for (const artwork of artworkAdditions) {
            const record = { ...artwork };
            delete record.id;
            delete record._oldIds;
            const request = artworks.add(record);
            request.onsuccess = () => {
              for (const oldId of artwork._oldIds) plan.artworkPlan.idMap.set(oldId, request.result);
              if (!--remaining) {
                try { writeRecipes(); } catch { transaction.abort(); }
              }
            };
          }
        } catch (error) { transaction.abort(); reject(error); }
      });
    });
  }

  async function restoreBackupData(data, restoreRecipeLinks = false) {
    if (restoreInProgress) throw new Error('另一个备份正在恢复，请稍后再试');
    restoreInProgress = true;
    const localWrites = [];
    try {
      const plan = await StudioStorage.exclusive(async () => {
        await StudioStorage.recoverRestore();
        const originals = new Map([CHARACTERS_KEY, WORDS_KEY, SceneRoles.aliasKey].map(key => [key, localStorage.getItem(key)]));
        const plan = await analyzeBackupImport(data, restoreRecipeLinks);
        prepareLocalChanges(plan, originals, localWrites);
        await StudioStorage.beginRestore(localWrites);
        try {
          for (const { key, before, written } of localWrites) {
            if (localStorage.getItem(key) !== before) throw new Error('资料已变化，请重新预览');
            localStorage.setItem(key, written);
            if (localStorage.getItem(key) !== written) throw new Error('本地写入未完成');
          }
          if (localWrites.some(({ key, written }) => localStorage.getItem(key) !== written))
            throw new Error('恢复期间资料库已修改，请重新预览');
          await commitArchive(plan);
          return plan;
        } catch (error) {
          await StudioStorage.recoverRestore();
          throw error;
        }
      });
      try {
        await Library.refreshData();
        await Vibes.refreshVibes();
        if (plan.aliasAdditions.length) SceneRoles.renderAliases();
        SceneRoles.render();
        Workbench.updateActiveCharacterLabel();
      } catch { return { ...plan.stats, refreshFailed: true }; }
      return { ...plan.stats, skippedCount: plan.stats.skipped, mergedCount: plan.stats.merged };
    } finally { restoreInProgress = false; }
  }

  return Object.freeze({
    analyzeBackupImport, restoreBackupData, normalizeBackupPayload,
    get restoring() { return restoreInProgress; },
  });
})();
