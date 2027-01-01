'use strict';

const StudioStorage = (() => {
  /* IndexedDB transactions and local record normalization. Shared state is initialized before boot. */

  const DB_NAME = 'nai_shot_studio';
  const DB_VERSION = 5;

  let db;
  const libraryErrors = new Map();
  let preferenceError = '';
  function updateStorageStatus() {
    $('dbState').textContent = [...libraryErrors.values(), preferenceError].filter(Boolean).join(' ') || '本地配方档案已就绪';
  }
  // Preferences are optional. A full storage quota must not stop boot, a picker
  // action or a dialog close. Library/backup writes still propagate failures.
  function savePreference(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      if (!preferenceError) {
        preferenceError = '浏览器无法保存设置，刷新后可能丢失，请先备份。';
        updateStorageStatus();
        toast(preferenceError);
      }
      return false;
    }
  }

  function normalizeLibraryRecord(record, type, strict = false) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('备份中存在无效记录');
    const result = { ...record };
    result.id = String(record.id ?? makeId());
    for (const key of ['folderId', 'name', 'content', 'fullPrompt', 'artistPrompt', 'positivePrompt', 'negativePrompt', 'scenePrompt', 'clothingPrompt', 'characterPrompt', 'sourcePrompt', 'title', 'category', 'note', 'author', 'sourceUrl', 'transferId', 'recipeId', 'characterId', 'model', 'size', 'sampler', 'noiseSchedule', 'gender', 'hair', 'eyes', 'skin', 'body', 'features', 'outfit', 'naturalAppearance']) {
      if (key in result && typeof result[key] !== 'string') result[key] = String(result[key] ?? '');
    }
    result.tags = Array.isArray(record.tags) ? record.tags.filter(tag => typeof tag === 'string') : splitTags(record.tags);
    if (type === 'character') for (const key of ['forms', 'outfits', 'lookStyles', 'lookCombinations']) {
      if (!(key in record)) continue;
      const items = record[key];
      if (!Array.isArray(items) || items.some(item => !item || typeof item.id !== 'string' || !item.id ||
          typeof item.name !== 'string' || typeof item.text !== 'string' ||
          (key === 'forms' && (item.negativePrompt != null && typeof item.negativePrompt !== 'string' || item.inherit != null && !Array.isArray(item.inherit))) ||
          (key === 'lookStyles' && (typeof item.replace !== 'string' || !Looks.parts.includes(item.part))) ||
          (key === 'lookCombinations' && !Array.isArray(item.styleIds))) ||
          new Set(items.map(item => item.id)).size !== items.length) throw new Error('人物方案编号或内容无效');
    }
    if (type === 'character') {
      const normalizeRoles = item => {
        if (!('roles' in item)) return item;
        const copy = {...item};
        if (Array.isArray(item.roles)) {
          copy.roles = [...new Set(item.roles.filter(name => typeof name === 'string' && name.trim() && !/[【】|\r\n]/.test(name)).map(name => name.trim()))];
        } else delete copy.roles;
        return copy;
      };
      if ('roles' in record) {
        const {roles} = normalizeRoles(record);
        if (roles) result.roles = roles;
        else delete result.roles;
      }
      if (record.forms) result.forms = record.forms.map(normalizeRoles);
    }
    if (Array.isArray(record.characterIds)) result.characterIds = record.characterIds.map(String);
    if (Array.isArray(record.exampleWordIds)) result.exampleWordIds = record.exampleWordIds.map(String);
    if (type === 'word') {
      if (!WORD_KINDS.includes(record.kind) && strict) throw new Error('备份包含不支持的散词类型');
      result.kind = WORD_KINDS.includes(record.kind) ? record.kind : 'artist';
      if (result.bundle && typeof result.bundle === 'object') result.bundle = Object.fromEntries(['artistPrompt', 'positivePrompt', 'negativePrompt'].map(key => [key, String(result.bundle[key] ?? '')]));
    }
    return result;
  }

  function readLocalLibrary(key, type) {
    try {
      const list = JSON.parse(localStorage.getItem(key) ?? '[]');
      if (!Array.isArray(list)) throw new Error('资料格式错误');
      if (list.some(row => row?.id == null || String(row.id) === '') ||
          new Set(list.map(row => String(row.id))).size !== list.length) throw new Error('资料编号缺失或冲突');
      const records = list.map(item => normalizeLibraryRecord(item, type));
      if (libraryErrors.delete(key)) updateStorageStatus();
      return records;
    } catch {
      const message = `${type === 'word' ? '散词库' : '人物库'}读取失败，原始资料已保留；请勿清理网站数据，联系维护者协助恢复`;
      if (!libraryErrors.has(key)) {
        libraryErrors.set(key, message);
        updateStorageStatus();
        toast(message);
      }
      throw new Error(message);
    }
  }

  // Only the UI may fall back to an empty list. Writes, exports and restores
  // must read strictly so unreadable data is never silently replaced or omitted.
  function libraryForDisplay(key, type) {
    try { return readLocalLibrary(key, type).filter(active); }
    catch { return []; }
  }

  const active = item => !item.deletedAt;
  function writeLocalLibrary(key, type, list, includeTrash = false) {
    if (document.documentElement.dataset.stage === 'blocked') throw new Error('档案处于保护状态，无法写入');
    const raw = readLocalLibrary(key, type);
    if (!includeTrash) {
      const hidden = raw.filter(row => row.deletedAt);
      const ids = new Set(list.map(row => row.id));
      if (hidden.some(row => ids.has(row.id))) throw new Error('资料已移入回收站，请刷新');
      list = [...list, ...hidden];
      if (raw.some(row => !row.deletedAt && !ids.has(row.id))) throw new Error('其他窗口新增或恢复了资料，请刷新后再试');
    }
    if (new Set(list.map(row => row.id)).size !== list.length) throw new Error('编号冲突，未写入');

    localStorage.setItem(key, JSON.stringify(list));
  }

  function openDB() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        document.documentElement.dataset.stage = 'upgrading-db';
        const database = request.result;
        if (!database.objectStoreNames.contains('collections')) database.createObjectStore('collections', { keyPath: 'id' });
        if (!database.objectStoreNames.contains('vibes')) database.createObjectStore('vibes', { keyPath: 'id' });
        if (!database.objectStoreNames.contains('artworks')) {
          const artworks = database.createObjectStore('artworks', { keyPath: 'id', autoIncrement: true });
          artworks.createIndex('createdAt', 'createdAt');
        }
        if (!database.objectStoreNames.contains('recipes')) {
          const recipes = database.createObjectStore('recipes', { keyPath: 'id' });
          recipes.createIndex('updatedAt', 'updatedAt');
        }
      };
      request.onsuccess = () => { document.documentElement.dataset.stage = 'db-open'; db = request.result; db.onversionchange = () => db.close(); resolve(); };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('数据库升级被其他页面占用，请关闭旧页面后重试'));
    });
  }

  function storeRequest(storeName, mode, operation, signal) {
    return new Promise((resolve, reject) => {
      const transaction = archiveTransaction(storeName, mode);
      const request = operation(transaction.objectStore(storeName));
      if (signal && mode === 'readonly') signal.addEventListener('abort', () => {
        if (request.readyState === 'pending') transaction.abort();
      }, { once: true });
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error || new Error('数据库写入已撤销，请检查存储空间'));
      transaction.onerror = () => reject(transaction.error || request.error);
      request.onerror = () => reject(request.error);
    });
  }

  let storeArtworkAsBytes = false;
  async function withArtworkStorage(operation) {
    const beganWithBytes = storeArtworkAsBytes;
    try { return await operation(); }
    catch (error) {
      if (beganWithBytes || !/Error preparing Blob\/File data to be stored in object store/i.test(error.message)) throw error;
      storeArtworkAsBytes = true;
      return operation();
    }
  }

  async function artworkForStorage(record) {
    // Only use bytes when this browser session has rejected Blob/File storage.
    if (!storeArtworkAsBytes || !(record.blob instanceof Blob)) return record;
    return { ...record, blob: { bytes: await record.blob.arrayBuffer(), type: record.blob.type } };
  }

  function artworkFromStorage(record) {
    if (!(record?.blob?.bytes instanceof ArrayBuffer)) return record;
    return { ...record, blob: new Blob([record.blob.bytes], { type: record.blob.type }) };
  }

  const dbAdd = (store, value) => withArtworkStorage(async () => {
    const record = store === 'artworks' ? await artworkForStorage(value) : value;
    return storeRequest(store, 'readwrite', objectStore => objectStore.add(record));
  });
  const dbPut = (store, value) => withArtworkStorage(async () => {
    const record = store === 'artworks' ? await artworkForStorage(value) : value;
    if (['recipes', 'vibes', 'collections'].includes(store)) {
      return new Promise((resolve, reject) => {
        const tx = archiveTransaction(store, 'readwrite'), records = tx.objectStore(store);
        const get = records.get(record.id);
        get.onsuccess = () => {
          if (get.result?.deletedAt) tx.abort();
          else records.put(record);
        };
        tx.oncomplete = () => resolve(record.id);
        tx.onabort = () => reject(tx.error || new Error('资料已被删除，请刷新'));
      });
    }
    return storeRequest(store, 'readwrite', objectStore => objectStore.put(record));
  });
  const dbDelete = (store, id) => storeRequest(store, 'readwrite', objectStore => objectStore.delete(id));
  const dbClear = store => storeRequest(store, 'readwrite', objectStore => objectStore.clear());
  const dbGet = (store, id, signal) => storeRequest(store, 'readonly', objectStore => objectStore.get(id), signal).then(record => store === 'artworks' ? artworkFromStorage(record) : record);
  // Compound key cannot collide with user folder strings. Never export the journal.
  const restoreKey = ['nai.restore', 1];
  function exclusive(work) {
    return navigator.locks ? navigator.locks.request('nai.archive.v1', work) : work();
  }
  const journal = () => storeRequest('collections', 'readonly', store => store.get(restoreKey));
  const beginRestore = changes => storeRequest('collections', 'readwrite',
    store => store.add({ id: restoreKey, changes }));
  async function recoverRestore() {
    const pending = await journal();
    if (!pending) return;
    if (!Array.isArray(pending.changes)) throw new Error('恢复日志格式不支持，已保留原数据');
    for (const { key, before, written } of pending.changes) {
      const value = localStorage.getItem(key);
      if (![WORDS_KEY, CHARACTERS_KEY, SceneRoles.aliasKey].includes(key) || (value !== before && value !== written))
        throw new Error('上次恢复中断，资料已发生变化。已保留恢复日志，请先备份并检查资料。');
    }
    for (const { key, before, written } of pending.changes) {
      if (localStorage.getItem(key) !== written) continue;
      if (before === null) localStorage.removeItem(key);
      else localStorage.setItem(key, before);
    }
    await dbDelete('collections', restoreKey);
  }

  const dbAll = store => storeRequest(store, 'readonly', objectStore => objectStore.getAll()).then(records => store === 'artworks' ? records.map(artworkFromStorage) : store === 'collections' ? records.filter(row => !Array.isArray(row.id)) : records);

  function writeGallery(operation) {
    return new Promise((resolve, reject) => {
      const tx = archiveTransaction(['artworks', 'recipes'], 'readwrite');
      let result, failure;
      const run = callback => {
        try { callback(); } catch (error) { failure = error; tx.abort(); }
      };
      const onResult = (request, callback) => {
        request.onsuccess = () => run(() => callback(request.result));
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error || new Error('图库写入失败，本次修改已撤销'));
      run(() => operation(tx.objectStore('artworks'), tx.objectStore('recipes'), onResult, value => { result = value; }));
    });
  }

  // Small recipe edits must use the latest row, not a snapshot taken before
  // an import, generation, or another tab changed the recipe.
  function patchRecipe(id, change, includeTrash = false) {
    return writeGallery((artworks, recipes, onResult, finish) => {
      onResult(recipes.get(id), current => {
        if (!current || current.deletedAt && !includeTrash) throw new Error('配方已删除，请刷新后重试');
        const updated = { ...current, ...change(current) };
        recipes.put(updated);
        finish(updated);
      });
    });
  }

  async function archiveGeneratedArtwork(artwork) {
    return withArtworkStorage(async () => {
      const stored = await artworkForStorage(artwork);
      return writeGallery((artworks, recipes, onResult, finish) => {
        const save = recipe => {
          if (recipe?.deletedAt) recipe = null;
          const association = { recipeId: recipe?.id || '', category: recipe?.name || '未分类' };
          onResult(artworks.add({ ...stored, ...association }), id => {
            if (recipe) {
              const now = Date.now();
              recipes.put({ ...recipe, coverArtworkId: recipe.coverArtworkId || id, lastUsedAt: now, updatedAt: now });
            }
            finish({ id, ...association });
          });
        };
        if (artwork.recipeId) onResult(recipes.get(artwork.recipeId), save);
        else save(null);
      });
    });
  }

  async function legacyArtworkBytes(ids) {
    // Existing image bytes are immutable. Read legacy Blobs before opening the write transaction.
    const fallbackBlobs = new Map();
    for (const id of ids) {
      const record = await storeRequest('artworks', 'readonly', store => store.get(id));
      if (record?.blob instanceof Blob) fallbackBlobs.set(id, (await artworkForStorage(record)).blob);
    }
    return fallbackBlobs;
  }

  function changeGalleryArtworks(ids, change, { remove = false, targetRecipeId, touch = true, includeTrash = false } = {}) {
    return withArtworkStorage(async () => {
      const fallbackBlobs = storeArtworkAsBytes && !remove ? await legacyArtworkBytes(ids) : null;
      return writeGallery((artworks, recipes, onResult, finish) => {
        const now = Date.now(), updated = [], clearCovers = new Set();
        const moving = targetRecipeId !== undefined;
        const apply = owners => {
          const target = moving && targetRecipeId ? owners.find(recipe => active(recipe) && recipe.id === targetRecipeId) : null;
          if (moving && targetRecipeId && !target) throw new Error('目标配方已不存在');
          let remaining = ids.length;
          const complete = () => {
            for (const recipe of owners) {
              let cover = clearCovers.has(recipe.coverArtworkId) ? null : recipe.coverArtworkId;
              if (recipe === target && !cover && updated.length) cover = updated[0].id;
              if (cover !== recipe.coverArtworkId) recipes.put({ ...recipe, coverArtworkId: cover, updatedAt: now });
            }
            finish(updated);
          };
          if (!remaining) complete();
          for (const id of ids) onResult(artworks.get(id), record => {
            if (record && (includeTrash || active(record))) {
              if (remove) {
                artworks.put({ ...record, deletedAt: now });
                updated.push(record);
              } else {
                const patch = moving ? { recipeId: targetRecipeId, category: target?.name || '未分类' } : change(record);
                if (moving && record.recipeId !== targetRecipeId) clearCovers.add(id);
                const next = { ...record, ...patch };
                if (next.blob instanceof Blob && fallbackBlobs?.has(id)) next.blob = fallbackBlobs.get(id);
                if (touch) next.updatedAt = now;
                artworks.put(next);
                updated.push(next);
              }
            }
            if (!--remaining) complete();
          });
        };
        if (moving) onResult(recipes.getAll(), apply);
        else apply([]);
      });
    }).then(records => records.map(artworkFromStorage));
  }

  // Resource contents and references stay on the original record. Re-read inside
  // the transaction so a stale panel cannot permanently remove a restored item.
  async function changeTrash(store, ids, action, expected = new Map()) {
    if (!['move','restore','purge'].includes(action)) throw new Error('操作无效');
    const now = Date.now();
    function change(item) {
      if (!item || (action === 'move') !== active(item) ||
          expected.has(item.id) && expected.get(item.id) !== item.deletedAt)
        throw new Error('资料已变化，请重新打开回收站');
      if (action === 'move') return { ...item, deletedAt: now };
      if (action === 'purge') return null;
      const { deletedAt, ...record } = item;
      return record;
    }
    if (store === 'words' || store === 'characters') {
      const [key, type] = store === 'words' ? [WORDS_KEY,'word'] : [CHARACTERS_KEY,'character'];
      const list = readLocalLibrary(key, type);
      const selected = new Set(ids);
      if (list.filter(row => selected.has(row.id)).length !== ids.length) throw new Error('资料已变化');
      writeLocalLibrary(key, type, list.map(row => selected.has(row.id) ? change(row) : row).filter(Boolean), true);
      return;
    }
    await new Promise((resolve, reject) => {
      const tx = archiveTransaction(store, 'readwrite'), records = tx.objectStore(store);
      let failure;
      tx.oncomplete = resolve;
      tx.onabort = () => reject(failure || tx.error || new Error('操作中止'));
      for (const id of ids) {
        const request = records.get(id);
        request.onsuccess = () => {
          try {
            const next = change(request.result);
            if (next) records.put(next);
            else records.delete(id);
          } catch (error) { failure = error; tx.abort(); }
        };
      }
    });
  }

  function artworkMetadata({ blob, ...record }) {
    return { ...record, _backupBlobSize: blob?.size ?? blob?.bytes?.byteLength ?? 0 };
  }

  function backupArtworkMetadata({ omitEncodings = false } = {}) {
    return new Promise((resolve, reject) => {
      const records = [], tx = archiveTransaction('artworks', 'readonly');
      const request = tx.objectStore('artworks').openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const metadata = artworkMetadata(cursor.value);
        // List views need reference IDs, not a Base64 copy of every V3 reference.
        // Cursor values are detached clones. Never modify the archived artwork.
        if (omitEncodings && Array.isArray(metadata.vibes)) {
          for (const reference of metadata.vibes) {
            if (typeof reference?.encoding !== 'string') continue;
            metadata._backupEncodingSize = (metadata._backupEncodingSize || 0) + reference.encoding.length + 16;
            delete reference.encoding;
          }
        }
        records.push(metadata);
        cursor.continue();
      };
      tx.oncomplete = () => resolve(records);
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('读取图片资料失败'));
    });
  }

  // Commit related records together; caches are refreshed only after success.
  async function commitRecords(writes = {}, removals = {}) {
    return withArtworkStorage(async () => {
    if (writes.artworks) writes = { ...writes, artworks: await Promise.all(writes.artworks.map(artworkForStorage)) };
    const stores = [...new Set([...Object.keys(writes), ...Object.keys(removals)])];
    return new Promise((resolve, reject) => {
      const tx = archiveTransaction(stores, 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error('保存失败，本次修改已撤销'));
      tx.onerror = () => {};
      try {
        for (const [name, records] of Object.entries(writes)) for (const record of records) tx.objectStore(name).put(record);
        for (const [name, ids] of Object.entries(removals)) for (const id of ids) tx.objectStore(name).delete(id);
      } catch (error) { tx.abort(); reject(error); }
    });
    });
  }

  function archiveTransaction(stores, mode) {
    if (mode === 'readwrite' && document.documentElement.dataset.stage === 'blocked')
      throw new Error('档案处于保护状态，无法写入');
    return db.transaction(stores, mode);
  }
  async function diagnose() {
    const issues = [];
    if (await journal()) issues.push('存在中断的恢复日志');
    const groups = { artworks: await backupArtworkMetadata({ omitEncodings: true }),
      recipes: await dbAll('recipes'), collections: await dbAll('collections'), vibes: await dbAll('vibes') };
    for (const [name, key] of [['words', WORDS_KEY], ['characters', CHARACTERS_KEY]]) {
      try {
        const list = JSON.parse(localStorage.getItem(key) ?? '[]');
        if (!Array.isArray(list)) throw new Error();
        groups[name] = list;
      } catch { issues.push(name + ' JSON 格式损坏'); groups[name] = []; }
    }
    const ids = {};
    for (const [type, rows] of Object.entries(groups)) {
      ids[type] = new Set();
      const transfers = new Set();
      for (const row of rows) {
        if (!row?.id || ids[type].has(String(row.id))) issues.push(type + ' 编号缺失或重复');
        ids[type].add(String(row?.id));
        if (row?.transferId && transfers.has(row.transferId)) issues.push(type + ' 迁移编号冲突');
        if (row?.transferId) transfers.add(row.transferId);
      }
    }
    const check = (type, id) => { if (id && !ids[type].has(String(id))) issues.push(type + ' 引用缺失'); };
    for (const rows of Object.values(groups)) for (const row of rows) {
      if (!row) continue;
      check('collections', row.folderId);
      check('recipes', row.recipeId);
      check('artworks', row.coverArtworkId);
      check('words', row.sceneWordId);
      for (const id of Array.isArray(row.exampleWordIds) ? row.exampleWordIds : []) check('words', id);
      for (const id of Backup.artworkCharacterIds(row)) check('characters', id);
      for (const items of [row.items, row.vibes, row.defaultParams?.vibes, row.wordSources])
        if (Array.isArray(items)) for (const ref of items) {
          if (items === row.wordSources) check('words', ref?.wordId);
          else check('vibes', ref?.id);
        }
    }
    const space = await navigator.storage?.estimate?.().catch(() => null);
    if (space?.quota && space.usage > space.quota * 0.9) issues.push('可用空间低于 10%');
    if (!localStorage.getItem(MIGRATION_KEY)) issues.push('旧库迁移未完成');
    return issues;
  }

  function libraryError(key) { return libraryErrors.get(key); }

  return Object.freeze({
    diagnose, exclusive, journal, beginRestore, recoverRestore, restoreKey,
    transaction: archiveTransaction, libraryError, savePreference, dbAll, commitRecords, dbAdd,
    normalizeLibraryRecord, backupArtworkMetadata, libraryForDisplay, writeLocalLibrary, dbGet,
    dbPut, patchRecipe, changeTrash, active, changeGalleryArtworks, writeGallery,
    archiveGeneratedArtwork, readLocalLibrary, withArtworkStorage, artworkForStorage, dbDelete,
    openDB, updateStorageStatus, artworkMetadata,
    get ready() { return Boolean(db); },
  });
})();
