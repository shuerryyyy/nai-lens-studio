'use strict';
document.documentElement.dataset.v2 = 'loaded';
clearTimeout(window.__naiBootTimer);
const bootNotice = document.getElementById('bootError');
if (bootNotice) bootNotice.hidden = true;

const $ = id => document.getElementById(id);
const icon = id => `<svg class="icon sm"><use href="#i-${id}"/></svg>`;
const SETTINGS_KEY = 'nai_studio_settings_v1';
const STEPS_28_MIGRATION_KEY = 'nai_studio_steps_28_v1';
const WORDS_KEY = 'nai_studio_words_v1';
const CHARACTERS_KEY = 'nai_studio_characters_v1';
const THEME_KEY = 'nai_studio_theme_v1';
const TOKEN_KEY = 'nai_studio_token_v1';
const API_PRESETS_KEY = 'nai_studio_api_presets_v1';
const DEVICE_ID_KEY = 'nai_studio_device_id_v1';
const MIGRATION_KEY = 'nai_studio_recipe_migration_v2';
const AUTO_SCENE_TAG_KEY = 'nai_studio_auto_scene_tag_v1';

const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
const WORD_KINDS = Object.freeze(['scene', 'clothing', 'artist', 'positive', 'negative', 'bundle']);

const toast = (() => {
  let timer;
  return function toast(message) {
    const element = $('toast');
    const host = document.activeElement?.closest('dialog[open]') || document.querySelector('dialog[open]') || document.body;
    if (element.parentNode !== host) host.append(element);
    element.textContent = message;
    element.classList.add('show');
    clearTimeout(timer);
    timer = setTimeout(() => element.classList.remove('show'), 2400);
  };
})();

