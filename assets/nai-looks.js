'use strict';

// Import choices belong to this browser, never to a saved prompt or a restored picture.
const Looks = (() => {
  const parts = ['发型','瞳色','肤色','其他'];
  const labels = { forms:'形态', lookStyles:'局部造型', outfits:'服装', lookCombinations:'常用搭配' };
  const formOf = (person, id) => person.forms?.find(item => item.id === id);
  const base = (person, id) => formOf(person, id)?.text || Characters.characterPrompt(person);
  const fits = (option, id) => option.baseOnly ? !id : !option.formId || option.formId === id;
  const negative = (person, id) => formOf(person,id)?.negativePrompt ?? person.negativePrompt ?? '';
  const selectedForm = person => {
    if (!person.forms?.length) return '';
    const id = read([person.id,'form']);
    return formOf(person,id)?.id || '';
  };
  const fallback = new Map();
  function read(key) {
    const name = 'nai_look_' + JSON.stringify(key);
    if (fallback.has(name)) return fallback.get(name);
    try { return JSON.parse(localStorage.getItem(name)); } catch { return null; }
  }
  function write(key, value) {
    const name = 'nai_look_' + JSON.stringify(key);
    if (StudioStorage.savePreference(name, JSON.stringify(value))) fallback.delete(name);
    else fallback.set(name,value);
  }
  function remember(person, row) {
    write([person.id,'options',row.formId], { styleIds: row.styleIds, outfitId: row.outfitId });
  }
  function formOptions(person,includeAll) {
    const options = [{id:'', name:'原设'}, ...(person.forms || [])];
    if (includeAll) options.unshift({id:null, name:'全部'});
    return options;
  }
  function buttons(person, onChange, current = selectedForm(person), includeAll = false, local = false) {
    const group = document.createElement('div');
    group.className = 'look-buttons';
    group.setAttribute('role','group');
    group.setAttribute('aria-label', local ? '形态' : person.name + (includeAll ? '的作品筛选' : '的导入形态'));
    for (const {id,name} of formOptions(person,includeAll)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'role-chip';
      button.textContent = name;
      button.value = id ?? '';
      button.setAttribute('aria-pressed', String(id === current));
      button.onclick = () => {
        if (local) return id !== current && onChange(id);
        if (!includeAll) write([person.id,'form'],id);
        for (const child of group.children) child.setAttribute('aria-pressed', String(child === button));
        onChange(id);
      };
      group.append(button);
    }
    return group;
  }

  // Keep the common two or three choices directly tappable. Long lists use
  // the system picker so the active name stays visible on narrow screens.
  function formControl(person,onChange,{row,filter}) {
    const includeAll = filter !== undefined;
    const current = includeAll ? filter : row ? row.formId || '' : selectedForm(person);
    const missing = current && !formOf(person,current);
    const choices = formOptions(person,includeAll);
    if (!missing && choices.length <= 3 && choices.reduce((size,f)=>size+f.name.length,0) <= 8)
      return buttons(person,onChange,current,includeAll,!!row);
    const field = document.createElement('select');
    field.setAttribute('aria-label',row ? '形态' : person.name + (includeAll ? '的作品筛选' : '的导入形态'));
    if (missing) choices.push({name:'原形态已失效',id:current});
    for (const {id,name} of choices) field.add(new Option(name,id ?? '',false,id === current));
    field.onchange = () => {
      if (includeAll) return onChange(choices[field.selectedIndex].id);
      const id = field.value;
      if (row) field.value = current;
      else write([person.id,'form'],id);
      onChange(id);
    };
    return field;
  }
  const importControl = (person,onChange,row) => formControl(person,onChange,{row});
  const filterControl = (person,onChange,filter) => formControl(person,onChange,{filter});

  // A replacement must refer to an unambiguous, exact range of the original
  // text. Never split weighted expressions or rewrite unrelated punctuation.
  function range(text, style) {
    const token = style.replace?.trim();
    const at = token ? text.indexOf(token) : -1;
    return at < 0 || at !== text.lastIndexOf(token) ? null : {at,end:at+token.length,text:style.text};
  }
  function assemble(person, choice) {
    const formId = choice.formId || '';
    const original = base(person,formId);
    const ranges = [], styleIds = [];
    const options = person.lookStyles || [];
    for (const part of parts) {
      const style = options.find(s => s.part === part && choice.styleIds?.includes(s.id) && fits(s,formId));
      const edit = style && range(original, style);
      if (!edit || ranges.some(r => edit.at < r.end && r.at < edit.end)) continue;
      ranges.push(edit);
      styleIds.push(style.id);
    }
    let text = original;
    for (const r of ranges.sort((a,b) => b.at - a.at)) text = text.slice(0,r.at) + r.text + text.slice(r.end);
    const outfit = person.outfits?.find(item => item.id === choice.outfitId && fits(item,formId));
    if (outfit?.text) text = [text,outfit.text].filter(Boolean).join(', ');
    return {formId,styleIds,outfitId:outfit?.id || '',text};
  }
  function preferred(person, formId = selectedForm(person)) {
    const choice = read([person.id,'options',formId]) || {};
    return assemble(person,{formId,styleIds:Array.isArray(choice.styleIds) ? choice.styleIds : [],outfitId:choice.outfitId});
  }
  function same(a,b) {
    return (a.formId || '') === (b.formId || '') && (a.outfitId || '') === (b.outfitId || '') &&
      (a.styleIds?.length || 0) === (b.styleIds?.length || 0) && (a.styleIds || []).every(id=>b.styleIds.includes(id));
  }

  let draft, original, active;
  const sources = new WeakMap();
  function edit(person = {}) {
    original = person;
    draft = Object.fromEntries(Object.keys(labels).map(key => [key,structuredClone(person[key] || [])]));
    active = null;
    renderEditor();
  }
  function baseDraft() {
    return {...Characters.readFields(), roles:Characters.baseRoles.values, forms:draft.forms};
  }
  function action(title, run, css = 'secondary') {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = title;
    button.className = css;
    button.onclick = run;
    return button;
  }
  // A shape edits its own copy. Never submit the underlying character form.
  const dialog = $('shapeDialog');
  let editing, beforeEdit, openingText;
  const appearanceInputs = new Map();
  function renderTabs(host, current) {
    host.replaceChildren();
    for (const item of draft.forms) {
      const button = action(item.name, () => {
        if (dialog.open && !canLeave()) return;
        if (item.id === editing?.id && dialog.open) return dialog.close();
        openShape(item);
      }, 'role-chip');
      button.setAttribute('aria-pressed',String(item.id === current));
      button.setAttribute('aria-controls','shapeDialog');
      button.title = item.name;
      host.append(button);
    }
    const selected = host.querySelector('[aria-pressed=true]');
    host.scrollLeft = selected ? selected.offsetLeft - (host.clientWidth-selected.offsetWidth)/2 : host.scrollWidth;
  }
  function shapeValues() {
    return JSON.stringify([$('shapeName').value,Characters.shapeRoles.values,$('shapeRole').value,$('shapePrompt').value,$('shapeNegative').value,
      $('shapeInheritNegative').checked,...Array.from(appearanceInputs.values(),field=>field.value),
      ...Array.from($('shapeLinks').querySelectorAll('input:checked'),field=>field.value)]);
  }
  function canLeave() {
    return beforeEdit === shapeValues() || confirm('放弃这次未保存的形态修改？');
  }
  function leave() {
    if (canLeave()) dialog.close();
  }
  $('cancelShape').onclick = $('closeShape').onclick = $('backToBase').onclick = leave;
  dialog.oncancel = event => { if (!canLeave()) event.preventDefault(); };
  dialog.addEventListener('click',event=>{
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom) {
      event.stopImmediatePropagation();
      leave();
    }
  },true);

  function syncAppearance(field) {
    const old = field.dataset.previous, value = field.value.trim();
    if (old === value) return;
    const prompt = $('shapePrompt'), text = prompt.value;
    const match = range(text,{replace:old});
    if (match) {
      let {at,end} = match;
      if (!value) {
        const following = text.slice(end).match(/^\s*[,，]\s*/);
        if (following) end += following[0].length;
        else at -= text.slice(0,at).match(/\s*[,，]\s*$/)?.[0].length || 0;
      }
      prompt.value = text.slice(0,at)+value+text.slice(end);
    } else if (value && (!old || !text.includes(old)) && !text.includes(value)) {
      prompt.value = [text,value].filter(Boolean).join(', ');
    } else if (old && text.includes(old) && (!value || !text.includes(value))) {
      $('shapeNote').hidden = false;
    }
    field.dataset.previous = value;
    Characters.shapeRoles.sync(prompt.value);
  }

  function buildAppearance(person, isNew) {
    const host = $('shapeFields'), links = $('shapeLinks');
    host.replaceChildren();
    links.replaceChildren();
    appearanceInputs.clear();
    const details = document.createElement('details');
    details.innerHTML = '<summary>跟随原设更新 <small></small></summary>' +
      '<p>改动并保存原设后，勾选的部分会一起更新。未勾选的部分保持独立。</p>';
    const options = document.createElement('div');
    options.className = 'shape-link-options';
    const status = details.querySelector('small');
    function updateStatus() {
      const count = options.querySelectorAll('input:checked').length;
      status.textContent = count ? '已选 ' + count + ' 项' : '未开启';
    }
    options.onchange = updateStatus;
    const source = original.id ? original : person;
    for (const [key,label] of Object.entries(Characters.characterFieldLabels)) {
      const group = document.createElement('div');
      group.className = 'field';
      const wide = ['features','outfit','naturalAppearance'].includes(key);
      if (wide) group.classList.add('shape-wide');
      const field = document.createElement(wide ? 'textarea' : 'input');
      field.id = 'shape-' + key;
      const caption = document.createElement('label');
      caption.htmlFor = field.id;
      caption.textContent = label;
      const value = person[key]?.trim() || '';
      const stored = editing.appearance?.[key];
      field.value = typeof stored === 'string' ? stored : isNew || openingText.includes(value) ? value : '';
      field.dataset.previous = field.value.trim();
      field.onchange = () => syncAppearance(field);
      appearanceInputs.set(key,field);
      group.append(caption,field);
      host.append(group);
      if (!source[key]?.trim() || !range(openingText,{replace:source[key]})) continue;
      const check = document.createElement('input'), row = document.createElement('label');
      row.className = 'check';
      check.type = 'checkbox';
      check.value = key;
      check.checked = !!editing.inherit?.includes(key);
      field.addEventListener('input',()=> {
        check.checked = false;
        updateStatus();
      });
      row.append(check,label);
      options.append(row);
    }
    if (options.childElementCount) {
      updateStatus();
      details.append(options);
      links.append(details);
    }
  }

  function openShape(item, copy = false, initial = {}) {
    const person = baseDraft();
    const adding = !item || copy;
    editing = item ? structuredClone(item) : {text:base(person,''),...initial};
    if (adding) {
      editing.id = makeId();
      editing.name = copy ? item.name+' 副本' : '';
      delete editing.coverRef;
    }
    $('shapeTitle').textContent = adding ? '新增形态' : '修改形态';
    $('shapeActions').hidden = adding;
    $('shapeName').value = editing.name;
    $('shapePrompt').value = editing.text;
    openingText = $('shapePrompt').value;
    $('shapeNote').hidden = true;
    $('shapeInheritNegative').checked = editing.negativePrompt == null;
    $('shapeNegative').value = editing.negativePrompt ?? person.negativePrompt;
    $('shapeInheritNegative').onchange = () => {
      if ($('shapeInheritNegative').checked) $('shapeNegative').value = person.negativePrompt;
    };
    $('shapeNegative').oninput = () => { $('shapeInheritNegative').checked = false; };
    Characters.shapeRoles.reset(SceneRoles.identity(person,editing).roles);
    $('shapePrompt').oninput = () => {
      $('shapeNote').hidden = true;
      Characters.shapeRoles.sync($('shapePrompt').value);
    };
    buildAppearance(person,!item && !initial.text);
    beforeEdit = shapeValues();
    openLibraryEditor('shapeDialog','shapeName');
    dialog.querySelector('.editor-scroll').scrollTop = 0;
    renderTabs($('shapeTabs'),editing.id);
  }

  function commitShapes(forms) {
    if (original.id) {
      const list = Characters.characters();
      const current = list.find(person=>person.id === original.id);
      if (!current || current.updatedAt !== original.updatedAt) throw Error('人物已在其他窗口更新，请重新打开后再编辑');
      current.forms = structuredClone(forms);
      current.updatedAt = Date.now();
      Characters.saveCharacters(list);
      SceneRoles.refreshPerson(current,original);
      original = current;
    }
    draft.forms = forms;
    dialog.close();
    renderEditor();
    if (!original.id) toast('已加入当前草稿，保存人物后生效');
  }

  $('shapeForm').onsubmit = event => {
    event.preventDefault();
    try {
      for (const field of appearanceInputs.values()) syncAppearance(field);
      const name = $('shapeName').value.trim(), text = $('shapePrompt').value;
      if (!name || !text.trim()) return toast('请填写形态名称和完整人物提示词');
      if (!Characters.shapeRoles.add()) return;
      const item = {...editing,name,roles:Characters.shapeRoles.values,text:text === openingText ? editing.text : text};
      if ($('shapeInheritNegative').checked) delete item.negativePrompt;
      else item.negativePrompt = $('shapeNegative').value;
      item.appearance = {...editing.appearance};
      for (const [key,field] of appearanceInputs) {
        // Direct edits to the full prompt take priority over stale copied fields.
        const stale = openingText.includes(field.value) && !text.includes(field.value);
        item.appearance[key] = stale ? '' : field.value;
      }
      item.inherit = Array.from($('shapeLinks').querySelectorAll('input:checked'),field=>field.value);
      const forms = [...draft.forms], index = forms.findIndex(f=>f.id === item.id);
      if (index < 0) forms.push(item);
      else forms[index] = item;
      commitShapes(forms);
    } catch (error) { toast('保存失败：'+error.message); }
  };
  $('copyShape').onclick = () => { if (canLeave()) openShape(editing,true); };
  $('deleteShape').onclick = () => {
    const linked = [draft,original].flatMap(p=>[...(p.lookStyles || []),...(p.outfits || []),...(p.lookCombinations || [])]);
    if (linked.some(s=>s.formId===editing.id))
      return toast('请先调整关联的造型、服装或搭配并保存人物');
    if (!confirm('删除形态“'+editing.name+'”？保留原设和旧图片提示词。')) return;
    try { commitShapes(draft.forms.filter(f=>f.id!==editing.id)); }
    catch (error) { toast('删除失败：'+error.message); }
  };

  function add(key, source, initial = {}, sourceText = '') {
    if (key === 'forms') return openShape(null,false,initial);
    const item = {text:'', ...structuredClone(source), id:makeId(),
      name:source ? source.name + ' 副本' : labels[key] + (draft[key].length + 1), ...initial};
    if (source) delete item.coverRef;
    if (sourceText) sources.set(item,sourceText);
    draft[key].push(item);
    active = item;
    renderEditor();
    const field = $('lookOptions').querySelector('input');
    field.focus({preventScroll:true});
    field.select();
    field.parentElement.scrollIntoView({block:'start'});
  }
  function remove(key,item) {
    if (draft.lookCombinations.some(s => s.formId === item.id || s.outfitId === item.id || s.styleIds?.includes(item.id)))
      return toast('请先移除关联的常用搭配');
    if (!confirm('删除“' + item.name + '”？保存人物后生效，保留旧图片的提示词。')) return;
    draft[key] = draft[key].filter(s => s !== item);
    active = null;
    renderEditor();
  }
  function renderEditor() {
    renderTabs($('formTabs'));
    const host = $('lookOptions');
    host.replaceChildren();
    const tabs = document.createElement('div');
    tabs.className = 'look-buttons';
    host.append(tabs);
    let type, tab;
    for (const key of ['lookStyles','outfits','lookCombinations']) for (const item of draft[key]) {
      const button = action(item.name, () => { active = item; renderEditor(); }, 'role-chip');
      button.setAttribute('aria-pressed',String(active === item));
      if (active === item) { type = key; tab = button; }
      tabs.append(button);
    }
    tabs.hidden = !tabs.childElementCount;
    if (!active) return;
    const item = active, label = labels[type];
    const group = document.createElement('div');
    group.className = 'look-fields';
    host.append(group);
    function field(name, key, tag = 'input', options) {
      const wrap = document.createElement('label');
      wrap.textContent = name;
      const input = document.createElement(tag);
      if (options) for (const [value,title] of options) input.add(new Option(title,value));
      input.setAttribute('aria-label',name);
      input.value = item[key] ?? '';
      input.oninput = () => {
        item[key] = input.value;
        if (key === 'name') tab.textContent = input.value || label;
      };
      wrap.append(input);
      group.append(wrap);
      return input;
    }
    field(label+'名称','name');
    if (type === 'outfits' || type === 'lookStyles') {
      if (type === 'lookStyles') field('替换部位','part','select',parts.map(p=>[p,p]));
      const scope = field('适用形态','formId','select',[['','全部形态'],['@base','仅原设'],...draft.forms.map(f=>[f.id,f.name])]);
      if (item.baseOnly) scope.value = '@base';
      scope.oninput = null;
      scope.onchange = () => {
        item.baseOnly = scope.value === '@base';
        item.formId = item.baseOnly ? '' : scope.value;
        renderEditor();
      };
      if (type === 'lookStyles') {
        const from = field('要替换的原词（精确匹配）','replace','textarea');
        const text = base(baseDraft(),item.formId);
        const choose = action('从原文选取', () => {
          const pos = sample.selectionStart, end = sample.selectionEnd;
          if (pos === end) return toast('请先在原文中选中要替换的部分');
          from.value = item.replace = sample.value.slice(pos,end).trim();
        });
        const sample = document.createElement('textarea');
        sample.value = text;
        sample.readOnly = true;
        sample.setAttribute('aria-label','选取替换范围');
        group.append(sample,choose);
      }
    }
    if (type !== 'lookCombinations') {
      const text = field(label+'提示词','text','textarea');
      if (sources.has(item)) {
        const list = document.createElement('details');
        list.innerHTML = '<summary>从本次人物词勾选</summary>';
        // Preserve weight groups that include commas as one option.
        const chunks = splitPrompt(sources.get(item).replace(/[-+]?\d+(?:\.\d+)?::[\s\S]*?::/g,
          group => group.replaceAll(',', '\u0000')));
        const values = chunks.map(chunk=>chunk.replaceAll('\u0000',','));
        const selected = new Set();
        const options = document.createElement('div');
        options.className = 'look-buttons';
        for (const [i,value] of values.entries()) {
          const b = action(value,()=>{
            if (!selected.delete(i)) selected.add(i);
            b.setAttribute('aria-pressed',String(selected.has(i)));
          },'role-chip');
          b.setAttribute('aria-pressed','false');
          options.append(b);
        }
        list.append(options,action('填入选中词',()=>{
          if (!selected.size) return toast('请先选择提示词');
          item.text = text.value = values.filter((_,i)=>selected.has(i)).join(', ');
          list.open = false;
        }));
        group.append(list);
      }
    }
    const actions = document.createElement('div');
    actions.className = 'archive-actions';
    if (type !== 'lookCombinations') actions.append(action('复制方案',()=>add(type,item)));
    actions.append(action('删除方案',()=>remove(type,item),'danger-btn'));
    group.append(actions);
  }

  function collect(person) {
    if (original.id && original.updatedAt !== person.updatedAt) throw Error('人物已在其他窗口更新，请重新打开后再编辑');
    const data = structuredClone(draft);
    for (const key of Object.keys(labels)) for (const [index,item] of data[key].entries()) {
      let error = !item.name.trim() || (key === 'forms' || key === 'lookStyles') && !item.text.trim() ? '请填写'+labels[key]+'名称和提示词' : '';
      const previous = key === 'lookStyles' && original.lookStyles?.find(s=>s.id===item.id);
      if (key === 'lookStyles' && (!item.replace?.trim() || JSON.stringify(previous) !== JSON.stringify(item) &&
          !['',...data.forms.map(f=>f.id)].some(id=>fits(item,id) && range(base({...person,forms:data.forms},id),item))))
        error = '请确认要替换的原词在对应形态中只出现一次';
      if (error) {
        if (key === 'forms') { openShape(item); throw Error(error); }
        active = draft[key][index];
        renderEditor();
        $('lookOptions').querySelector('input').focus();
        throw Error(error);
      }
      if (key === 'forms' && original.id && item.inherit?.length) {
        const edits = [];
        item.inherit = item.inherit.filter(k => {
          if (!Object.hasOwn(Characters.characterFieldLabels,k) || !original[k]?.trim() || !person[k]?.trim()) return false;
          const edit = range(item.text,{replace:original[k],text:person[k].trim()});
          if (!edit || edits.some(r=>edit.at<r.end && r.at<edit.end)) return false;
          if (item.appearance && typeof item.appearance === 'object') item.appearance[k] = person[k];
          edits.push(edit);
          return true;
        });
        for (const r of edits.sort((a,b)=>b.at-a.at)) item.text = item.text.slice(0,r.at)+r.text+item.text.slice(r.end);
      }
    }
    for (const key of Object.keys(labels)) if (!original[key] && !data[key].length) delete data[key];
    return data;
  }
  edit();
  $('addForm').onclick = () => openShape();
  $('addStyle').onclick = () => add('lookStyles',null,{part:'发型',baseOnly:true});
  $('addOutfit').onclick = () => add('outfits');
  return Object.freeze({ edit, add, collect, parts, buttons, importControl, filterControl, formOf, base, negative, fits, range, preferred, assemble, same, remember, selectedForm });
})();
