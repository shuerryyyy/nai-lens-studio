'use strict';

// Only our explicit syntax is live. Square brackets remain normal prompt text
// unless the user asks the word editor to recognize placeholders.
const SceneRoles = (() => {
  const marker = /【人物·([^【】|\r\n]+?)(?:\|(男生|女生))?】/g;
  const word = $('wordContent'), scene = $('scenePrompt'), combined = $('characterPrompt');
  const host = $('characterRows'), view = $('sceneChips');
  const pins = new Map();
  let rows = [], lastScene = '';

  function gender(value) {
    const boy = /(?:^|[,\s:])(?:1boy|boy|male|man|男|男性|男生|男孩|男人)(?=$|[,\s:])/i.test(value);
    const girl = /(?:^|[,\s:])(?:1girl|girl|female|woman|女|女性|女生|女孩|女人)(?=$|[,\s:])/i.test(value);
    return boy === girl ? '' : boy ? '男生' : '女生';
  }

  function slots(text) {
    // The first occurrence retains the key used by existing settings and
    // gallery records. A vertical bar cannot occur in a role name.
    const counts = new Map(), result = [];
    for (const [, name, sex] of text.matchAll(marker)) {
      const index = (counts.get(name) || 0) + 1;
      counts.set(name, index);
      const key = index === 1 ? name : name + '|' + index;
      result.push({ name, key, index, sex: sex || gender(name), number: Number(/^人物\s*(\d+)$/.exec(name)?.[1]) });
    }
    for (const slot of result) slot.label = counts.get(slot.name) > 1 ? slot.name + ' ' + slot.index : slot.name;
    return result;
  }

  function token(name, sex) {
    return '【人物·' + name + (sex && gender(name) !== sex ? '|' + sex : '') + '】';
  }

  function knownRoles() {
    const names = new Map();
    for (const {name, sex} of readAliases() || []) names.set(name, sex);
    for (const slot of slots(scene.value)) names.set(slot.name, slot.sex || names.get(slot.name) || '');
    for (const person of Characters.characters()) {
      for (const profile of [person,...(person.forms || [])]) {
        for (const name of profile.roles || []) if (!names.has(name)) names.set(name, gender(name));
      }
    }
    return names;
  }

  // Reserve explicit and named matches first, so an earlier anonymous slot
  // cannot consume the only compatible character for a later one.
  function resolve() {
    const list = slots(scene.value), assigned = new Map(), used = new Set();
    const all = rows.length ? rows : combined.value.trim() ? [{ text: combined.value }] : [];
    function assign(slot, row) {
      assigned.set(slot.key, row);
      if (row) used.add(row);
    }
    const sex = row => row.sex || gender(row.text);
    for (const slot of list) if (pins.has(slot.key)) assign(slot, pins.get(slot.key));
    const order = list.length > 1 ? [...list].sort((a, b) => a.index - b.index) : list;
    const compatible = (slot, row) => row.text.trim() && !(slot.sex && sex(row) && slot.sex !== sex(row));
    function fill(match) {
      for (const slot of order) {
        if (assigned.has(slot.key)) continue;
        const row = all.find((item, i) => !used.has(item) && compatible(slot, item) && match(slot, item, i));
        if (row) assign(slot, row);
      }
    }
    fill((slot, row) => slot.name === row.role);
    // Two profiles may share a role. Reassign only automatic matches and
    // only if that lets another named slot find its own character.
    const matches = new Map();
    function matchProfile(slot, seen) {
      const candidates = all.filter(row => !used.has(row) && row.roles?.includes(slot.name) && compatible(slot, row));
      const free = candidates.find(row => !matches.has(row));
      if (free) { matches.set(free, slot); return true; }
      for (const row of candidates) {
        if (seen.has(row)) continue;
        seen.add(row);
        if (matchProfile(matches.get(row), seen)) {
          matches.set(row, slot);
          return true;
        }
      }
      return false;
    }
    for (const slot of order) if (!assigned.has(slot.key) && !['男生', '女生'].includes(slot.name)) matchProfile(slot, new Set());
    for (const [row, slot] of matches) assign(slot, row);
    fill((slot, row) => row.roles?.includes(slot.name));
    fill((slot, row) => slot.sex && slot.sex === sex(row));
    fill((slot, row, index) => slot.number === index + 1);
    fill(() => true);
    // Reuse a same-name assignment only after all distinct candidates have
    // had a chance. A manually emptied position must stay empty.
    const first = new Map();
    for (const slot of list) {
      const row = assigned.get(slot.key);
      if (row && !first.has(slot.name)) first.set(slot.name, row);
    }
    for (const slot of list) {
      const row = first.get(slot.name);
      if (row && !assigned.has(slot.key) && compatible(slot, row)) assign(slot, row);
    }
    const active = all.filter(row => row.text.trim() && (!list.length || used.has(row)));
    return { list, assigned, active, marked: list.length > 0 };
  }

  // Only adjust separators touching an insertion. Never normalize weighted
  // tags, descriptive prose or commas elsewhere in the template.
  function expand({ marked, assigned, list } = resolve()) {
    if (!marked) return scene.value.trim();
    let out = '', pos = 0, index = 0;
    for (const match of scene.value.matchAll(marker)) {
      out += scene.value.slice(pos, match.index);
      pos = match.index + match[0].length;
      let text = assigned.get(list[index++].key)?.text.trim().replace(/^,+\s*|\s*,+$/g, '') || '';
      const left = /(?:^|[,，:：\n])[ \t]*(1boy|1girl)[ \t]*[,，][ \t]*$/i.exec(out);
      if (left) text = text.replace(new RegExp('^(?:' + left[1] + '(?:[ \\t]*[,，][ \\t]*|$))+', 'i'), '');
      const rest = scene.value.slice(pos);
      const right = /^[ \t]*[,，][ \t]*(1boy|1girl)(?=[ \t]*(?:[,，]|\n|$))/i.exec(rest);
      if (right) text = text.replace(new RegExp('(?:(?:^|[,，][ \\t]*)' + right[1] + ')+$', 'i'), '');
      if (!text) {
        if (left && right && left[1].toLowerCase() === right[1].toLowerCase()) {
          out = out.replace(/[,，][ \t]*$/, '');
          pos += right[0].length;
        } else if (/(?:^|[,，\n:：])[ \t]*$/.test(out)) {
          pos += /^[ \t]*[,，][ \t]*/.exec(rest)?.[0].length || 0;
        }
        if (/^[ \t]*(?:\n|$|[.。;])/.test(scene.value.slice(pos))) out = out.replace(/[ \t]*[,，][ \t]*$/, '');
        else if (/[ \t]$/.test(out)) pos += /^[ \t]+/.exec(scene.value.slice(pos))?.[0].length || 0;
      }
      out += text;
    }
    return (out + scene.value.slice(pos)).trim();
  }

  // Older forms didn't store identities. Keep shared names, correcting only
  // inherited gender labels when a form has a clear gender of its own.
  function identity(person, form) {
    const base = person.roles || [];
    const original = gender(person.gender) || gender(Characters.characterPrompt(person));
    if (!form) return {roles:base, sex:original || base.map(gender).find(Boolean) || ''};
    const inferred = gender(form.text) || gender(form.appearance?.gender) || gender(form.name);
    const roles = form.roles ?? [...new Set(base.map(name =>
      inferred && gender(name) && gender(name) !== inferred ? inferred : name))];
    return {roles, sex:roles.map(gender).find(Boolean) || inferred || original};
  }

  function fromPerson(person) {
    const text = Characters.characterPrompt(person);
    return { id: person.id, name: person.name, text, formId: '', outfitId: '', role:'', ...identity(person) };
  }

  // Keep temporary prompt edits, manual assignments and the current seed.
  function refreshPerson(person, previous) {
    if (!previous || !rows.some(row => row.id === person.id)) return;
    for (const row of rows) if (row.id === person.id) {
      row.name = person.name;
      const form = Looks.formOf(person,row.formId);
      if (row.formId && !form) continue;
      const before = identity(previous,Looks.formOf(previous,row.formId));
      const current = identity(person,form);
      if (row.lookNegative === undefined || JSON.stringify(before.roles) !== JSON.stringify(current.roles)) {
        row.roles = current.roles;
        if (row.sex === before.sex || row.formId) row.sex = current.sex;
      }
    }
    render();
    NaiAdapters.invalidateCheck();
    Workbench.saveSettings();
  }

  function snapshot(archive, freeze = false) {
    const saved = archive ? archive.active : rows;
    // A picture stores only participating drafts. Keep the original assignment
    // when removing idle drafts would change a numbered slot on reuse.
    const byId = archive || freeze ? new Map(Characters.characters().map(person=>[person.id,person])) : null;
    const bindings = archive ? [...archive.assigned] : [...pins];
    return {
      characterRows: saved.map(({ id, text, name, role, roles, sex, formId, outfitId, styleIds, lookNegative }) => {
        const person = byId?.get(id);
        const negative = lookNegative ?? (person ? Looks.negative(person,formId) : undefined);
        return {id,text,name,role,roles:roles || [],sex,formId,outfitId,
          ...(styleIds?.length ? {styleIds:[...styleIds]} : {}),
          ...(negative != null ? {lookNegative:negative} : {})};
      }),
      roleBindings: bindings.map(([name, row]) => [name, saved.indexOf(row), !pins.has(name)])
    };
  }

  function legacyRows(ids) {
    const people = Characters.characters();
    const known = ids.map(id => people.find(person => person.id === id)).filter(Boolean).map(fromPerson);
    const text = combined.value.trim();
    const parts = [];
    let start = 0;
    for (const person of known) {
      if (!person.text) continue;
      // Only split at whole, exact prompt boundaries. Keep free text as-is.
      const index = (', ' + text + ', ').indexOf(', ' + person.text + ', ', start);
      if (index < start) continue;
      if (index > start) parts.push({ text: text.slice(start, index - 2) });
      parts.push(person);
      start = index + person.text.length + 2;
    }
    if (start < text.length) parts.push({ text: text.slice(start) });
    return parts.map(row => row.text).join(', ') === text ? parts : [];
  }

  function restore(source, ids, live = false) {
    const valid = new Set(ids);
    const saved = source.characterRows;
    rows = [];
    pins.clear();
    lastScene = scene.value;
    if (Array.isArray(saved) && saved.every(row => typeof row?.text === 'string')) {
      const people = saved.some(row => row.id && (!row.roles || live && row.formId)) ? Characters.characters() : [];
      rows = saved.map(row => ({
        id: valid.has(row.id) ? row.id : '', name: String(row.name || ''), text: row.text,
        roles: Array.isArray(row.roles) ? row.roles.filter(name => typeof name === 'string') :
          (valid.has(row.id) && people.find(person => person.id === row.id)?.roles) || [],
        role: String(row.role || ''), sex: gender(row.sex),
        ...(Array.isArray(row.styleIds) ? {styleIds:row.styleIds.filter(id=>typeof id === 'string')} : {}),
        ...(typeof row.lookNegative === 'string' ? {lookNegative:row.lookNegative} : {}),
        formId: String(row.formId || ''), outfitId: String(row.outfitId || '')
      }));
      for (const row of rows) {
        const person = row.id && people.find(item => item.id === row.id);
        const form = person && Looks.formOf(person,row.formId);
        if (live && form && row.lookNegative === undefined) Object.assign(row,identity(person,form));
      }
      const bindings = Array.isArray(source.roleBindings) ? source.roleBindings.filter(entry =>
        Array.isArray(entry) && typeof entry[0] === 'string' && Number.isInteger(entry[1])) : [];
      for (const [name, index, auto] of bindings) if (!auto) pins.set(name, rows[index] || null);
      const natural = resolve().assigned;
      for (const [name, index, auto] of bindings) {
        if (auto && rows[index] && natural.get(name) !== rows[index]) pins.set(name, rows[index]);
      }
    } else if (ids.length) {
      rows = legacyRows(ids);
    }
    if (!rows.length && combined.value.trim()) rows.push({ text: combined.value });
    sync();
    render();
  }

  function sync() {
    combined.value = rows.map(row => row.text.trim()).filter(Boolean).join(', ');
    $('characterSelectIds').value = JSON.stringify([...new Set(rows.map(row => row.id).filter(Boolean))]);
  }

  function commit(redraw = true) {
    sync();
    Workbench.discardReusedPrompt();
    NaiAdapters.invalidateCheck();
    if (redraw) render();
    else renderScene();
    Workbench.saveSettings();
  }

  function removeUnusedBlank() {
    if (rows.length === 1 && !rows[0].id && !rows[0].text.trim() && !rows[0].role && ![...pins.values()].includes(rows[0])) rows = [];
  }

  function pick(people, append, target) {
    const incoming = people.map(person=>{
      const choice = Looks.preferred(person);
      return {...fromPerson(person),...choice,...identity(person,Looks.formOf(person,choice.formId)),lookNegative:undefined};
    });
    if (!target?.row) removeUnusedBlank();
    if (target) {
      const row = incoming[0];
      if (target.row && rows.includes(target.row)) {
        row.role = row.roles.length || row.formId ? '' : target.row.role;
        Object.assign(target.row, row);
        if (target.slot) bind(target.slot, target.row);
      } else {
        if (target.slot) bind(target.slot, row);
        rows.push(row);
      }
    } else {
      if (!append) { rows = []; pins.clear(); }
      else if (!rows.length && combined.value.trim()) rows.push({ text: combined.value });
      rows.push(...incoming);
    }
    Workbench.resetSeedForSource();
    commit();
  }

  function forgetExcept(ids) {
    for (const row of rows) if (row.id && !ids.includes(row.id)) { row.id = ''; row.name = ''; }
    render();
  }

  function bind(slot, row) {
    const map = resolve().assigned;
    const previous = map.get(slot);
    if (row) for (const [other, value] of map) {
      if (value === row && other !== slot) {
        const sameRole = other.split('|')[0] === slot.split('|')[0];
        pins.set(other, sameRole ? row : previous || null);
      }
    }
    pins.set(slot, row);
  }

  function changeScene() {
    if (lastScene === scene.value) return;
    lastScene = scene.value;
    const list = slots(lastScene);
    if (document.activeElement === scene || document.activeElement === view) {
      for (const key of pins.keys()) if (!list.some(slot => slot.key === key)) pins.delete(key);
    } else pins.clear();
    if (!rows.length && list.length) {
      render();
    } else renderScene();
    NaiAdapters.invalidateCheck();
  }

  // Keep the original marker syntax in the textarea for storage, preview and generation.
  function sceneText(root, atEnd = true) {
    let text = '';
    for (const node of root.childNodes) {
      // Chromium adds a separate newline to hold the caret on the final empty line.
      if (atEnd && !node.nextSibling && node.data === '\n' && text.endsWith('\n')) break;
      if (node.nodeType === Node.TEXT_NODE) text += node.data;
      else if (node.dataset?.marker) text += node.dataset.marker;
      else if (node.nodeName === 'BR') {
        if (node.nextSibling || !atEnd) text += '\n';
      } else {
        if (node.previousSibling && node.nodeName === 'DIV') text += '\n';
        text += sceneText(node, atEnd && !node.nextSibling);
      }
    }
    return text;
  }

  view.addEventListener('input', () => {
    scene.value = sceneText(view);
    scene.dispatchEvent(new Event('input', { bubbles: true }));
  });
  function copySceneSelection(event) {
    const selection = getSelection();
    if (!event.clipboardData || !selection.rangeCount || selection.isCollapsed) return;
    const fragment = selection.getRangeAt(0).cloneContents();
    if (!fragment.querySelector('[data-marker]')) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', sceneText(fragment));
    if (event.type === 'cut') document.execCommand('delete');
  }
  view.addEventListener('copy', copySceneSelection);
  view.addEventListener('cut', copySceneSelection);

  // Save offsets before the toolbar or dialog takes focus. A chip occupies
  // the length of its stored marker, regardless of the displayed name.
  function rememberSceneRange() {
    const selection = getSelection();
    if (view.hidden || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!view.contains(range.commonAncestorContainer)) return;
    const prefix = document.createRange();
    prefix.selectNodeContents(view);
    prefix.setEnd(range.startContainer, range.startOffset);
    const start = sceneText(prefix.cloneContents(), false).length;
    const length = range.collapsed ? 0 : sceneText(range.cloneContents(), false).length;
    scene.setSelectionRange(start, start + length);
  }
  $('markSceneRole').addEventListener('pointerdown', rememberSceneRange);
  view.addEventListener('blur', rememberSceneRange);
  // Finish an edit before switching fields or turning newly typed markers into chips.
  scene.addEventListener('blur', renderScene);
  view.addEventListener('blur', renderScene);
  scene.labels[0].addEventListener('click', event => {
    if (view.hidden) return;
    event.preventDefault();
    view.focus();
  });

  function renderInline(list, assigned) {
    const editing = document.activeElement === view;
    if (document.activeElement !== scene && !editing) {
      scene.hidden = !!list.length && view.contentEditable === 'plaintext-only';
      view.hidden = !scene.hidden;
    }
    if (view.hidden) return;

    // Leave text nodes intact while typing so the caret, IME and undo history survive.
    let chips = [...view.querySelectorAll('[data-marker]')];
    if ((!editing && chips.length !== list.length) || sceneText(view) !== scene.value) {
      const scroll = view.scrollTop;
      let offset = 0;
      view.replaceChildren();
      chips = [];
      for (const match of scene.value.matchAll(marker)) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'role-chip';
        chip.contentEditable = 'false';
        chip.dataset.marker = match[0];
        view.append(scene.value.slice(offset, match.index), chip);
        chips.push(chip);
        offset = match.index + match[0].length;
      }
      view.append(scene.value.slice(offset));
      view.scrollTop = scroll;
    }
    chips.forEach((chip, i) => {
      const slot = list[i];
      if (!slot) return;
      const row = assigned.get(slot.key);
      const name = row && (row.name || '人物 ' + (rows.indexOf(row) + 1));
      const label = name ? slot.name + ' · ' + name : '＋ ' + slot.label;
      if (chip.textContent !== label) chip.textContent = label;
      chip.title = slot.label + ' · ' + (name || '选择人物');
      chip.setAttribute('aria-label', chip.title);
      chip.onclick = () => chooseSlot(slot);
    });
  }

  function renderScene() {
    const { marked, assigned, active, list } = resolve();
    $('resetRoles').hidden = !pins.size;
    $('swapRoles').hidden = list.length !== 2 || assigned.get(list[0].key) === assigned.get(list[1].key);
    renderInline(list, assigned);
    [...host.children].forEach((card, i) => {
      const row = rows[i];
      const conflict = row.sex && list.some(slot=>slot.sex && slot.sex !== row.sex &&
        (assigned.get(slot.key) === row || (row.formId && !active.includes(row) && !assigned.has(slot.key))));
      const label = conflict ? (active.includes(row) ? '性别不匹配' : '未出场 · 性别不匹配') : list.find(slot => assigned.get(slot.key) === row)?.label;
      card.querySelector('.row-role').classList.toggle('look-warning',conflict);
      card.querySelector('.row-role').textContent = label || (marked ? '未出场' : row.role || row.roles?.[0] || row.sex || gender(row.text) || '身份');
      card.classList.toggle('inactive', marked && !active.includes(row));
    });
  }

  function focusRow(row) {
    const card = host.children[rows.indexOf(row)];
    if (!card) return;
    const input = card.querySelector('textarea');
    input.hidden = false;
    card.querySelector('.row-title').setAttribute('aria-expanded', 'true');
    input.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'nearest' });
  }

  function chooseSlot({ key, name, label }) {
    const { assigned } = resolve();
    const row = assigned.get(key);
    const shared = row && [...assigned.values()].filter(value => value === row).length > 1;
    $('slotTitle').textContent = label;
    const choices = $('slotChoices');
    choices.replaceChildren();
    rows.forEach((item, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(item === row));
      const title = item.name || '人物 ' + (index + 1);
      button.innerHTML = '<b>' + escapeHTML(title) + '</b><span>' + escapeHTML(item.text) + '</span>' + icon(item === row ? 'check' : 'chevron-right');
      button.onclick = () => {
        closeDialog('slotDialog');
        if (item !== row) { bind(key, item); commit(); }
        focusRow(item);
      };
      choices.append(button);
    });
    $('slotEmpty').onclick = () => { closeDialog('slotDialog'); bind(key, null); commit(); };
    $('slotPick').onclick = () => { closeDialog('slotDialog'); Picker.openPicker('character', { slot: key, row: shared ? null : row }); };
    $('slotManual').onclick = () => {
      closeDialog('slotDialog');
      removeUnusedBlank();
      const item = { text: '', role: name };
      bind(key, item);
      rows.push(item);
      commit();
      focusRow(item);
    };
    showDialog('slotDialog');
  }

  $('resetRoles').onclick = () => { pins.clear(); commit(); };
  $('swapRoles').onclick = () => {
    const { list, assigned } = resolve();
    const [a, b] = list.map(slot => slot.key);
    pins.set(a, assigned.get(b) || null);
    pins.set(b, assigned.get(a) || null);
    commit();
  };
  $('addCharacterRow').onclick = () => {
    if (!rows.length && combined.value.trim()) rows.push({ text: combined.value });
    const row = { text: '' };
    rows.push(row);
    commit();
    focusRow(row);
  };

  function lookControls(card, person, row, input, bar) {
    const controls = document.createElement('div');
    controls.className = 'archive-actions look-controls';
    if (!person) {
      if (row.formId || row.outfitId || row.styleIds?.length) {
        controls.textContent = '原方案不可用，保留当时的提示词';
        card.append(controls);
      }
      return;
    }
    const { forms = [], outfits = [], lookStyles = [], lookCombinations = [] } = person;
    const current = Looks.assemble(person,row);
    const missing = row.formId && !Looks.formOf(person,row.formId) || !Looks.same(row,current);
    function change(next) {
      if (next.formId && !Looks.formOf(person,next.formId)) return toast('原形态已失效，请先选择形态');
      if (missing || row.text !== current.text) {
        if (!confirm('此行有临时修改或旧快照，使用新方案替换此行提示词？')) return;
      }
      const result = Looks.assemble(person,next);
      if (!Looks.same(result,next)) return toast('所选造型与原词不匹配或替换范围重叠，保留原文');
      const switched = row.formId !== result.formId;
      Object.assign(row,result);
      delete row.lookNegative;
      if (switched) Object.assign(row,{role:''},identity(person,Looks.formOf(person,row.formId)));
      Looks.remember(person,row);
      commit();
    }
    function select(label, entries, value, initial, apply) {
      const field = document.createElement('select');
      field.setAttribute('aria-label', label);
      field.add(new Option(initial, ''));
      for (const entry of entries) field.add(new Option(entry.name, entry.id));
      if (value && !entries.some(entry => entry.id === value)) field.add(new Option('原' + label + '已失效',value));
      field.value = value || '';
      field.onchange = () => {
        const id = field.value;
        field.value = value || '';
        apply(id);
      };
      controls.append(field);
    }
    if (forms.length || row.formId) {
      const choice = document.createElement('div');
      choice.className = 'import-form row-form';
      choice.append(Looks.importControl(person,id => change(Looks.preferred(person,id)),row));
      bar.firstElementChild.after(choice);
    }
    for (const part of Looks.parts) {
      const items = lookStyles.filter(s=>s.part === part && Looks.fits(s,row.formId) && Looks.range(Looks.base(person,row.formId),s));
      const active = lookStyles.find(s=>s.part === part && row.styleIds?.includes(s.id));
      if (!items.length && !active) continue;
      select(part,items,active?.id,'默认'+part,id=>{
        const styleIds = lookStyles.filter(s => s.part === part ? s.id === id : row.styleIds?.includes(s.id)).map(s=>s.id);
        change({...row,styleIds});
      });
    }
    const available = outfits.filter(item => Looks.fits(item,row.formId));
    if (available.length || row.outfitId) select('服装', available,row.outfitId,'不追加服装',outfitId => change({...row,outfitId}));
    if (lookCombinations.length) select('常用搭配',lookCombinations,'','常用搭配',id => {
      const item = lookCombinations.find(c=>c.id===id);
      if (item) change(item);
    });
    if (missing) controls.append('原方案不可用，保留当时的提示词');
    if (controls.childElementCount || missing) card.append(controls);
    const save = quietTool('save','另存造型');
    const menu = document.createElement('div');
    menu.className = 'look-buttons';
    menu.hidden = true;
    save.setAttribute('aria-expanded','false');
    save.onclick = () => {
      menu.hidden = !menu.hidden;
      save.setAttribute('aria-expanded', String(!menu.hidden));
    };
    bar.insertBefore(save,bar.lastChild);
    for (const [key,title] of [['forms','另存为新形态'],['lookStyles','另存局部造型'],['outfits','另存服装'],['lookCombinations','存为常用搭配'],['','恢复原设']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'role-chip';
      button.textContent = title;
      button.onclick = () => {
        if (!key) return change({formId:'',outfitId:'',styleIds:[]});
        if (key !== 'forms' && missing) return toast('原方案失效，请先另存为新形态');
        if (key === 'lookCombinations' && current.text !== row.text) return toast('本行有临时改词，请先另存为新形态或局部造型');
        Characters.saveFromRow(row,key,input.value.slice(input.selectionStart,input.selectionEnd).trim());
      };
      menu.append(button);
    }
    card.append(menu);
  }

  function render() {
    if (!rows.length && slots(scene.value).length) rows.push({ text: combined.value });
    host.replaceChildren();
    combined.hidden = rows.length > 0;
    const people = new Map(Characters.characters().map(person => [person.id, person]));
    rows.forEach((row, i) => {
      const title = row.name || '人物 ' + (i + 1);
      const card = document.createElement('div');
      card.className = 'person-row';
      const bar = document.createElement('div');
      bar.className = 'row-tools';
      const input = document.createElement('textarea');
      input.value = row.text;
      input.setAttribute('aria-label', title + '的提示词');
      input.oninput = () => { row.text = input.value; commit(false); };
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'row-title';
      toggle.innerHTML = icon('chevron-right') + '<span>' + escapeHTML(title) + '</span>';
      toggle.setAttribute('aria-label', title);
      toggle.setAttribute('aria-expanded', 'true');
      toggle.onclick = () => {
        input.hidden = !input.hidden;
        toggle.setAttribute('aria-expanded', String(!input.hidden));
      };
      const role = document.createElement('button');
      role.type = 'button';
      role.className = 'row-role role-chip';
      role.setAttribute('aria-label', '设置' + title + '的身份');
      role.onclick = () => editRole(row);
      const replace = quietTool('replace', '替换' + title);
      replace.onclick = () => Picker.openPicker('character', { row });
      const remove = quietTool('x', '移除' + title);
      remove.onclick = () => {
        rows.splice(i, 1);
        for (const [name, value] of pins) if (value === row) pins.delete(name);
        if (!rows.length) pins.clear();
        commit();
      };
      bar.append(toggle, role, replace, remove);
      card.append(bar);
      lookControls(card, people.get(row.id), row, input, bar);
      card.append(input);
      host.append(card);
      const activeForm = bar.querySelector('.row-form [aria-pressed=true]');
      if (activeForm) {
        const group = activeForm.parentElement;
        group.scrollLeft = Math.max(0,activeForm.getBoundingClientRect().right - group.getBoundingClientRect().right);
      }
    });
    renderScene();
  }

  function updateEditor() {
    const enabled = $('wordKind').value === 'scene';
    $('roleTools').hidden = !enabled;
    const chips = $('wordRoles');
    chips.replaceChildren();
    if (!enabled) return;
    for (const slot of slots(word.value)) {
      if (slot.index > 1) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'role-chip';
      button.innerHTML = icon('plus') + escapeHTML(slot.name);
      button.onclick = () => insert(token(slot.name, slot.sex), word.selectionStart, word.selectionEnd);
      chips.append(button);
    }
  }

  function insert(value, start, end) {
    word.setRangeText(value, start, end, 'end');
    word.focus({ preventScroll: true });
    updateEditor();
  }

  function insertSceneRole(value, start, end) {
    const old = scene.value;
    const index = slots(old.slice(0, start)).length;
    scene.setRangeText(value, start, end, 'end');
    if (old !== scene.value) Workbench.sceneMarkerAdded(old, start, end, value);
    // Inserting before a repeated role changes its occurrence number. Keep
    // manual assignments (including empty ones) on the surviving markers.
    if (pins.size && old !== scene.value) {
      const previous = slots(old), next = slots(scene.value);
      const saved = new Map(pins);
      pins.clear();
      next.forEach((slot, i) => {
        if (i === index) return;
        // Match the unchanged prefix from the start and suffix from the end.
        const prior = i < index ? previous[i] : previous.at(i - next.length);
        if (prior?.name === slot.name && saved.has(prior.key)) pins.set(slot.key, saved.get(prior.key));
      });
    }
    lastScene = scene.value;
    commit(!rows.length);
    const chip = view.querySelectorAll('[data-marker]')[index];
    if (view.hidden || !chip) return scene.focus({ preventScroll: true });
    view.focus({ preventScroll: true });
    getSelection().collapse(chip.nextSibling, 0);
    chip.scrollIntoView({ block: 'nearest' });
  }

  function editRole(row, source = word) {
    const input = $('roleName'), sex = $('roleGender');
    const available = slots(row ? scene.value : source.value);
    const start = source.selectionStart, end = source.selectionEnd;
    const selection = source.value.slice(start, end);
    $('roleTitle').textContent = row ? '本次创作身份' : '标记人物';
    const suggests = $('roleSuggestions');
    suggests.replaceChildren();
    let next = 1;
    while (available.some(slot => slot.number === next)) next++;
    const number = '人物 ' + next;
    const choices = new Map([['男生', '男生'], ['女生', '女生'], ...knownRoles(), ...available.map(slot => [slot.name, slot.sex])]);
    if (!row) choices.set(number, '');
    for (const [name, value] of choices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'role-chip';
      button.textContent = name;
      button.onclick = () => { input.value = name; sex.value = value; highlight(); };
      suggests.append(button);
    }
    const alias = readAliases()?.find(item => item.text === selection);
    const guess = alias?.name || infer(selection);
    const assigned = row && resolve().assigned;
    const matchedRole = row && available.find(slot => row.roles?.includes(slot.name) && assigned.get(slot.key) === row);
    const savedRole = matchedRole?.name || row?.roles?.[0] || '';
    input.value = row ? row.role || savedRole : guess || slots(selection)[0]?.name || number;
    sex.value = row ? row.sex || '' : alias?.sex || gender(input.value) || slots(selection)[0]?.sex || '';
    function highlight() {
      for (const button of suggests.children) button.setAttribute('aria-pressed', String(button.textContent === input.value.trim()));
    }
    highlight();
    input.oninput = () => {
      const name = input.value.trim();
      if (!row || choices.has(name)) sex.value = choices.get(name) || gender(name);
      highlight();
    };
    $('roleForm').onsubmit = event => {
      event.preventDefault();
      const name = input.value.trim();
      if ((!name && !row) || /[【】|]/.test(name)) return toast('请填写名称，避免使用【】和竖线');
      if (gender(name) && sex.value && gender(name) !== sex.value) return toast('名称和性别不一致');
      closeDialog('roleDialog');
      if (row) {
        row.role = !row.role && name === savedRole ? '' : name;
        row.sex = sex.value || gender(name);
        pins.clear();
        commit();
      } else if (source === scene) insertSceneRole(token(name, sex.value), start, end);
      else insert(token(name, sex.value), start, end);
    };
    showDialog('roleDialog');
  }

  const placeholder = /(?<!\[)\[\s*((?:男生|女生|男主|女主|男性|女性|男方|女方|男孩|女孩|男|女|人物|角色|人设)\s*(?:[A-Za-z]|\d+)?\s*(?:人设|人物提示词|提示词|外貌描述)?\s*(?:[A-Za-z]|\d+)?)\s*\](?!\])/g;
  function infer(value) {
    const match = [...value.matchAll(placeholder)][0];
    if (!match || match[0] !== value) return '';
    const key = match[1].replace(/\s/g, '');
    if (!/人设|提示词|外貌描述|^(?:人物|角色)[A-Z0-9]+$/i.test(key)) return '';
    const role = key.startsWith('男') ? '男生' : key.startsWith('女') ? '女生' : '人物';
    const index = key.match(/[A-Z]|\d+/i)?.[0];
    return role + (index ? ' ' + index.toUpperCase() : role === '人物' ? ' 1' : '');
  }
  const aliasKey = 'nai_studio_role_placeholders_v1';
  const aliasText = $('placeholderText'), target = $('placeholderTarget');
  const customRole = $('placeholderRole'), customGender = $('placeholderGender');
  let editingAlias = '';

  function normalizeAliases(items) {
    if (!Array.isArray(items) || items.some(item => typeof item?.text !== 'string' || !item.text.trim() ||
        typeof item.name !== 'string' || !item.name.trim() || /[【】|\r\n]/.test(item.name) ||
        !['', '男生', '女生'].includes(item.sex))) throw new Error('人物占位符规则格式错误');
    return items.map(({text,name,sex}) => ({text,name,sex}));
  }

  function readAliases() {
    try { return normalizeAliases(JSON.parse(localStorage.getItem(aliasKey) || '[]')); }
    catch { return null; } // Keep an unreadable preference intact.
  }

  function editAlias(item) {
    editingAlias = item?.text || '';
    aliasText.value = editingAlias;
    const custom = item && !['男生', '女生'].includes(item.name);
    target.value = custom ? 'custom' : item?.name || '男生';
    customRole.value = custom ? item.name : '';
    customGender.value = custom ? item.sex : '';
    target.onchange();
    $('cancelPlaceholder').hidden = !item;
    $('savePlaceholder').textContent = item ? '保存' : '添加';
    if (item) {
      $('placeholderDialog').scrollTop = 0;
      aliasText.focus();
    }
  }

  function saveAliases(items) {
    if (!StudioStorage.savePreference(aliasKey, JSON.stringify(items))) return;
    editAlias();
    renderAliases();
  }

  function renderAliases() {
    const list = $('placeholderList'), aliases = readAliases();
    list.replaceChildren();
    $('placeholderCount').textContent = aliases ? '自定义 ' + aliases.length : '读取失败';
    $('savePlaceholder').disabled = !aliases;
    if (!aliases) {
      list.textContent = '无法读取占位符设置，已保留原始数据。';
      return;
    }
    for (const item of aliases) {
      const row = document.createElement('div');
      const literal = document.createElement('span'), role = document.createElement('span');
      literal.textContent = item.text;
      role.textContent = item.name + (item.sex && item.sex !== item.name ? ' · ' + item.sex : '');
      const edit = quietTool('pencil', '修改 ' + item.text);
      const remove = quietTool('trash', '删除 ' + item.text);
      edit.onclick = () => editAlias(item);
      remove.onclick = () => {
        if (confirm('删除占位符“' + item.text + '”？已标记的画面词会保留。')) {
          const current = readAliases();
          if (current) saveAliases(current.filter(entry => entry.text !== item.text));
        }
      };
      row.append(literal);
      row.insertAdjacentHTML('beforeend', icon('arrow-right'));
      row.append(role, edit, remove);
      list.append(row);
    }
  }

  target.onchange = () => {
    $('placeholderCustom').hidden = target.value !== 'custom';
    customRole.required = target.value === 'custom';
  };
  $('openPlaceholders').onclick = () => {
    editAlias();
    renderAliases();
    $('builtinPlaceholders').open = !$('placeholderList').childElementCount;
    showDialog('placeholderDialog');
    $('placeholderDialog').scrollTop = 0;
  };
  $('cancelPlaceholder').onclick = () => editAlias();
  $('placeholderForm').onsubmit = event => {
    event.preventDefault();
    const aliases = readAliases();
    if (!aliases) return toast('占位符设置读取失败');
    const text = aliasText.value.trim();
    const name = target.value === 'custom' ? customRole.value.trim() : target.value;
    const sex = target.value === 'custom' ? customGender.value || gender(name) : target.value;
    if (!text || !name || /[【】|]/.test(name)) return toast('请填写占位符和有效的身份名称');
    if (gender(name) && sex && gender(name) !== sex) return toast('名称和性别不一致');
    if (slots(text).length || text.includes('【人物·')) return toast('请填写转换前的占位符原文');
    if (infer(text)) return toast('这个占位符已内置');
    if (text !== editingAlias && aliases.some(item => item.text === text)) return toast('这个占位符已添加');
    const index = aliases.findIndex(item => item.text === editingAlias);
    if (editingAlias && index < 0) return toast('该占位符已更改，请重新打开设置');
    const item = { text, name, sex };
    if (index < 0) aliases.push(item);
    else aliases[index] = item;
    saveAliases(aliases);
  };
  renderAliases();

  $('markRole').onclick = () => editRole(null);
  $('markSceneRole').onclick = () => editRole(null, scene);
  word.addEventListener('input', updateEditor);
  $('detectRoles').onclick = () => {
    let count = 0;
    // Match literal aliases once, longest first. Skip complete internal tokens,
    // including user-defined names that contain another alias.
    const aliases = new Map((readAliases() || []).map(item => [item.text, item]));
    const literals = [...aliases.keys()].sort((a, b) => b.length - a.length).map(key => {
      const escaped = key.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
      return /^\w+$/.test(key) ? '\\b' + escaped + '\\b' : escaped;
    });
    const matcher = new RegExp([marker.source, ...literals, placeholder.source].join('|'), 'g');
    const text = word.value.replace(matcher, (value, marked) => {
      if (marked) return value;
      const item = aliases.get(value);
      const name = item?.name || infer(value);
      if (!name) return value;
      count++;
      return token(name, item?.sex);
    });
    if (count) { word.value = text; updateEditor(); }
    toast(count ? '已标记 ' + count + ' 处人物位置' : '未找到明确的人设占位词');
  };

  $('previewScene').onclick = $('previewPrompt').onclick = () => {
    $('previewText').textContent = Workbench.fullPrompt();
    showDialog('promptPreview');
  };
  $('copyPreview').onclick = () => copyText($('previewText').textContent, $('copyPreview'));

  return Object.freeze({ render, resolve, expand, snapshot, restore, pick, forgetExcept, changeScene, updateEditor, knownRoles, identity, gender, refreshPerson,
    aliasKey, readAliases, normalizeAliases, renderAliases,
    hasMarker: text => Boolean(text && text.match(marker))
  });
})();