function recordTimeText(record, label = '保存时间') {
  const timestamp = Number(record.createdAt);
  const date = new Date(timestamp);
  if (!Number.isFinite(timestamp) || timestamp <= 0 || Number.isNaN(date.getTime())) return `${label}：未记录`;
  const pad = value => String(value).padStart(2, '0');
  return `${label}：${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
function recordTimeButton(record) {
  return `<button type="button" class="flat-help flat-tool secondary" aria-label="查看说明" data-flat-tooltip="${escapeHTML(recordTimeText(record))}">${icon('info')}</button>`;
}

function splitTags(value) {
  return [...new Set(String(value || '').split(/[，,、]/).map(item => item.trim()).filter(Boolean))];
}

function setAutoSceneTag(name = '') {
  const previous = localStorage.getItem(AUTO_SCENE_TAG_KEY) || '';
  const tags = splitTags($('tags').value).filter(tag => tag !== previous);
  if (name && !tags.includes(name)) tags.push(name);
  $('tags').value = tags.join(', ');
  if (name) StudioStorage.savePreference(AUTO_SCENE_TAG_KEY, name);
  else localStorage.removeItem(AUTO_SCENE_TAG_KEY);
}

function debounce(callback, delay = 120) {
  let timer = 0;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => callback(...args), delay);
  };
}

function searchableText(...values) {
  return values.flat(Infinity).filter(Boolean).join(' ').toLowerCase();
}

function normalizeRecordText(value = '') {
  return String(value).normalize('NFKC').toLowerCase().replace(/[，、]/g, ',').replace(/\s*,\s*/g, ',').replace(/\s+/g, ' ').trim();
}

function recipeContentKey(item = {}) {
  const parts = ['artistPrompt', 'positivePrompt', 'negativePrompt'].map(key => normalizeRecordText(item[key]));
  return parts.some(Boolean) ? parts.join('\u241f') : '';
}

function wordContentKey(item = {}) {
  if (item.kind === 'bundle') {
    const bundle = Words.bundleData(item);
    return `bundle\u241f${recipeContentKey(bundle)}`;
  }
  const content = normalizeRecordText(item.content);
  return content ? `${item.kind || ''}\u241f${content}` : '';
}

function characterContentKey(item = {}) {
  const prompt = normalizeRecordText(Characters.characterPrompt(item));
  const name = normalizeRecordText(item.name);
  return prompt || name ? `${name}\u241f${prompt}` : '';
}

function escapeHTML(value = '') {
  return String(value).replace(/[&<>'"]/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
  }[character]));
}

function safeHttpUrl(value = '') {
  try {
    const url = new URL(String(value).trim());
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}

function makeId() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function samplerName(value = '') {
  return ({ k_euler_ancestral: 'Euler A', k_euler: 'Euler', k_dpmpp_2s_ancestral: 'DPM++ 2S A', k_dpmpp_2m_sde: 'DPM++ 2M SDE', k_dpmpp_2m: 'DPM++ 2M', k_dpmpp_sde: 'DPM++ SDE' })[value] || value;
}

function noiseScheduleName(value) {
  return Array.from($('noiseSchedule').options).find(option => option.value === value)?.text || value;
}

function shortModel(model = '') {
  return String(model).replace(/^nai-diffusion-4-5/, 'V4.5').replace(/^nai-diffusion-(\d+)/, 'V$1').replaceAll('-', ' ');
}

function showDialog(id) {
  const dialog = $(id);
  if (!dialog.open) {
    dialog.showModal();
    const editor = dialog.querySelector('.editor-scroll');
    if (editor) editor.scrollTop = 0;
  }
}

function closeDialog(id) {
  const dialog = $(id);
  if (dialog?.open) {
    if (id === 'pickerDialog') Picker.rememberPickerView();
    dialog.close();
  }
}

document.querySelectorAll('[data-close-dialog]').forEach(button => {
  button.addEventListener('click', () => closeDialog(button.dataset.closeDialog));
});

// Capture close before a dynamically created dialog removes itself and its toast.
document.addEventListener('close', event => {
  const dialog = event.target;
  if (!(dialog instanceof HTMLDialogElement) || dialog.open) return;
  if (dialog.contains($('toast'))) document.body.append($('toast'));
  if (dialog.id === 'recipeDialog' && ImageImport.active) ImageImport.resetImageImport();
}, true);
document.querySelectorAll('dialog').forEach(dialog => {
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom) {
      closeDialog(dialog.id);
    }
  });
});

const themeNames = { studio: '曝光台', berry: '月莓夜', ocean: '深海蓝', honey: '蜜糖棕' };

function applyTheme(theme, announce = false) {
  const safeTheme = themeNames[theme] ? theme : 'studio';
  document.documentElement.dataset.theme = safeTheme;
  StudioStorage.savePreference(THEME_KEY, safeTheme);
  document.querySelectorAll('[data-theme-choice]').forEach(button => {
    button.classList.toggle('active', button.dataset.themeChoice === safeTheme);
    button.setAttribute('aria-pressed', String(button.dataset.themeChoice === safeTheme));
  });
  if (announce) toast(`已切换为“${themeNames[safeTheme]}”`);
}

document.querySelectorAll('[data-theme-toggle]').forEach(button => button.onclick = () => {
  applyTheme(document.documentElement.dataset.theme || 'studio');
  showDialog('themeDialog');
});
document.querySelectorAll('[data-theme-choice]').forEach(button => button.onclick = () => {
  applyTheme(button.dataset.themeChoice, true);
  closeDialog('themeDialog');
});

async function copyText(text, button, message = '已复制') {
  if (!text) {
    toast('这里还没有内容');
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const fallback = document.createElement('textarea');
    fallback.value = text;
    fallback.style.position = 'fixed';
    fallback.style.opacity = '0';
    document.body.appendChild(fallback);
    fallback.select();
    document.execCommand('copy');
    fallback.remove();
  }
  if (button) {
    button.classList.add('copied');
    setTimeout(() => button.classList.remove('copied'), 1200);
  }
  toast(message);
}

document.querySelectorAll('.copy-btn[data-copy]').forEach(button => {
  button.addEventListener('click', () => copyText(button.dataset.copy === 'scenePrompt' ? SceneRoles.expand() : $(button.dataset.copy).value, button));
});

const switchView = (() => {
  const viewPositions = new Map();
  function switchView(name) {
    const previous = document.querySelector('.view.active')?.id.slice(5);
    if (name === previous && name !== 'create') return;
    const app = document.querySelector('.app');
    if (previous && previous !== 'create') viewPositions.set(previous, { page: window.scrollY, app: app.scrollTop });
    const position = viewPositions.get(name);
    if ($('imageDialog').hasAttribute('aria-busy')) closeDialog('imageDialog');
    document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.id === `view-${name}`));
    document.querySelectorAll('[data-view]').forEach(button => {
      const active = button.dataset.view === name;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    $('topViewName').textContent = { create: '创作台', gallery: '配方档案', library: '图库', words: '散词库' }[name];
    if (name === 'library' && !$('libraryImageGrid').childElementCount) Gallery.renderImageLibrary();
    app.scrollTo({ top: position?.app || 0, behavior: 'instant' });
    window.scrollTo({ top: position?.page || 0, behavior: 'instant' });
  }
  return switchView;
})();

document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => switchView(button.dataset.view)));

function openLibraryEditor(dialogId, fieldId) {
  const dialog = $(dialogId);
  const compact = matchMedia('(max-width:760px), (max-width:1100px) and (pointer:coarse)').matches;
  const focus = compact ? dialog.querySelector('button[type="button"]') : $(fieldId);
  focus.autofocus = true;
  showDialog(dialogId);
  focus.autofocus = false;
  focus.focus({ preventScroll: true });
  dialog.scrollTop = 0;
}

function manualLibraryRank(recipe) {
  return Number.isFinite(Number(recipe.manualOrder)) ? Number(recipe.manualOrder) : -Number(recipe.createdAt || 0);
}

function sortLibraryRecords(views, mode) {
  const virtual = views.filter(recipe => recipe.virtual);
  const recipes = views.filter(recipe => !recipe.virtual);
  recipes.sort((a, b) => {
    if (mode === 'recent') return (b.lastUsedAt || 0) - (a.lastUsedAt || 0) || (b.createdAt || 0) - (a.createdAt || 0);
    if (mode === 'oldest') return (a.createdAt || 0) - (b.createdAt || 0);
    if (mode === 'name') return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN', { numeric: true, sensitivity: 'base' });
    if (mode === 'manual') return manualLibraryRank(a) - manualLibraryRank(b);
    return (b.createdAt || b.updatedAt || 0) - (a.createdAt || a.updatedAt || 0);
  });
  return [...virtual, ...recipes];
}

function extraCardTags(record) {
  const tags = (record.tags || []).slice(1);
  return tags.length ? `<div class="chips">${tags.map(tag => `<span class="chip">${escapeHTML(tag)}</span>`).join('')}</div>` : '';
}

function cardCaption(record, count) {
  const tag = record.tags?.[0];
  return `<div class="recipe-card-body"><div class="recipe-card-title" title="${escapeHTML(record.name)}">${record.favorite ? icon('star') : ''}${escapeHTML(record.name)}${tag ? ` <span class="chip">${escapeHTML(tag)}</span>` : ''}</div><div class="recipe-card-meta"><span>${count} 张<span class="count-detail">立图</span></span></div></div>`;
}

function quickUseButton(record, type) {
  if (record.virtual || SelectionTools.selecting(type)) return '';
  const label = `将“${escapeHTML(record.name)}”放入创作台`;
  return `<button class="card-use icon-btn" type="button" data-quick-use="${escapeHTML(record.id)}" aria-label="${label}">${icon('arrow-right')}</button>`;
}

function updateSortIcon(sort) {
  sort.parentElement.dataset.flatTooltip = '排序 · ' + sort.selectedOptions[0]?.textContent;
  sort.parentElement.querySelector('use').setAttribute('href', sort.value === 'oldest' ? '#i-sort-up' : '#i-sort-down');
}

function quietTool(name, label) {
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'icon-btn flat-tool';
  button.setAttribute('aria-label', label); button.dataset.flatTooltip = label;
  button.innerHTML = icon(name);
  return button;
}
