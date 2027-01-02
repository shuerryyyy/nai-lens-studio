'use strict';

(() => {
  const types = { artworks: '图片', recipes: '配方', characters: '人物', words: '散词', vibes: 'Vibe', collections: '文件夹' };
  const type = $('trashType'), search = $('trashSearch'), list = $('trashList');
  for (const [key, name] of Object.entries(types)) type.add(new Option(name, key));
  let rows = [], visible = [], loading = 0;
  const select = $('trashSelect');
  function syncSelection() {
    const all = visible.length > 0 && !list.querySelector('input:not(:checked)');
    select.disabled = !visible.length;
    select.setAttribute('aria-pressed', String(all));
    select.setAttribute('aria-label', all ? '取消全选当前' : '全选当前');
  }
  const title = row => row.name || row.title || types[type.value] + ' #' + row.id;
  function render() {
    const query = search.value.trim().toLowerCase();
    visible = rows.filter(row => row.deletedAt && [title(row), row.id, row.note, row.content, row.tags]
      .join(' ').toLowerCase().includes(query)).sort((a,b) => b.deletedAt - a.deletedAt);
    $('trashCount').textContent = visible.length + ' 项 · 不会自动清空';
    list.replaceChildren();
    for (const [index, row] of visible.entries()) {
      const label = document.createElement('label'), box = document.createElement('input');
      box.type = 'checkbox';
      box.value = index;
      label.append(box, title(row) + ' · ' + new Date(row.deletedAt).toLocaleString());
      list.append(label);
    }
    syncSelection();
  }
  async function load() {
    const revision = ++loading;
    rows = visible = [];
    list.replaceChildren();
    syncSelection();
    $('trashCount').textContent = '正在读取…';
    try {
      const key = type.value;
      const records = key === 'words' ? StudioStorage.readLocalLibrary(WORDS_KEY,'word')
        : key === 'characters' ? StudioStorage.readLocalLibrary(CHARACTERS_KEY,'character')
        : key === 'artworks' ? await StudioStorage.backupArtworkMetadata({omitEncodings:true})
        : await StudioStorage.dbAll(key);
      if (revision !== loading) return;
      rows = records;
      render();
    } catch (error) { $('trashCount').textContent = error.message; }
  }
  $('openTrash').onclick = () => {
    search.value = '';
    showDialog('trashDialog');
    load();
  };
  type.onchange = () => load();
  search.oninput = render;
  list.onchange = syncSelection;
  select.onclick = () => {
    const checked = select.getAttribute('aria-pressed') !== 'true';
    list.querySelectorAll('input').forEach(box => box.checked = checked);
    syncSelection();
  };
  async function apply(action) {
    const picked = [...list.querySelectorAll('input:checked')].map(box => visible[box.value]);
    if (!picked.length) return toast('请先选择资料');
    const key = type.value, count = picked.length + ' 项' + types[key];
    if (action === 'purge') {
      const ids = new Set(picked.map(row => row.id));
      if (key === 'vibes' && rows.some(row => !ids.has(row.id) && row.type === 'bundle' && row.items.some(item => ids.has(item.id))))
        return toast('素材仍被组合引用，请先处理对应组合。');
      if (!confirm('永久删除 ' + count + '？关联资料不会一并删除，引用可能失效。') ||
          !confirm('再次确认永久删除 ' + count + '。操作后无法恢复。')) return;
    } else {
      const names = new Set(rows.filter(StudioStorage.active).map(row => row.name));
      if (picked.some(row => row.name && names.has(row.name)) &&
          !confirm('存在同名资料。按各自原编号保留两份，不合并。是否继续？')) return;
      if (picked.some(row => row.folderId && !Folders.orderedCollections(key).some(folder => folder.id === row.folderId)) &&
          !confirm('原文件夹缺失。先显示在未归入文件夹并保留原关联，是否继续？')) return;
    }
    try {
      await StudioStorage.exclusive(() => StudioStorage.changeTrash(key, picked.map(row => row.id), action,
        new Map(picked.map(row => [row.id, row.deletedAt]))));
      await Library.refreshData();
      await Vibes.refreshVibes();
      if (key === 'characters') SceneRoles.render();
      Workbench.updateActiveCharacterLabel();
      if ($('backupDialog').open) $('includeTrash').onchange();
      toast((action === 'purge' ? '已永久删除 ' : '已恢复 ') + count);
    } catch (error) { toast(error.message); }
    await load();
  }
  $('trashRestore').onclick = () => apply('restore');
  $('trashPurge').onclick = () => apply('purge');
  $('trashDialog').addEventListener('close', () => { loading++; rows = visible = []; list.replaceChildren(); });
})();
