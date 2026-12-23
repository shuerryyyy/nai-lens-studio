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
let recipesCache = [];
let artworksCache = [];
let currentRecipe = null;
let restoredRecipeId = null;
let currentGalleryRecipeId = '';
let currentImage = null;
let pendingImport = null;
let latestUrl = '';
let latestArtwork = null;

let pickerKind = '';
const pickerViewStates = {};
let originalSeed = '';
let pickerTargetId = '';
let pickerItems = [];
let expandedWordId = '';
let pendingBackupImport = null;
let artworkSelectionMode = false;
let selectedArtworkIds = new Set();
let batchShareDownloading = false;
let batchMoveActive = false;
let imagePreviewUrl = '';
let importPreviewUrl = '';
let generationController = null;
let restoreInProgress = false;
const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
const WORD_KINDS = ['scene', 'clothing', 'artist', 'positive', 'negative', 'bundle'];

const fields = [
  'scenePrompt', 'clothingPrompt', 'characterPrompt', 'characterSelectIds', 'artistPrompt', 'positivePrompt', 'negativePrompt', 'model',
  'size', 'recipeSelect', 'tags', 'steps', 'scale', 'seed', 'sampler',
  'noiseSchedule', 'varietyPlus', 'transparentBg', 'apiMode', 'endpoint', 'rememberToken', 'gallerySort', 'wordSort', 'characterSort', 'librarySort', 'enableVibe'
];

function toast(message) {
  const element = $('toast');
  const host = document.querySelector('dialog[open] .editor-scroll')?.closest('dialog') || document.body;
  if (element.parentNode !== host) host.append(element);
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.remove('show'), 2400);
}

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
  if (name) localStorage.setItem(AUTO_SCENE_TAG_KEY, name);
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
    const bundle = bundleData(item);
    return `bundle\u241f${recipeContentKey(bundle)}`;
  }
  const content = normalizeRecordText(item.content);
  return content ? `${item.kind || ''}\u241f${content}` : '';
}

function characterContentKey(item = {}) {
  const prompt = normalizeRecordText(characterPrompt(item));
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
    if (id === 'pickerDialog') rememberPickerView();
    dialog.close();
  }
}

document.querySelectorAll('[data-close-dialog]').forEach(button => {
  button.addEventListener('click', () => closeDialog(button.dataset.closeDialog));
});

document.querySelectorAll('dialog').forEach(dialog => {
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    if (dialog.contains($('toast'))) document.body.append($('toast'));
    if (dialog.id === 'imageDialog') {
      imageOpenRequest++;
      dialog.removeAttribute('aria-busy');
      if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
      imagePreviewUrl = '';
      $('imageDialogPreview').removeAttribute('src');
    }
    if (dialog.id === 'recipeDialog' && pendingImport) resetImageImport();
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
});

const themeNames = { studio: '曝光台', berry: '月莓夜', ocean: '深海蓝', honey: '蜜糖棕' };

function applyTheme(theme, announce = false) {
  const safeTheme = themeNames[theme] ? theme : 'studio';
  document.documentElement.dataset.theme = safeTheme;
  localStorage.setItem(THEME_KEY, safeTheme);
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
  button.addEventListener('click', () => copyText($(button.dataset.copy).value, button));
});

let reusedImagePrompt = null;

function orderedPromptParts(separateCharacters = false) {
  return promptOrder.current().filter(id => !separateCharacters || id !== 'characterPrompt')
    .map(id => $(id).value.trim()).filter(Boolean);
}

function fullPrompt(separateCharacters = false) {
  const parts = orderedPromptParts(separateCharacters);
  if (reusedImagePrompt?.raw && JSON.stringify(parts) === reusedImagePrompt.parts) return reusedImagePrompt.raw;
  return parts.join(', ');
}

function seedReference(value) {
  if (value === null || value === undefined) return '';
  const text = String(value).trim();
  return /^\d+$/.test(text) && Number(text) <= 4294967295 ? String(Number(text)) : '';
}
function renderOriginalSeed() {
  $('originalSeedHint').textContent = `原始种子：${originalSeed || '未记录'}`;
}
function resetSeedForSource(source = {}, keepPrevious = true) {
  const reference = seedReference(source.seed) || seedReference(source.defaultParams?.seed) || seedReference(source.requestedSeed);
  originalSeed = reference || (keepPrevious ? seedReference($('seed').value) || originalSeed : '');
  $('seed').value = '';
  renderOriginalSeed();
}

// Preserve explicit step edits when a recipe supplies its defaults.
let manualSteps = null;
function rememberManualSteps() {
  const field = $('steps');
  manualSteps = field.value && field.checkValidity() ? field.valueAsNumber : null;
}
$('steps').addEventListener('input', rememberManualSteps);
$('steps').addEventListener('change', rememberManualSteps);
$('followRecipeSteps').onclick = () => {
  manualSteps = null;
  const recipe = recipesCache.find(item => item.id === $('recipeSelect').value);
  $('steps').value = recipe?.defaultParams?.steps || 28;
  saveSettings();
};

function updateAdvancedSummary() {
  $('followRecipeSteps').hidden = !manualSteps || $('steps').disabled;
  const variety = varietySupported($('model').value) && $('varietyPlus').checked;
  $('varietyState').textContent = $('varietyPlus').disabled ? '当前模型不支持' : variety ? '已开启' : '已关闭';
  $('advancedSummary').textContent = `${$('steps').value || 28} Steps · Guidance ${$('scale').value || 7} · ${samplerName($('sampler').value)} · ${$('noiseSchedule').value || 'karras'}${variety ? ' · Variety+' : ''}`;
}

let characterNegativeSuffix = '';

function baseNegativePrompt() {
  const value = $('negativePrompt').value;
  if (!characterNegativeSuffix) return value;
  if (value === characterNegativeSuffix || characterNegativeSuffix.startsWith(', ') && value.endsWith(characterNegativeSuffix)) {
    return value.slice(0, -characterNegativeSuffix.length);
  }
  const entries = splitPrompt(value), automatic = splitPrompt(characterNegativeSuffix);
  for (let index = entries.length - automatic.length; index >= 0; index--) {
    if (!automatic.every((tag, offset) => entries[index + offset] === tag)) continue;
    entries.splice(index, automatic.length);
    return entries.join(', ');
  }
  return value;
}

function selectedPromptCharacters() {
  const prompt = $('characterPrompt').value.trim();
  return selectedCharacterIds().map(id => characters().find(character => character.id === id)).filter(character => {
    const value = characterPrompt(character);
    return value && prompt.includes(value);
  });
}

function syncCharacterNegativePrompt(base = baseNegativePrompt()) {
  const manual = new Set(splitPrompt(base));
  const additions = [...new Set(selectedPromptCharacters().flatMap(character => splitPrompt(character.negativePrompt)))]
    .filter(tag => !manual.has(tag)).join(', ');
  characterNegativeSuffix = additions ? `${base ? ', ' : ''}${additions}` : '';
  const element = $('negativePrompt'), value = base + characterNegativeSuffix;
  if (element.value !== value) {
    const start = element.selectionStart, end = element.selectionEnd;
    element.value = value;
    if (document.activeElement === element) element.setSelectionRange(start, end);
  }
  return base;
}

function saveSettings() {
  const negative = syncCharacterNegativePrompt();
  const data = {};
  fields.forEach(id => {
    const element = $(id);
    if (!element) return;
    data[id] = element.type === 'checkbox' ? element.checked : element.value;
  });
  data.negativePrompt = negative;
  data.originalSeed = originalSeed;
  data.manualSteps = manualSteps;
  data.reusedImagePrompt = reusedImagePrompt;
  data.adapterId = NaiAdapters.selectedId();
  data.wordSources = collectedWordSources(data);
  trackedWordSources = data.wordSources;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(data));
  if ($('rememberToken').checked) localStorage.setItem(TOKEN_KEY, $('token').value);
  else localStorage.removeItem(TOKEN_KEY);
  updateApiStatus();
  updateAdvancedSummary();
}

function loadSettings() {
  characterNegativeSuffix = '';
  let data = {};
  try { data = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch {}
  if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
  restoredRecipeId = String(data.recipeSelect || '');
  if (!localStorage.getItem(STEPS_28_MIGRATION_KEY)) {
    if (data.steps === undefined || Number(data.steps) === 23) data.steps = '28';
    localStorage.setItem(STEPS_28_MIGRATION_KEY, new Date().toISOString());
  }
  fields.forEach(id => {
    const element = $(id);
    if (!element || data[id] === undefined) return;
    if (element.type === 'checkbox') element.checked = Boolean(data[id]);
    else element.value = data[id];
  });
  manualSteps = Number.isInteger(data.manualSteps) && data.manualSteps >= 1 && data.manualSteps <= 50 ? data.manualSteps : null;
  originalSeed = seedReference(data.originalSeed);
  reusedImagePrompt = data.reusedImagePrompt && typeof data.reusedImagePrompt.parts === 'string' ? data.reusedImagePrompt : null;
  // Retire seeds remembered by older builds; only later manual input stays fixed.
  if (!Object.prototype.hasOwnProperty.call(data, 'originalSeed')) {
    originalSeed = seedReference(data.seed);
    $('seed').value = '';
    data.seed = '';
    data.originalSeed = originalSeed;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(data));
  }
  renderOriginalSeed();
  NaiAdapters.setSelected(data.adapterId || '');
  trackedWordSources = Array.isArray(data.wordSources) ? data.wordSources.filter(source => source && WORD_PROMPT_FIELDS.includes(source.field) && typeof source.content === 'string') : [];
  if (data.rememberToken) $('token').value = localStorage.getItem(TOKEN_KEY) || '';
  updateActiveCharacterLabel();
  updateApiStatus();
  updateModelUI();
  updateAdvancedSummary();
}

function updateApiStatus() {
  const preset = apiPresets().find(item => item.id === $('apiPresetSelect')?.value);
  $('apiStatus').textContent = $('token').value
    ? (preset ? `${preset.name} · 已就绪` : 'Token 已填写')
    : (preset ? `${preset.name} · 缺少 Token` : '尚未配置 Token');
}

function apiPresets() {
  try {
    const list = JSON.parse(localStorage.getItem(API_PRESETS_KEY) || '[]');
    return Array.isArray(list) ? list.filter(item => item && typeof item === 'object' && typeof item.id === 'string' && typeof item.name === 'string') : [];
  } catch { return []; }
}

function saveApiPresets(list) {
  localStorage.setItem(API_PRESETS_KEY, JSON.stringify(list));
  renderApiPresets();
}

function renderApiPresets(selectedId = $('apiPresetSelect')?.value || '') {
  const select = $('apiPresetSelect');
  if (!select) return;
  const list = apiPresets();
  select.innerHTML = '<option value="">选择 API 预设</option>' + list.map(item => `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`).join('');
  if (list.some(item => item.id === selectedId)) select.value = selectedId;
  $('deleteApiPresetBtn').disabled = !select.value;
  updateApiStatus();
}

function applyApiPreset(preset) {
  if (!preset) return;
  $('apiPresetName').value = preset.name || '';
  $('apiMode').value = preset.mode || 'proxy';
  $('endpoint').value = preset.endpoint || '';
  $('token').value = preset.token || '';
  $('presetSaveToken').checked = Boolean(preset.token);
  NaiAdapters.setSelected(preset.adapterId || '');
  $('deleteApiPresetBtn').disabled = false;
  updateApiStatus();
  saveSettings();
  toast(`已切换到：${preset.name}`);
}

$('apiPresetSelect').addEventListener('change', () => {
  const preset = apiPresets().find(item => item.id === $('apiPresetSelect').value);
  if (preset) applyApiPreset(preset);
  else {
    $('apiPresetName').value = '';
    $('deleteApiPresetBtn').disabled = true;
    updateApiStatus();
  }
});

$('saveApiPresetBtn').onclick = () => {
  const name = $('apiPresetName').value.trim();
  const endpoint = $('endpoint').value.trim();
  if (!name) { toast('请先填写预设名称'); $('apiPresetName').focus(); return; }
  if (!endpoint) { toast('请先填写接口地址'); $('endpoint').focus(); return; }
  try { NaiAdapters.requireFor(endpoint, $('apiMode').value); } catch (error) { toast(error.message); return; }
  const list = apiPresets();
  const selectedId = $('apiPresetSelect').value;
  const existingIndex = list.findIndex(item => item.id === selectedId);
  const preset = {
    id: selectedId || makeId(), name, mode: $('apiMode').value, endpoint, adapterId: NaiAdapters.selectedId(),
    token: $('presetSaveToken').checked ? $('token').value.trim() : '', updatedAt: Date.now()
  };
  if (existingIndex >= 0) list.splice(existingIndex, 1, preset);
  else list.unshift(preset);
  try { saveApiPresets(list); } catch (error) { toast(`预设保存失败：${error.message}`); return; }
  $('apiPresetSelect').value = preset.id;
  $('deleteApiPresetBtn').disabled = false;
  updateApiStatus();
  toast(existingIndex >= 0 ? 'API 预设已更新' : 'API 预设已保存');
};

$('deleteApiPresetBtn').onclick = () => {
  const id = $('apiPresetSelect').value;
  const preset = apiPresets().find(item => item.id === id);
  if (!preset || !confirm(`删除 API 预设“${preset.name}”？`)) return;
  try { saveApiPresets(apiPresets().filter(item => item.id !== id)); }
  catch (error) { toast(`预设删除失败：${error.message}`); return; }
  $('apiPresetName').value = '';
  toast('API 预设已删除');
};

$('clearAllDataBtn').onclick = () => {
  $('clearDataConfirm').value = '';
  $('clearDataBackupCheck').checked = false;
  $('confirmClearData').disabled = true;
  showDialog('clearDataDialog');
  setTimeout(() => $('clearDataConfirm').focus(), 50);
};

function updateClearDataButton() {
  $('confirmClearData').disabled = $('clearDataConfirm').value.trim() !== '清空全部' || !$('clearDataBackupCheck').checked;
}

$('clearDataConfirm').addEventListener('input', updateClearDataButton);
$('clearDataBackupCheck').addEventListener('change', updateClearDataButton);
$('confirmClearData').onclick = async () => {
  if ($('confirmClearData').disabled) return;
  const button = $('confirmClearData');
  button.disabled = true;
  button.textContent = '正在清除…';
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(['artworks', 'recipes', 'vibes', 'collections'], 'readwrite');
      tx.oncomplete = resolve; tx.onabort = () => reject(tx.error || new Error('清除失败，数据库内容已保留')); tx.onerror = () => {};
      try { for (const name of ['artworks', 'recipes', 'vibes', 'collections']) tx.objectStore(name).clear(); }
      catch (error) { tx.abort(); reject(error); }
    });
    collectionsCache = [];
    Object.keys(localStorage).filter(key => /^(nai_studio_|nai_folder_open_|nai_picker_(view|sort)_)/.test(key) || key === 'nai_vibe_expanded').forEach(key => localStorage.removeItem(key));
    closeDialog('clearDataDialog');
    toast('本机数据已全部清除');
    setTimeout(() => location.reload(), 500);
  } catch (error) {
    toast(`清除失败：${error.message}`);
    button.textContent = '永久清除';
    updateClearDataButton();
  }
};

function updateModelUI() {
  renderVibePanel();
  const model = $('model').value;
  const isV5 = model.startsWith('nai-diffusion-5-');
  const isMedium = model === 'nai-diffusion-5-full-medium';
  $('modelBadge').textContent = isV5 ? 'V5' : model.includes('4-5') ? 'V4.5' : model.includes('diffusion-4-') ? 'V4' : 'V3';
  $('modelHelp').textContent = isMedium
    ? 'V5 Full Medium（Turbo）· 官方蒸馏版'
    : isV5
    ? (model.endsWith('full') ? 'V5 Full · 长提示词、多角色与透明背景' : 'V5 Curated · 更干净、聚焦的训练集')
    : (model.includes('4-5') ? 'V4.5 · 兼容传统 TAG 与角色提示' : model.includes('diffusion-4-') ? 'V4 · 多角色与 Vibe 参考' : 'Anime V3 · 传统标签模型');
  $('steps').disabled = isMedium;
  $('sampler').disabled = isMedium;
  $('varietyPlus').disabled = !varietySupported(model);
  $('negativePrompt').disabled = isMedium;
  $('modelConstraintNote').hidden = !isMedium;
  if (isMedium) {
    $('steps').value = '14';
    $('sampler').value = 'k_euler_ancestral';
  } else if (manualSteps) $('steps').value = manualSteps;
  $('transparentWrap').style.opacity = isV5 ? '1' : '.42';
  $('transparentBg').disabled = !isV5;
}

const viewPositions = new Map();
function switchView(name) {
  const previous = document.querySelector('.view.active')?.id.slice(5);
  if (name === previous && name !== 'create') return;
  const app = document.querySelector('.app');
  if (previous && previous !== 'create') viewPositions.set(previous, { page: window.scrollY, app: app.scrollTop });
  const position = viewPositions.get(name);
  imageOpenRequest++;
  document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.id === `view-${name}`));
  document.querySelectorAll('[data-view]').forEach(button => {
    const active = button.dataset.view === name;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  $('topViewName').textContent = { create: '创作台', gallery: '配方档案', library: '图库', words: '散词库' }[name];
  if (name === 'library' && !$('libraryImageGrid').childElementCount) renderImageLibrary();
  app.scrollTo({ top: position?.app || 0, behavior: 'instant' });
  window.scrollTo({ top: position?.page || 0, behavior: 'instant' });
}

document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => switchView(button.dataset.view)));

function characters() {
  return readLocalLibrary(CHARACTERS_KEY, 'character');
}

function saveCharacters(list) {
  writeLocalLibrary(CHARACTERS_KEY, 'character', list);
  renderCharacters();
  updateActiveCharacterLabel();
  renderImageLibrary();
}

const characterFieldLabels = {
  gender: '性别', hair: '头发', eyes: '眼睛', skin: '肤色', body: '体型',
  features: '标志特征', outfit: '固定着装', naturalAppearance: '自然语言外貌'
};

function characterPrompt(character) {
  if (!character) return '';
  if (character.fullPrompt?.trim()) return character.fullPrompt.trim();
  return Object.keys(characterFieldLabels).map(key => character[key]?.trim()).filter(Boolean).join(', ');
}

function selectedCharacterIds() {
  try {
    const ids = JSON.parse($('characterSelectIds')?.value || '[]');
    return Array.isArray(ids) ? [...new Set(ids.map(String))] : [];
  } catch { return []; }
}

function setSelectedCharacterIds(ids = []) {
  const existing = new Set(characters().map(character => character.id));
  const clean = [...new Set(ids.map(String))].filter(id => existing.has(id));
  $('characterSelectIds').value = JSON.stringify(clean);
  updateActiveCharacterLabel();
}

function updateActiveCharacterLabel() {
  syncCharacterNegativePrompt();
  const selected = selectedCharacterIds().map(id => characters().find(character => character.id === id)).filter(Boolean);
  $('activeCharacterNames').innerHTML = selected.length
    ? `已关联人物：<strong>${selected.map(character => escapeHTML(character.name)).join(' + ')}</strong>`
    : '未关联人物档案';
  $('clearCharacterLinks').hidden = !selected.length;
}

function resetCharacterForm() {
  $('characterForm').reset();
  $('characterEditId').value = '';
  $('characterFormTitle').textContent = '新增人物';
  $('saveCharacterBtn').querySelector('span').textContent = '保存人物';
  $('cancelCharacterEdit').hidden = true;
}

function openCharacterEditor(id) {
  const character = characters().find(item => item.id === id);
  if (!character) return;
  $('characterEditId').value = character.id;
  $('characterName').value = character.name || '';
  $('characterFullPrompt').value = character.fullPrompt || '';
  $('characterNegativePrompt').value = character.negativePrompt || '';
  $('characterGender').value = character.gender || '';
  $('characterHair').value = character.hair || '';
  $('characterEyes').value = character.eyes || '';
  $('characterSkin').value = character.skin || '';
  $('characterBody').value = character.body || '';
  $('characterFeatures').value = character.features || '';
  $('characterOutfit').value = character.outfit || '';
  $('characterNatural').value = character.naturalAppearance || '';
  $('characterTags').value = (character.tags || []).join(', ');
  $('characterFormTitle').textContent = '修改人物';
  $('saveCharacterBtn').querySelector('span').textContent = '保存修改';
  $('cancelCharacterEdit').hidden = false;
  openLibraryEditor('characterEditorDialog', 'characterName');
}

function useCharacter(id) {
  const character = characters().find(item => item.id === id);
  if (!character) return;
  recordLibraryUse('characters', character.id);
  $('characterPrompt').value = characterPrompt(character);
  setSelectedCharacterIds([character.id]);
  resetSeedForSource(character);
  saveSettings();
  toast(`已把“${character.name}”放入创作台`);
}

function characterDetailHTML(character, key) {
  const value = character[key] || '';
  return `<div class="character-field${['features', 'outfit', 'naturalAppearance'].includes(key) ? ' wide' : ''}"><header><b>${characterFieldLabels[key]}</b><button class="copy-btn" data-character-field="${key}" data-character-id="${escapeHTML(character.id)}" type="button" aria-label="复制${characterFieldLabels[key]}">${icon('copy')}</button></header><p>${escapeHTML(value || '—')}</p></div>`;
}

let expandedCharacterId = '';
function renderCharacters() {
  const listElement = $('characterList');
  if (!listElement) return;
  const query = $('characterSearch').value.trim().toLowerCase();
  const people = characters();
  const selection = authorSelections.characters;
  updateSortIcon($('characterSort'));
  const list = sortLibraryRecords(people.filter(character => !workspaceExport || workspaceExport.includes('characters', character)).filter(character => !query || [
    character.name, character.fullPrompt, character.gender, character.hair, character.eyes,
    character.skin, character.body, character.features, character.outfit,
    character.naturalAppearance, character.negativePrompt, character.sourceUrl, ...(character.tags || [])
  ].join(' ').toLowerCase().includes(query)), $('characterSort').value);
  renderAuthorSelection('characters', list.map(person => person.id));
  listElement.classList.toggle('selection-mode', selection.active);
  const inspector = $('characterInspector');
  $('characterLayout').append(inspector);
  inspector.hidden = true;
  inspector.replaceChildren();
  const groups = new Map(list.map(person => ['id:' + person.id, []]));
  if (groups.size) {
    for (const [image, links] of galleryCharacterIndex(artworksCache, people)) {
      for (const key of new Set(links.map(([id]) => id))) groups.get(key)?.push(image);
    }
  }
  listElement.innerHTML = list.map(person => {
    const images = groups.get('id:' + person.id);
    const id = escapeHTML(person.id);
    const cover = images.length
      ? `<img class="recipe-cover" loading="lazy" decoding="async" data-art-thumb="${images[0].id}" alt="${escapeHTML(person.name)}">`
      : '<div class="recipe-cover empty-cover">暂无立图</div>';
    const selected = selection.ids.has(person.id);
    const attributes = selection.active ? `aria-pressed="${selected}"` : 'aria-controls="characterInspector" aria-expanded="false"';
    const mark = selection.active ? `<span class="select-mark" aria-hidden="true">${icon('check')}</span>` : '';
    const use = selection.active ? '' : `<button class="card-use icon-btn" type="button" data-character-use="${id}" aria-label="将${escapeHTML(person.name)}放入创作台">${icon('arrow-right')}</button>`;
    return `<article class="word-gallery-card"><button class="recipe-card${selected ? ' selected' : ''}" type="button" data-person-card="${id}" ${attributes}>${mark}${cover}${cardCaption(person, images.length)}</button>${use}<div class="word-actions"></div></article>`;
  }).join('') || '<div class="empty">暂无人物</div>';
  groupRenderedLibrary('characters', list, listElement, '.word-gallery-card');
  const cards = listElement.querySelectorAll('[data-person-card]');
  function showPerson() {
    let selected;
    cards.forEach(card => {
      const active = card.dataset.personCard === expandedCharacterId;
      card.setAttribute('aria-expanded', String(active));
      card.classList.toggle('active', active);
      if (active) selected = card;
    });
    inspector.hidden = !selected;
    inspector.replaceChildren();
    if (!selected) return;
    const character = list.find(person => String(person.id) === expandedCharacterId);
    const images = groups.get('id:' + character.id);
    const thumbs = images.map(item => `<button type="button" class="recipe-image${selectedArtworkIds.has(String(item.id)) ? ' selected' : ''}" data-image-id="${item.id}">${selectionMark(item)}<img loading="lazy" decoding="async" data-art-thumb="${item.id}" alt="${escapeHTML(item.title || character.name)}"></button>`).join('');
    inspector.setAttribute('aria-label', character.name);
    inspector.innerHTML = characterDetailCard(character) + `<div class="recipe-images-head"><b>立图 · ${images.length}</b></div>
      <div class="recipe-images${artworkSelectionMode ? ' selection-mode' : ''}">${thumbs}</div>`;
    if (matchMedia('(max-width:1100px)').matches) selected.closest('.word-gallery-card').after(inspector);
    inspector.querySelectorAll('[data-image-id]').forEach(button => bindImageAction(button, Number(button.dataset.imageId)));
    bindCharacterActions(inspector);
  }
  cards.forEach(card => card.onclick = () => {
    if (selection.active) return toggleAuthorSelection('characters', card.dataset.personCard);
    expandedCharacterId = expandedCharacterId === card.dataset.personCard ? '' : card.dataset.personCard;
    showPerson();
  });
  bindCharacterActions(listElement);
  if (!selection.active) showPerson();
}

function characterDetailCard(character) {
  const prompt = characterPrompt(character);
  return `<article class="character-card">${extraCardTags(character)}<p class="character-prompt">${escapeHTML(prompt || '还没有完整人物提示词')}</p>${character.negativePrompt ? `<p class="character-prompt">专属负面词：${escapeHTML(character.negativePrompt)}</p>` : ''}<div class="character-actions"><button class="secondary" data-character-copy="${escapeHTML(character.id)}" type="button">复制完整描述</button><button class="icon-btn" type="button" data-character-front="${escapeHTML(character.id)}" aria-label="移到最前">${icon('arrow-up-to-line')}</button><button class="icon-btn${character.favorite ? ' favorite-active' : ''}" data-character-favorite="${escapeHTML(character.id)}" type="button" aria-label="${character.favorite ? '取消收藏' : '收藏'}${escapeHTML(character.name)}" aria-pressed="${Boolean(character.favorite)}">${icon('star')}</button><button class="secondary" data-character-edit="${escapeHTML(character.id)}" type="button">修改</button><button class="secondary" type="button" data-character-details aria-expanded="false" aria-controls="character-fields-${escapeHTML(character.id)}">查看并复制分类资料</button><button class="danger-btn" data-character-delete="${escapeHTML(character.id)}" type="button">删除</button></div><div class="character-details" id="character-fields-${escapeHTML(character.id)}" hidden><div class="character-fields">${Object.keys(characterFieldLabels).map(key => characterDetailHTML(character, key)).join('')}</div></div></article>`;
}

function bindCharacterActions(listElement) {
  listElement.querySelectorAll('[data-character-use]').forEach(button => button.onclick = () => useCharacter(button.dataset.characterUse));
  listElement.querySelectorAll('[data-character-copy]').forEach(button => button.onclick = () => {
    const character = characters().find(item => item.id === button.dataset.characterCopy);
    copyText(characterPrompt(character || {}), button, '已复制完整人物提示词');
  });
  listElement.querySelectorAll('[data-character-field]').forEach(button => button.onclick = () => {
    const character = characters().find(item => item.id === button.dataset.characterId);
    copyText(character?.[button.dataset.characterField] || '', button, `已复制${characterFieldLabels[button.dataset.characterField]}`);
  });
  listElement.querySelectorAll('[data-character-details]').forEach(button => button.onclick = () => {
    const panel = $(button.getAttribute('aria-controls'));
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
  });
  listElement.querySelectorAll('[data-character-front]').forEach(button => button.onclick = () => moveLocalRecordToFront('character', button.dataset.characterFront));
  listElement.querySelectorAll('[data-character-edit]').forEach(button => button.onclick = () => openCharacterEditor(button.dataset.characterEdit));
  listElement.querySelectorAll('[data-character-favorite]').forEach(button => button.onclick = () => {
    const list = characters();
    const character = list.find(item => item.id === button.dataset.characterFavorite);
    if (!character) return;
    character.favorite = !character.favorite;
    character.updatedAt = Date.now();
    saveCharacters(list);
    toast(character.favorite ? '已收藏人物' : '已取消收藏');
  });
  listElement.querySelectorAll('[data-character-delete]').forEach(button => button.onclick = () => {
    const character = characters().find(item => item.id === button.dataset.characterDelete);
    if (!character || !confirm(`删除人物“${character.name}”？`)) return;
    saveCharacters(characters().filter(item => item.id !== character.id));
    toast('人物档案已删除');
  });
}

$('characterForm').onsubmit = event => {
    try {
  event.preventDefault();
  const list = characters();
  const editId = $('characterEditId').value;
  const old = list.find(item => item.id === editId);
  const character = {
    ...old,
    id: editId || makeId(), name: $('characterName').value.trim(),
    fullPrompt: $('characterFullPrompt').value.trim(), gender: $('characterGender').value.trim(),
    negativePrompt: $('characterNegativePrompt').value.trim(),
    hair: $('characterHair').value.trim(), eyes: $('characterEyes').value.trim(),
    skin: $('characterSkin').value.trim(), body: $('characterBody').value.trim(),
    features: $('characterFeatures').value.trim(), outfit: $('characterOutfit').value.trim(),
    naturalAppearance: $('characterNatural').value.trim(), tags: splitTags($('characterTags').value),
    favorite: Boolean(old?.favorite), createdAt: old?.createdAt || Date.now(), updatedAt: Date.now()
  };
  if (old) list.splice(list.findIndex(item => item.id === editId), 1, character);
  else list.unshift(character);
  saveCharacters(list);
  resetCharacterForm();
  closeDialog('characterEditorDialog');
  toast(old ? '人物档案已更新' : '人物档案已保存');
    } catch (error) { toast(`保存失败：${error.message}`); }
};

$('newCharacterBtn').onclick = () => {
  if ($('characterEditId').value) resetCharacterForm();
  openLibraryEditor('characterEditorDialog', 'characterName');
};
$('cancelCharacterEdit').onclick = () => { resetCharacterForm(); closeDialog('characterEditorDialog'); };
$('characterSearch').addEventListener('input', debounce(renderCharacters));
$('clearCharacterLinks').onclick = () => {
  setSelectedCharacterIds([]);
  saveSettings();
  toast('已取消人物档案关联，提示词内容仍然保留');
};

function words() {
  return readLocalLibrary(WORDS_KEY, 'word');
}

function saveWords(list) {
  writeLocalLibrary(WORDS_KEY, 'word', list);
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

async function migrateLegacyData() {
  if (localStorage.getItem(MIGRATION_KEY)) return;
  const legacyArtworks = await dbAll('artworks');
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
    await commitRecords({ recipes: [recipe], artworks: items.map(artwork => ({ ...artwork, recipeId: recipe.id })) });
  }
  const existingRecipes = await dbAll('recipes');
  for (const word of words().filter(item => item.kind === 'bundle')) {
    if (existingRecipes.some(recipe => recipe.name === word.name)) continue;
    const bundle = bundleData(word);
    await dbAdd('recipes', {
      id: makeId(), name: word.name || '旧版整套配方', artistPrompt: bundle.artistPrompt,
      positivePrompt: bundle.positivePrompt, negativePrompt: bundle.negativePrompt,
      tags: word.tags || [], coverArtworkId: null, createdAt: word.createdAt || Date.now(),
      updatedAt: Date.now(), manualOrder: -(word.createdAt || Date.now()), defaultParams: {}, migratedFrom: 'word-bundle'
    });
  }
  localStorage.setItem(MIGRATION_KEY, new Date().toISOString());
}

function pickParams(source = {}) {
  const result = {};
  ['model', 'size', 'steps', 'scale', 'sampler', 'noiseSchedule', 'varietyPlus', 'transparentBg', 'vibes'].forEach(key => {
    if (source[key] !== undefined) result[key] = source[key];
  });
  return result;
}

async function refreshData() {
  if (typeof refreshCollections === 'function') await refreshCollections();
  recipesCache = (await dbAll('recipes')).map(item => normalizeLibraryRecord(item, 'recipe')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  artworksCache = (await backupArtworkMetadata()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  renderRecipeOptions();
  renderRecipes();
  renderImageLibrary();
  renderWords();
  renderCharacters();
}

function renderRecipeOptions() {
  const current = restoredRecipeId ?? $('recipeSelect').value;
  restoredRecipeId = null;
  const options = recipesCache.map(recipe => `<option value="${escapeHTML(recipe.id)}">${escapeHTML(recipe.name)}</option>`).join('');
  $('recipeSelect').innerHTML = `<option value="">未关联配方</option>${options}`;
  $('importRecipeSelect').innerHTML = options || '<option value="">还没有配方</option>';
  $('moveRecipeSelect').innerHTML = `<option value="">未关联配方</option>${options}`;
  if (recipesCache.some(recipe => recipe.id === current)) $('recipeSelect').value = current;
  else if (current) $('recipeSelect').value = '';
  updateActiveRecipeLabel();
}

function updateActiveRecipeLabel() {
  currentRecipe = recipesCache.find(recipe => recipe.id === $('recipeSelect').value) || null;
  $('activeRecipeName').textContent = currentRecipe ? currentRecipe.name : '未选择配方档案';
  $('activeRecipeHint').textContent = currentRecipe
    ? '生成图片会自动保存到这份配方档案'
    : '生成后暂不关联配方，也可以先选择或新建配方';
}

function setRecipeAssociation(recipe) {
  const previous = currentRecipe;
  const sceneTag = localStorage.getItem(AUTO_SCENE_TAG_KEY) || '';
  const oldTags = new Set(previous?.tags || []);
  const retained = splitTags($('tags').value).filter(tag => !oldTags.has(tag) || tag === sceneTag);
  $('tags').value = [...new Set([...retained, ...(recipe?.tags || [])])].join(', ');
  $('recipeSelect').value = recipe?.id || '';
  updateActiveRecipeLabel();
}
function syncArtistRecipe(preferredId = '') {
  const prompt = normalizedWordPrompt($('artistPrompt').value);
  const matches = recipesCache.filter(recipe => prompt && normalizedWordPrompt(recipe.artistPrompt) === prompt);
  const preferred = matches.find(recipe => String(recipe.id) === String(preferredId));
  const recipe = preferred || (matches.length === 1 ? matches[0] : null);
  setRecipeAssociation(recipe);
  if (recipe) {
    applyRecipeParams(recipe);
    updateModelUI();
  }
}

function applyRecipeParams(recipe) {
  if ($('enableVibe').checked && Array.isArray(recipe.defaultParams?.vibes)) restoreVibeSelection(recipe.defaultParams.vibes, recipe.defaultParams.model);
  Object.entries(pickParams(recipe.defaultParams || {})).forEach(([key, value]) => {
    const element = $(key);
    if (!element || key === 'size' || value === undefined || value === null || (key === 'model' && !value)) return;
    if (element.tagName === 'SELECT' && !Array.from(element.options).some(option => option.value === value)) return;
    if (element.type === 'checkbox') element.checked = Boolean(value);
    else element.value = value;
  });
}

function applyRecipe(recipe, includeParams = true) {
  if (!recipe) return;
  reusedImagePrompt = null;
  trackedWordSources = trackedWordSources.filter(source => !['artistPrompt', 'positivePrompt', 'negativePrompt'].includes(source.field));
  $('artistPrompt').value = recipe.artistPrompt || '';
  $('positivePrompt').value = recipe.positivePrompt || '';
  $('negativePrompt').value = recipe.negativePrompt || '';
  characterNegativeSuffix = '';
  setRecipeAssociation(recipe);
  resetSeedForSource(recipe);
  if (includeParams) applyRecipeParams(recipe);
  $('recipeSelect').value = recipe.id;
  updateActiveRecipeLabel();
  updateModelUI();
  saveSettings();
}

$('recipeSelect').addEventListener('change', () => {
  const recipe = recipesCache.find(item => item.id === $('recipeSelect').value);
  if (recipe) {
    applyRecipe(recipe);
    toast(`已载入配方：${recipe.name}`);
  } else {
    setRecipeAssociation(null);
    saveSettings();
  }
});

function setRecipeSelectValue(select, value = '', label = value) {
  select.querySelector('[data-custom-option]')?.remove();
  if (value && !Array.from(select.options).some(option => option.value === value)) {
    const option = new Option(label, value);
    option.dataset.customOption = '';
    select.add(option);
  }
  select.value = value;
}

function fillRecipeEditor(recipe = {}, useDefaults = false) {
  const params = recipe.defaultParams || {};
  $('recipeEditId').value = recipe.id || '';
  $('recipeName').value = recipe.name || '';
  $('recipeArtist').value = recipe.artistPrompt || '';
  $('recipePositive').value = recipe.positivePrompt || '';
  $('recipeNegative').value = recipe.negativePrompt || '';
  $('recipeTags').value = (recipe.tags || []).join(', ');
  $('recipeAuthor').value = recipe.author || '';
  $('recipeNote').value = recipe.note || '';
  $('recipeSourceUrl').value = recipe.sourceUrl || '';
  const steps = $('recipeSteps');
  steps.max = Math.max(50, Number(params.steps) || 0);
  steps.value = Number(params.steps) || (useDefaults ? 28 : '');
  const scale = $('recipeScale');
  scale.max = Math.max(20, Number(params.scale) || 0);
  scale.step = useDefaults ? '0.1' : 'any';
  scale.value = params.scale ?? '';
  setRecipeSelectValue($('recipeModel'), params.model || '');
  const sampler = params.sampler || (useDefaults ? 'k_euler_ancestral' : '');
  setRecipeSelectValue($('recipeSampler'), sampler, samplerName(sampler));
  const noiseSchedule = $('recipeNoiseSchedule');
  noiseSchedule.replaceChildren(noiseSchedule.options[0], ...Array.from($('noiseSchedule').options, option => option.cloneNode(true)));
  setRecipeSelectValue(noiseSchedule, params.noiseSchedule || '');
  $('recipeVarietyPlus').value = typeof params.varietyPlus === 'boolean' ? String(params.varietyPlus) : '';
}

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

function openRecipeEditor(recipe = null, prefillCurrent = false) {
  resetImageImport();
  updateImportMode();
  $('recipeDialogTitle').textContent = recipe ? '编辑配方档案' : '新建配方档案';
  $('saveRecipeBtn').disabled = false;
  const draft = prefillCurrent ? {
    artistPrompt: $('artistPrompt').value,
    positivePrompt: $('positivePrompt').value,
    negativePrompt: baseNegativePrompt(),
    tags: splitTags($('tags').value),
    defaultParams: collectMeta()
  } : {};
  fillRecipeEditor(recipe || draft, !recipe);
  openLibraryEditor('recipeDialog', 'recipeName');
}

$('newRecipeBtn').onclick = () => openRecipeEditor(null, true);
$('galleryNewRecipeBtn').onclick = () => openRecipeEditor();

function readRecipeEditor(old, initialParams) {
  const now = Date.now();
  return {
    ...old,
    id: old?.id || makeId(),
    name: $('recipeName').value.trim(),
    artistPrompt: $('recipeArtist').value.trim(),
    positivePrompt: $('recipePositive').value.trim(),
    negativePrompt: $('recipeNegative').value.trim(),
    tags: splitTags($('recipeTags').value),
    author: $('recipeAuthor').value.trim(),
    note: $('recipeNote').value.trim(),
    sourceUrl: $('recipeSourceUrl').value.trim(),
    coverArtworkId: old?.coverArtworkId || null,
    createdAt: old?.createdAt || now,
    updatedAt: now,
    manualOrder: old?.manualOrder ?? -now,
    defaultParams: {
      ...initialParams,
      model: $('recipeModel').value || undefined,
      scale: $('recipeScale').value.trim() === '' ? undefined : Number($('recipeScale').value),
      steps: $('recipeSteps').value === '' ? undefined : Number($('recipeSteps').value),
      sampler: $('recipeSampler').value || undefined,
      noiseSchedule: $('recipeNoiseSchedule').value || undefined,
      varietyPlus: $('recipeVarietyPlus').value === '' ? undefined : $('recipeVarietyPlus').value === 'true'
    }
  };
}

$('recipeForm').onsubmit = async event => {
  event.preventDefault();
  const submit = $('saveRecipeBtn');
  if (submit.disabled) return;
  if (pendingImport) return saveImageImport(pendingImport);
  submit.disabled = true;
  let saved = false;
  try {
  const id = $('recipeEditId').value;
  const old = id ? await dbGet('recipes', id) : null;
  if (id && !old) throw new Error('配方已被删除，请重新打开编辑器');
  const recipe = readRecipeEditor(old, old?.defaultParams || pickParams(collectMeta()));
  await dbPut('recipes', recipe);
  saved = true;
  closeDialog('recipeDialog');
  await refreshData();
  applyRecipe(recipesCache.find(item => item.id === recipe.id));
  toast(id ? '配方已更新' : '配方档案已创建');
  } catch (error) { toast(saved ? `配方已保存，但后续更新未完成：${error.message}。请刷新查看。` : `操作失败：${error.message}`); }
  finally { submit.disabled = false; }
};

function recipeCopyRow(label, value, key) {
  return `<div class="recipe-copy-row"><header><b>${label}</b><button class="copy-btn with-text" data-recipe-copy="${key}">${icon('copy')}<span>复制</span></button></header><p>${escapeHTML(value || '—')}</p></div>`;
}

function coverFor(recipe) {
  if (recipe.virtualKind === 'search') return artworksCache.find(item => recipe.artworkIds.includes(item.id)) || null;
  if (recipe.virtual) return artworksCache.find(item => !item.recipeId) || null;
  return artworksCache.find(item => item.id === recipe.coverArtworkId && item.recipeId === recipe.id)
    || artworksCache.find(item => item.recipeId === recipe.id)
    || null;
}

const WORD_PROMPT_FIELDS = ['clothingPrompt', 'scenePrompt', 'artistPrompt', 'positivePrompt', 'negativePrompt'];
let trackedWordSources = [];
let wordSourceIndexRaw = null, wordSourceIndex = [];
function normalizedWordPrompt(value) {
  return String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').replace(/\s*,\s*/g, ',').trim().replace(/^,+|,+$/g, '');
}
function wordPromptParts(word) {
  if (word.kind === 'bundle') return WORD_PROMPT_FIELDS.map(field => ({ field, content: bundleData(word)[field] || '' })).filter(part => part.content.trim());
  const field = word.kind + 'Prompt';
  return WORD_PROMPT_FIELDS.includes(field) && word.content ? [{ field, content: word.content }] : [];
}
function buildWordSourceIndex(records) {
  return records.map(word => ({ word, parts: wordPromptParts(word).map(part => ({ ...part, normalized: normalizedWordPrompt(part.content) })) }));
}
function currentWordSourceIndex() {
  const raw = localStorage.getItem(WORDS_KEY);
  if (raw !== wordSourceIndexRaw) {
    wordSourceIndexRaw = raw;
    wordSourceIndex = buildWordSourceIndex(words());
  }
  return wordSourceIndex;
}
function promptContainsWord(prompt, content, explicit = false) {
  return normalizedPromptContainsWord(normalizedWordPrompt(prompt), normalizedWordPrompt(content), explicit);
}
function normalizedPromptContainsWord(haystack, needle, explicit = false) {
  if (!needle) return false;
  if (haystack === needle) return true;
  // Old images need a substantial complete phrase, not one common tag.
  return (explicit || (needle.length >= 30 && needle.split(',').length >= 3)) && (',' + haystack + ',').includes(',' + needle + ',');
}
function snapshotWordSource(word, field, content) {
  return { wordId: String(word.id), field, content, author: word.author || '', sourceUrl: word.sourceUrl || '', name: word.name || '' };
}
function trackWordSource(word, field, content, append = false) {
  if (!WORD_PROMPT_FIELDS.includes(field)) return;
  if (!append) trackedWordSources = trackedWordSources.filter(source => source.field !== field);
  if (word) trackedWordSources.push(snapshotWordSource(word, field, content));
}
function inferredWordSources(item, index = currentWordSourceIndex()) {
  const result = [];
  const prompts = Object.fromEntries(WORD_PROMPT_FIELDS.map(field => [field, normalizedWordPrompt(item[field])]));
  for (const {word, parts} of index) {
    if (!parts.length || !parts.every(part => normalizedPromptContainsWord(prompts[part.field], part.normalized))) continue;
    // Identical contents cannot tell us which entry was used.
    if (parts.some(part => index.some(other => other.word.id !== word.id && other.parts.some(candidate => candidate.field === part.field && candidate.normalized === part.normalized)))) continue;
    for (const part of parts) result.push(snapshotWordSource(word, part.field, part.content));
  }
  return result;
}
function collectedWordSources(item) {
  const explicit = trackedWordSources.filter(source => promptContainsWord(item[source.field], source.content, true));
  const seen = new Set(explicit.map(source => source.field + ':' + normalizedWordPrompt(source.content)));
  return [...explicit, ...inferredWordSources(item).filter(source => !seen.has(source.field + ':' + normalizedWordPrompt(source.content)))].map(source => {
    const word = currentWordSourceIndex().find(entry => String(entry.word.id) === String(source.wordId))?.word;
    return word ? { ...source, author: word.author || '', sourceUrl: word.sourceUrl || '', name: word.name || '' } : source;
  });
}
function artworkWordSearchText(item) {
  const index = currentWordSourceIndex();
  const sources = Array.isArray(item.wordSources) ? item.wordSources : inferredWordSources(item);
  return sources.flatMap(source => {
    if (!source || !WORD_PROMPT_FIELDS.includes(source.field) || !promptContainsWord(item[source.field], source.content, true)) return [];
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

function restoreRecipeInspectorHome() {
  const inspector = $('recipeInspector');
  const grid = $('recipeGrid');
  if (inspector && grid?.contains(inspector)) grid.parentElement.appendChild(inspector);
}

function selectedArtworks() {
  return artworksCache.filter(item => selectedArtworkIds.has(String(item.id)));
}

function selectionMark(item) {
  if (!artworkSelectionMode) return '';
  return `<span class="select-mark" aria-hidden="true">${icon('check')}</span>`;
}

function batchBarHTML(visibleIds = []) {
  if (!artworkSelectionMode) return '';
  const visible = visibleIds.map(String);
  const visibleSelected = visible.filter(id => selectedArtworkIds.has(id)).length;
  return `<div class="batch-bar"><span data-artwork-selection-count>已选择 ${selectedArtworkIds.size} 张</span><button class="secondary" data-batch-all type="button">${visible.length && visibleSelected === visible.length ? '取消全选' : '全选当前'}</button><button class="secondary" data-batch-share type="button" ${batchShareDownloading ? 'disabled' : ''}>下载 JPG 分享版</button><button class="secondary" data-batch-favorite type="button">收藏 / 取消</button><button class="secondary" data-batch-tag type="button">加标签</button><button class="secondary" data-batch-move type="button">更换配方</button><button class="secondary" data-batch-scene type="button">更换所属画面描述词</button><button class="danger-btn" data-batch-delete type="button">删除</button><button class="secondary" data-batch-cancel type="button">退出多选</button></div>`;
}

function setArtworkSelectionMode(enabled) {
  artworkSelectionMode = enabled;
  if (!enabled) selectedArtworkIds.clear();
  renderRecipes();
  renderImageLibrary();
  renderWords();
  renderCharacters();
}

function toggleArtworkSelection(id) {
  const key = String(id);
  if (selectedArtworkIds.has(key)) selectedArtworkIds.delete(key);
  else selectedArtworkIds.add(key);
  document.querySelectorAll(`[data-image-id="${key}"],[data-library-image="${key}"]`).forEach(button => button.classList.toggle('selected', selectedArtworkIds.has(key)));
  document.querySelectorAll('[data-artwork-selection-count]').forEach(span => { span.textContent = `已选择 ${selectedArtworkIds.size} 张`; });
}

async function batchFavoriteArtworks() {
  const items = selectedArtworks();
  if (!items.length) { toast('请先选择图片'); return; }
  const favorite = !items.every(item => item.favorite);
  const updated = await changeGalleryArtworks(items.map(item => item.id), () => ({ favorite }));
  await refreshData();
  toast(updated.length ? `已${favorite ? '收藏' : '取消收藏'} ${updated.length} 张图片` : '所选图片已不存在');
}

async function batchDeleteArtworks() {
  const items = selectedArtworks();
  if (!items.length) { toast('请先选择图片'); return; }
  if (!confirm(`永久删除选中的 ${items.length} 张图片？此操作无法撤销。`)) return;
  const deleted = await changeGalleryArtworks(items.map(item => item.id), null, { remove: true });
  artworkSelectionMode = false;
  selectedArtworkIds.clear();
  await refreshData();
  toast(`已删除 ${deleted.length} 张图片`);
}

function bindBatchBar(root, visibleIds) {
  const all = root.querySelector('[data-batch-all]');
  if (all) all.onclick = () => {
    const ids = visibleIds.map(String);
    const shouldSelect = !ids.length || ids.some(id => !selectedArtworkIds.has(id));
    ids.forEach(id => shouldSelect ? selectedArtworkIds.add(id) : selectedArtworkIds.delete(id));
    renderRecipes();
    renderImageLibrary();
    renderWords();
    renderCharacters();
  };
  root.querySelector('[data-batch-favorite]')?.addEventListener('click', () => batchFavoriteArtworks().catch(error => toast(error.message)));
  root.querySelector('[data-batch-share]')?.addEventListener('click', batchDownloadArtworkJpegs);
  root.querySelector('[data-batch-tag]')?.addEventListener('click', () => { $('batchTags').value = ''; showDialog('batchTagDialog'); });
  root.querySelector('[data-batch-move]')?.addEventListener('click', () => {
    if (!selectedArtworkIds.size) { toast('请先选择图片'); return; }
    batchMoveActive = true;
    $('moveRecipeSelect').value = '';
    showDialog('moveDialog');
  });
  root.querySelector('[data-batch-scene]')?.addEventListener('click', () => {
    const ids = selectedArtworks().map(item => item.id);
    if (!ids.length) return toast('请先选择图片');
    const scenes = words().filter(word => word.kind === 'scene');
    if (!scenes.length) return toast('散词库还没有画面描述词');
    const select = $('moveSceneSelect');
    select.replaceChildren(...scenes.map(word => new Option(word.name, word.id)));
    select.selectedIndex = -1;
    $('moveSceneForm').onsubmit = async event => {
      event.preventDefault();
      const word = words().find(word => word.kind === 'scene' && String(word.id) === select.value);
      if (!word) return toast('请选择有效的画面描述词');
      const submit = event.submitter;
      if (submit) submit.disabled = true;
      try {
        const updated = await changeGalleryArtworks(ids, () => ({ sceneWordId: String(word.id) }));
        closeDialog('moveSceneDialog');
        await refreshData();
        toast('已将 ' + updated.length + ' 张图片归入「' + word.name + '」');
      } catch (error) { toast(error.message); }
      finally { if (submit) submit.disabled = false; }
    };
    showDialog('moveSceneDialog');
  });
  root.querySelector('[data-batch-delete]')?.addEventListener('click', () => batchDeleteArtworks().catch(error => toast(error.message)));
  root.querySelector('[data-batch-cancel]')?.addEventListener('click', () => setArtworkSelectionMode(false));
}

function collapseRecipeInspector() {
  currentGalleryRecipeId = '';
  const inspector = $('recipeInspector');
  restoreRecipeInspectorHome();
  inspector.hidden = true;
  document.querySelectorAll('[data-recipe-id]').forEach(button => button.classList.remove('active'));
}

const authorSelections = {
  recipes: { active: false, ids: new Set() },
  words: { active: false, ids: new Set() },
  characters: { active: false, ids: new Set() }
};
let pendingAuthorEdit = null;
function authorSelectionRecords(type) { return type === 'recipes' ? recipesCache : type === 'characters' ? characters() : words(); }
function setAuthorSelectionMode(type, active) {
  const state = authorSelections[type];
  state.active = active;
  if (!active) state.ids.clear();
  if (type === 'recipes') collapseRecipeInspector();
  if (type === 'characters') expandedCharacterId = '';
  renderCollectionLibrary(type);
}
function toggleAuthorSelection(type, id) {
  const state = authorSelections[type], key = String(id);
  if (state.ids.has(key)) state.ids.delete(key); else state.ids.add(key);
  renderCollectionLibrary(type);
}
function renderAuthorSelection(type, visibleIds) {
  const state = authorSelections[type];
  if (state.ids.size) {
    const valid = new Set(authorSelectionRecords(type).map(item => String(item.id)));
    for (const id of state.ids) if (!valid.has(id)) state.ids.delete(id);
  }
  const prefix = { recipes: 'recipe', words: 'word', characters: 'character' }[type];
  const button = $(prefix + 'MultiSelectBtn');
  button.textContent = state.active ? '退出多选' : '多选';
  button.setAttribute('aria-pressed', String(state.active));
  button.onclick = () => setAuthorSelectionMode(type, !state.active);
  const host = $(type === 'characters' ? 'characterBatchBar' : prefix + 'AuthorBatchBar');
  host.hidden = !state.active;
  if (!state.active) { host.replaceChildren(); return; }
  const ids = visibleIds.map(String), all = ids.length > 0 && ids.every(id => state.ids.has(id));
  const disabled = state.ids.size ? '' : 'disabled';
  const countLabel = type === 'characters' ? `已选 ${state.ids.size} 人` : `已选择 ${state.ids.size} ${type === 'recipes' ? '份配方' : '个词条'}`;
  const actions = type === 'characters'
    ? `<button type="button" class="secondary" data-character-batch-use ${disabled}>放入创作台</button>
       <button type="button" class="secondary" data-character-batch-favorite ${disabled}>收藏或取消收藏</button>
       <button type="button" class="danger-btn" data-character-batch-delete ${disabled}>删除所选人物</button>`
    : `<button class="secondary" type="button" data-author-batch-edit ${disabled}>批量作者备注</button>${type === 'words' ? `<button class="danger-btn" type="button" data-word-batch-delete ${disabled}>删除所选词条</button>` : `<button class="danger-btn" type="button" data-recipe-batch-delete ${disabled}>删除所选配方</button>`}`;
  host.innerHTML = `<div class="batch-bar"><span role="status">${countLabel}</span><button class="secondary" type="button" data-author-select-all ${ids.length ? '' : 'disabled'}>${all ? '取消全选当前' : '全选当前'}</button>${actions}<button class="secondary" type="button" data-author-selection-cancel>退出多选</button></div>`;
  host.querySelector('[data-author-select-all]').onclick = () => {
    for (const id of ids) if (all) state.ids.delete(id); else state.ids.add(id);
    renderCollectionLibrary(type);
  };
  if (type === 'characters') bindCharacterBatch(host, state.ids);
  else host.querySelector('[data-author-batch-edit]').onclick = () => openBatchAuthor(type);
  host.querySelector('[data-word-batch-delete]')?.addEventListener('click', () => {
    try { batchDeleteWords(); } catch (error) { toast(`删除失败：${error.message}`); }
  });
  host.querySelector('[data-recipe-batch-delete]')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await deleteRecipes(recipesCache.filter(recipe => state.ids.has(String(recipe.id))));
    } catch (error) { toast(`删除失败：${error.message}`); }
    finally { button.disabled = false; }
  });
  host.querySelector('[data-author-selection-cancel]').onclick = () => setAuthorSelectionMode(type, false);
}

function bindCharacterBatch(host, ids) {
  host.querySelector('[data-character-batch-use]').onclick = () => {
    if (applyPickedCharacters([...ids], 'replace')) setAuthorSelectionMode('characters', false);
  };
  host.querySelector('[data-character-batch-favorite]').onclick = () => {
    const list = characters(), selected = list.filter(item => ids.has(item.id));
    if (!selected.length) return;
    const favorite = selected.some(item => !item.favorite);
    for (const item of selected) Object.assign(item, { favorite, updatedAt: Date.now() });
    try {
      saveCharacters(list);
      toast(`已${favorite ? '收藏' : '取消收藏'} ${selected.length} 个人物`);
    } catch (error) { toast(`保存失败：${error.message}`); }
  };
  host.querySelector('[data-character-batch-delete]').onclick = () => {
    const list = characters(), remaining = list.filter(item => !ids.has(item.id));
    const count = list.length - remaining.length;
    if (!count || !confirm(`永久删除选中的 ${count} 个人物档案？已生成的图片会保留。此操作无法撤销。`)) return;
    try {
      saveCharacters(remaining);
      setSelectedCharacterIds(selectedCharacterIds());
      saveSettings();
      setAuthorSelectionMode('characters', false);
      toast(`已删除 ${count} 个人物档案`);
    } catch (error) { toast(`删除失败：${error.message}`); }
  };
}

function batchDeleteWords() {
  const list = words(), ids = authorSelections.words.ids;
  const count = list.filter(item => ids.has(String(item.id))).length;
  if (!count) { toast('请先选择词条'); return; }
  if (!confirm(`永久删除选中的 ${count} 个词条？此操作无法撤销。`)) return;
  saveWords(list.filter(item => !ids.has(String(item.id))));
  setAuthorSelectionMode('words', false);
  toast(`已删除 ${count} 个词条`);
}
function openBatchAuthor(type) {
  const records = authorSelectionRecords(type).filter(item => authorSelections[type].ids.has(String(item.id)));
  if (!records.length) { toast('请先选择条目'); return; }
  pendingAuthorEdit = { type, ids: records.map(item => String(item.id)) };
  const authors = new Set(records.map(item => item.author || ''));
  $('batchAuthorInput').value = authors.size === 1 ? records[0].author || '' : '';
  $('batchAuthorSummary').textContent = `将统一修改 ${records.length} ${type === 'recipes' ? '份配方' : '个词条'}的作者备注。`;
  $('batchAuthorError').textContent = '';
  showDialog('batchAuthorDialog');
  $('batchAuthorInput').focus();
}
async function saveBatchAuthors(type, ids, author) {
  if (!['recipes', 'words'].includes(type)) throw new Error('不支持的资料库');
  author = String(author || '').trim();
  const selected = new Set(ids.map(String)), updatedAt = Date.now();
  let count = 0;
  if (type === 'words') {
    const list = words().map(item => {
      if (!selected.has(String(item.id))) return item;
      count++;
      return { ...item, author, updatedAt };
    });
    if (!count) throw new Error('选中的词条已不存在，请重新选择');
    writeLocalLibrary(WORDS_KEY, 'word', list);
    renderWords();
  } else {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('recipes', 'readwrite'), store = tx.objectStore('recipes');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error('保存失败，所选配方保持原样'));
      tx.onerror = () => {};
      try {
        for (const id of selected) {
          const request = store.get(id);
          request.onsuccess = () => {
            if (!request.result) return;
            try { store.put({ ...request.result, author, updatedAt }); count++; }
            catch (error) { tx.abort(); reject(error); }
          };
        }
      } catch (error) { tx.abort(); reject(error); }
    });
    if (!count) throw new Error('选中的配方已不存在，请重新选择');
    await refreshData();
  }
  return count;
}
$('batchAuthorDialog').addEventListener('close', () => { if (!$('batchAuthorDialog').open) pendingAuthorEdit = null; });
$('batchAuthorForm').onsubmit = async event => {
  event.preventDefault();
  if (!pendingAuthorEdit || $('saveBatchAuthorBtn').disabled) return;
  const { type, ids } = pendingAuthorEdit, author = $('batchAuthorInput').value.trim();
  $('saveBatchAuthorBtn').disabled = true;
  $('batchAuthorError').textContent = '';
  try {
    const count = await saveBatchAuthors(type, ids, author);
    closeDialog('batchAuthorDialog');
    setAuthorSelectionMode(type, false);
    toast(`已${author ? '更新' : '清除'} ${count} ${type === 'recipes' ? '份配方' : '个词条'}的作者备注`);
  } catch (error) { $('batchAuthorError').textContent = `保存失败：${error.message}`; }
  finally { $('saveBatchAuthorBtn').disabled = false; }
};

function extraCardTags(record) {
  const tags = (record.tags || []).slice(1);
  return tags.length ? `<div class="chips">${tags.map(tag => `<span class="chip">${escapeHTML(tag)}</span>`).join('')}</div>` : '';
}

function cardCaption(record, count) {
  const tag = record.tags?.[0];
  return `<div class="recipe-card-body"><div class="recipe-card-title" title="${escapeHTML(record.name)}">${record.favorite ? icon('star') : ''}${escapeHTML(record.name)}${tag ? ` <span class="chip">${escapeHTML(tag)}</span>` : ''}</div><div class="recipe-card-meta"><span>${count} 张立图</span></div></div>`;
}

function quickUseButton(record, type) {
  if (record.virtual || authorSelections[type].active) return '';
  const label = `将“${escapeHTML(record.name)}”放入创作台`;
  return `<button class="card-use icon-btn" type="button" data-quick-use="${escapeHTML(record.id)}" aria-label="${label}">${icon('arrow-right')}</button>`;
}

function useRecipeInStudio(recipe) {
  applyRecipe(recipe);
  toast('配方已放入创作台');
}

function updateSortIcon(sort) {
  sort.parentElement.dataset.flatTooltip = '排序 · ' + sort.selectedOptions[0]?.textContent;
  sort.parentElement.querySelector('use').setAttribute('href', sort.value === 'oldest' ? '#i-sort-up' : '#i-sort-down');
}

function renderRecipes() {
  updateSortIcon($('gallerySort'));
  if (!db) return;
  restoreRecipeInspectorHome();
  const query = $('gallerySearch').value.trim().toLowerCase();
  const views = sortLibraryRecords(recipeViews(), $('gallerySort').value);
  const authors = new Set(recipesCache.map(recipe => String(recipe.author || '').trim().toLowerCase()).filter(Boolean));
  const matchingAuthors = new Set([...authors].filter(author => authors.has(query) ? author === query : query && author.includes(query)));
  const authorSearch = matchingAuthors.size > 0;
  const matchingArtworks = query && !authorSearch ? artworksCache.filter(item => artworkSearchText(item).includes(query)) : [];
  const matchingRecipeIds = new Set(matchingArtworks.map(item => item.recipeId || '__uncategorized__'));
  let list = views.filter(recipe => authorSearch ? matchingAuthors.has(String(recipe.author || '').trim().toLowerCase()) : !query || matchingRecipeIds.has(recipe.id) || [
    recipe.name, recipe.artistPrompt, recipe.positivePrompt, recipe.negativePrompt,
    recipe.author, recipe.note, recipe.sourceUrl, ...(recipe.tags || [])
  ].join(' ').toLowerCase().includes(query));
  if (authorSelections.recipes.active) list = list.filter(recipe => !recipe.virtual);
  if (query && matchingArtworks.length && !authorSelections.recipes.active) {
    const searchView = {
      id: '__search__', name: `图片搜索：${$('gallerySearch').value.trim()}`, artistPrompt: '',
      positivePrompt: '', negativePrompt: '', tags: [`${matchingArtworks.length} 张命中`], virtual: true,
      virtualKind: 'search', artworkIds: matchingArtworks.map(item => item.id)
    };
    list.unshift(searchView);
    views.unshift(searchView);
    currentGalleryRecipeId = searchView.id;
  } else if (currentGalleryRecipeId === '__search__') currentGalleryRecipeId = '';
  if (workspaceExport) list = list.filter(item => workspaceExport.includes('recipes', item));
  renderAuthorSelection('recipes', list.filter(recipe => !recipe.virtual).map(recipe => recipe.id));
  const grid = $('recipeGrid');
  grid.classList.toggle('recipe-selection-mode', authorSelections.recipes.active);
  if (!list.length) {
    grid.innerHTML = `<div class="empty"><div><b>${recipesCache.length ? '没有匹配的配方' : '还没有配方档案'}</b><span>解析一张 NovelAI PNG，或手动建立第一份画师配方。</span><div class="empty-recipe-call"><button class="secondary" id="emptyImport">解析图片</button><button class="primary" id="emptyCreate">新建配方</button></div></div></div>`;
    $('emptyImport').onclick = () => $('imageImportFile').click();
    $('emptyCreate').onclick = () => openRecipeEditor();
  } else {
    grid.innerHTML = list.map(recipe => {
      const cover = coverFor(recipe);
      const count = artworksForView(recipe).length;
      const visual = cover
        ? `<img class="recipe-cover" data-art-thumb="${cover.id}" alt="${escapeHTML(recipe.name)}封面">`
        : '<div class="recipe-cover empty-cover">等待第一张立图</div>';
      return `<article class="recipe-tile"><button type="button" class="recipe-card${currentGalleryRecipeId === recipe.id ? ' active' : ''}${authorSelections.recipes.active && authorSelections.recipes.ids.has(String(recipe.id)) ? ' selected' : ''}" ${authorSelections.recipes.active ? `aria-pressed="${authorSelections.recipes.ids.has(String(recipe.id))}"` : ''} data-recipe-id="${escapeHTML(recipe.id)}">${authorSelections.recipes.active ? `<span class="select-mark" aria-hidden="true">${icon('check')}</span>` : ''}${visual}${cardCaption(recipe, count)}</button>${quickUseButton(recipe, 'recipes')}</article>`;
    }).join('');
    grid.querySelectorAll('[data-quick-use]').forEach(button => {
      button.onclick = () => useRecipeInStudio(list.find(recipe => String(recipe.id) === button.dataset.quickUse));
    });
    grid.querySelectorAll('[data-recipe-id]').forEach(button => {
      button.onclick = () => authorSelections.recipes.active ? toggleAuthorSelection('recipes', button.dataset.recipeId) : currentGalleryRecipeId === button.dataset.recipeId ? collapseRecipeInspector() : inspectRecipe(list.find(recipe => recipe.id === button.dataset.recipeId));
    });
  }
  if (typeof groupRenderedLibrary === 'function') groupRenderedLibrary('recipes', list, grid, '.recipe-tile');
  if (currentGalleryRecipeId && !authorSelections.recipes.active) {
    const fresh = list.find(recipe => recipe.id === currentGalleryRecipeId);
    if (fresh) inspectRecipe(fresh);
    else collapseRecipeInspector();
  }
}

function inspectRecipe(recipe) {
  if (!recipe) return;
  currentGalleryRecipeId = recipe.id;
  const inspector = $('recipeInspector');
  inspector.hidden = false;
  inspector.classList.remove('detail-enter');
  void inspector.offsetWidth;
  const images = artworksForView(recipe);
  inspector.className = 'sheet recipe-inspector detail-enter' + (recipe.virtual ? ' virtual-inspector' : '');
  inspector.setAttribute('aria-label', recipe.name);
  const recipeTools = recipe.virtualKind === 'search'
    ? '<div class="tools"><button class="secondary" id="clearGallerySearch" type="button">清空搜索</button></div>'
    : recipe.virtual
    ? `<button class="secondary" id="organizeFirst" type="button">${icon("plus")}新建配方</button>`
    : `<div class="tools">${recordTimeButton(recipe)}${extraCardTags(recipe)}<button class="secondary" id="moveRecipeFront" type="button">移到最前</button><button class="icon-btn${recipe.favorite ? ' favorite-active' : ''}" id="favoriteRecipe" type="button" aria-label="${recipe.favorite ? '取消收藏' : '收藏'}配方" aria-pressed="${Boolean(recipe.favorite)}">${icon('star')}</button><button class="icon-btn" id="editRecipe" type="button" aria-label="编辑配方">${icon('settings')}</button></div>`;
  const reusable = recipe.virtualKind === 'search'
    ? '<p class="security-note">集中展示命中图片标签、标题、画面提示词或所属配方的结果。打开图片可以继续补标签。</p>'
    : recipe.virtual ? '<p class="security-note">这里收纳尚未归入配方的图片。打开任一图片即可移动、复制或删除。</p>'
    : `<div class="recipe-copy-list">${recipeCopyRow('画师串', recipe.artistPrompt, 'artistPrompt')}${recipeCopyRow('正面提示词', recipe.positivePrompt, 'positivePrompt')}${recipeCopyRow('负面提示词', recipe.negativePrompt, 'negativePrompt')}</div>${recipe.author || recipe.note || recipe.sourceUrl ? `<div class="recipe-notes"><b>作者、备注与来源</b>${recipe.author ? `<p>作者：${escapeHTML(recipe.author)}</p>` : ''}${recipe.note ? `<p>${escapeHTML(recipe.note)}</p>` : ''}${safeHttpUrl(recipe.sourceUrl) ? `<a class="source-link" href="${escapeHTML(safeHttpUrl(recipe.sourceUrl))}" target="_blank" rel="noopener noreferrer">打开来源链接</a>` : recipe.sourceUrl ? `<p>${escapeHTML(recipe.sourceUrl)}</p>` : ''}</div>` : ''}`;
  const bottomActions = recipe.virtual ? '' : '<div class="inspector-actions"><button class="danger-btn" id="deleteRecipe" type="button">删除配方</button></div>';
  const imageIds = images.map(item => item.id);
  const selectionTools = `<button class="mini-action" id="selectRecipeImages" type="button">${artworkSelectionMode ? '退出多选' : '多选'}</button>`;
  inspector.innerHTML = `${recipe.virtual ? "" : recipeTools}${reusable}<div class="recipe-images-head"><b>立图 · ${images.length}</b><div class="tools">${recipe.virtual ? recipeTools : ""}${selectionTools}${recipe.virtualKind === 'search' ? '' : '<button class="mini-action" id="importIntoRecipe" type="button">导入图片</button>'}</div></div>${batchBarHTML(imageIds)}<div class="recipe-images${images.length <= 3 ? ' single-row' : ''}${artworkSelectionMode ? ' selection-mode' : ''}">${images.map(item => `<button class="recipe-image${selectedArtworkIds.has(String(item.id)) ? ' selected' : ''}" data-image-id="${item.id}" aria-label="${artworkSelectionMode ? '选择' : '查看'}${escapeHTML(item.title || '图片')}">${selectionMark(item)}<img draggable="false" loading="lazy" decoding="async" data-art-thumb="${item.id}" alt="${escapeHTML(item.title || recipe.name)}">${artworkSelectionMode ? '' : '<span class="recipe-image-more" aria-hidden="true">•••</span>'}</button>`).join('') || '<div class="empty-inline">还没有立图。去创作台生成，或导入外部 PNG。</div>'}</div>${bottomActions}`;
  $('selectRecipeImages').onclick = () => setArtworkSelectionMode(!artworkSelectionMode);
  bindBatchBar(inspector, imageIds);
  inspector.querySelectorAll('[data-recipe-copy]').forEach(button => {
    button.onclick = () => copyText(recipe[button.dataset.recipeCopy] || '', button, `已复制${button.dataset.recipeCopy === 'artistPrompt' ? '画师串' : button.dataset.recipeCopy === 'positivePrompt' ? '正面词' : '负面词'}`);
  });
  if (recipe.virtualKind === 'search') {
    $('clearGallerySearch').onclick = () => { $('gallerySearch').value = ''; renderRecipes(); };
  } else if (recipe.virtual) {
    $('organizeFirst').onclick = () => openRecipeEditor();
    $('importIntoRecipe').onclick = () => { delete $('imageImportFile').dataset.recipeId; $('imageImportFile').click(); };
  } else {
    $('moveRecipeFront').onclick = () => moveRecipeToFront(recipe).catch(error => toast(error.message));
    $('favoriteRecipe').onclick = async () => {
    try {
      const updated = { ...recipe, favorite: !recipe.favorite, updatedAt: Date.now() };
      await dbPut('recipes', updated);
      await refreshData();
      inspectRecipe(recipesCache.find(item => item.id === recipe.id));
      toast(updated.favorite ? '已收藏配方' : '已取消收藏');
    } catch (error) { toast(`保存失败：${error.message}`); }
    };
    $('editRecipe').onclick = () => openRecipeEditor(recipe);
    $('importIntoRecipe').onclick = () => { $('imageImportFile').dataset.recipeId = recipe.id; $('imageImportFile').click(); };
    $('deleteRecipe').onclick = () => deleteRecipe(recipe).catch(error => toast(error.message));
  }
  inspector.querySelectorAll('[data-image-id]').forEach(button => bindImageAction(button, Number(button.dataset.imageId)));
  document.querySelectorAll('[data-recipe-id]').forEach(button => button.classList.toggle('active', button.dataset.recipeId === recipe.id));
  if (matchMedia('(max-width:1100px)').matches) {
    const card = document.querySelector(`[data-recipe-id="${CSS.escape(String(recipe.id))}"]`);
    if (card) (card.closest('.folder-item') || card.closest('.recipe-tile')).after(inspector);
  } else {
    restoreRecipeInspectorHome();
  }
}

async function moveRecipeToFront(recipe) {
  const ranks = recipesCache.filter(item => item.id !== recipe.id).map(manualLibraryRank);
  await dbPut('recipes', { ...recipe, manualOrder: (ranks.length ? Math.min(...ranks) : 0) - 1, updatedAt: Date.now() });
  $('gallerySort').value = 'manual';
  saveSettings();
  await refreshData();
  inspectRecipe(recipesCache.find(item => item.id === recipe.id));
  toast('已切换为手动顺序，并把这份配方移到最前');
}

function bindImageAction(button, id) {
  let timer = 0;
  const open = () => openImageDialog(artworksCache.find(item => item.id === id));
  workspaceExport?.markImage(button);
  button.onclick = () => workspaceExport ? workspaceExport.toggleImage(id) : artworkSelectionMode ? toggleArtworkSelection(id) : open();
  button.oncontextmenu = event => { event.preventDefault(); open(); };
  button.onpointerdown = event => {
    if (event.pointerType === 'mouse' || artworkSelectionMode || workspaceExport) return;
    timer = window.setTimeout(open, 520);
  };
  ['pointerup', 'pointercancel', 'pointermove'].forEach(name => button.addEventListener(name, () => clearTimeout(timer)));
}

function deleteRecipe(recipe) { return deleteRecipes([recipe]); }

async function deleteRecipes(records) {
  if (!records.length) return;
  const ids = new Set(records.map(recipe => recipe.id));
  const count = artworksCache.filter(item => ids.has(item.recipeId)).length;
  const label = ids.size === 1 ? `配方“${records[0].name}”` : `所选的 ${ids.size} 份配方`;
  if (!confirm(`删除${label}？其中 ${count} 张图片会解除配方关联，图片保留在图库中。`)) return;
  await deleteGalleryRecipe([...ids]);
  if (ids.has($('recipeSelect').value)) {
    $('recipeSelect').value = '';
    updateActiveRecipeLabel();
    saveSettings();
  }
  authorSelections.recipes.active = false;
  authorSelections.recipes.ids.clear();
  collapseRecipeInspector();
  await refreshData();
  toast(`已删除 ${ids.size} 份配方，图片已保留`);
}

function inferredArtworkCharacterIds(item = {}, people = characters()) {
  // Only legacy records without explicit links use prompt matching. Backup IDs stay exact.
  if (Array.isArray(item.characterIds) || item.characterId) return artworkCharacterIds(item);
  const prompt = String(item.characterPrompt || '');
  return people.filter(character => {
    const savedPrompt = characterPrompt(character);
    return savedPrompt && prompt.includes(savedPrompt);
  }).map(character => character.id);
}

function artworkCharacterNames(item) {
  const savedNames = Array.isArray(item.characterNames) ? item.characterNames : (item.characterName ? [item.characterName] : []);
  if (savedNames.length) return [...new Set(savedNames.filter(Boolean))];
  return inferredArtworkCharacterIds(item).map(id => characters().find(character => character.id === id)?.name).filter(Boolean);
}

async function deleteLibraryTag(tag) {
  const affected = artworksCache.filter(item => (item.tags || []).includes(tag));
  if (!affected.length) return;
  if (!confirm(`删除图片标签“${tag}”？\n\n它会从 ${affected.length} 张图片中移除，但不会删除图片。`)) return;
  const updated = await changeGalleryArtworks(affected.map(item => item.id), item => ({ tags: (item.tags || []).filter(value => value !== tag) }));
  await refreshData();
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
      card.classList.toggle('selected', selectedArtworkIds.has(String(item.id)));
      card.dataset.libraryImage = item.id;
      card.setAttribute('aria-label', (artworkSelectionMode ? '选择' : '查看') + title);
      card.title = title;
      card.innerHTML = selectionMark(item) + (item.favorite ? '<span class="library-favorite-mark" aria-label="已收藏">' + icon('star') + '</span>' : '') + '<img decoding="async">';
      const img = card.querySelector('img');
      img.alt = title;
      img.dataset.artOriginal = item.id;
      workspaceExport?.markImage(card);
      card.onclick = () => workspaceExport ? workspaceExport.toggleImage(item.id) : artworkSelectionMode ? toggleArtworkSelection(item.id) : openImageDialog(item);
      if (folderMode) {
        const wrapper = document.createElement('div');
        wrapper.className = 'folder-item';
        const move = quietTool('folder-input', '移动到文件夹');
        move.dataset.folderMove = item.id;
        move.onclick = () => openCollectionMove('artworks', item.id);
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
  const characterFacets = query ? galleryCharacterIndex(artworksCache, characters()) : null;
  renderGalleryFacets(filterList);
  let images = artworksCache.filter(item => matchesGalleryFacets(item)).filter(item => !query || [
    artworkSearchText(item), ...characterFacets.get(item).map(([, name]) => name), ...(item.characterNames || []), item.characterName
  ].join(' ').toLowerCase().includes(query));
  if ($('librarySort').value === 'oldest') images = [...images].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  else images = [...images].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (workspaceExport) images = images.filter(item => workspaceExport.includes('artworks', item));
  filteredLibraryImages = images;
  $('libraryCount').textContent = `${images.length} 张`;
  $('librarySelectBtn').textContent = artworkSelectionMode ? '退出多选' : '多选';
  $('librarySelectBtn').onclick = () => setArtworkSelectionMode(!artworkSelectionMode);
  $('libraryBatchBar').innerHTML = batchBarHTML(images.map(item => item.id));
  bindBatchBar($('libraryBatchBar'), images.map(item => item.id));
  imageGrid.classList.toggle('single-row', images.length > 0 && images.length <= 3);
  if (!orderedCollections('artworks').length) {
    imageGrid.classList.remove('folder-mode');
    if (images.length) appendLibraryPages(imageGrid, images, false);
    else imageGrid.innerHTML = '<div class="empty"><div><b>没有符合条件的图片</b><span>可以取消筛选条件，或换个关键词搜索。</span></div></div>';
  } else groupRenderedLibrary('artworks', images, imageGrid, '.library-image');
  imageGrid.classList.toggle('selection-mode', artworkSelectionMode);
  const results = $('libraryResults');
  results.hidden = false;
  restoreLibraryResultsHome();
}

// Read returned values from the original image. Never replace the archived request.
const returnedImageMetadataCache = new WeakMap();
let returnedImageDetailsToken = null;
function reportedImageValues(metadata) {
  const raw = flattenImageMetadata(metadata.text || {}), result = {};
  const negative = [raw.v4_negative_prompt?.caption?.base_caption, raw.uc, raw.negative_prompt, raw.negativePrompt, raw.Negative, metadata.text?.Negative].find(value => typeof value === 'string');
  if (negative !== undefined) result.negativePrompt = negative;
  for (const key of ['steps', 'scale', 'seed']) {
    const value = raw[key] ?? (key === 'scale' ? raw.cfg_scale : undefined);
    if (value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value))) result[key] = Number(value);
  }
  if (typeof raw.sampler === 'string' && raw.sampler) result.sampler = raw.sampler;
  const noise = raw.noise_schedule ?? raw.noiseSchedule;
  if (typeof noise === 'string' && noise) result.noiseSchedule = noise;
  const variety = readVarietyPlus(raw);
  if (variety !== undefined) result.varietyPlus = variety;
  return result;
}
function returnedImageValues(blob) {
  if (!returnedImageMetadataCache.has(blob)) returnedImageMetadataCache.set(blob, (async () => {
    if (blob.type === 'image/jpeg' || blob.type === 'image/webp') return reportedImageValues(await readImageMetadata(blob));
    // Ordinary PNG text can be read without decoding all the pixels.
    try {
      const values = reportedImageValues(await parsePNG(blob));
      if ('negativePrompt' in values) return values;
    } catch { /* Fall through to the shared metadata reader. */ }
    return reportedImageValues(await readImageMetadata(blob));
  })());
  return returnedImageMetadataCache.get(blob);
}
function stepDifference(item, values) {
  return !item.imported && item.steps && values.steps && Number(item.steps) !== values.steps
    ? `请求 ${item.steps} 步，原图记录 ${values.steps} 步` : '';
}

async function showReturnedImageValues(item) {
  const host = $('imageReturnedRecord'), token = Symbol();
  returnedImageDetailsToken = token;
  host.innerHTML = '<header><b>图片记录的负面词与参数</b></header><p role="status">正在读取原图记录……</p>';
  try {
    const values = await returnedImageValues(item.blob);
    if (returnedImageDetailsToken !== token || currentImage !== item || !$('imageDialog').open) return;
    const mismatch = stepDifference(item, values);
    if (mismatch) {
      const step = $('imageParameterStrip').querySelector('[data-steps]');
      if (step) { step.textContent = mismatch; step.classList.add('step-mismatch'); }
    }
    const hasNegative = Object.hasOwn(values, 'negativePrompt');
    const comparable = value => String(value || '').trim().replace(/\s+/g, ' ');
    const same = hasNegative && comparable(values.negativePrompt) === comparable(item.negativePrompt);
    const note = !hasNegative ? '原图没有可读取的负面词记录，无法核实。' : same ? '原图记录与档案保存的负面词一致。' : '原图记录与档案保存的负面词不同；原填写内容已保留。';
    const params = [
      'steps' in values ? '原图记录 ' + values.steps + ' Steps' : '', 'scale' in values ? 'Guidance ' + values.scale : '',
      values.sampler ? samplerName(values.sampler) : '', values.noiseSchedule ? `噪声调度 ${noiseScheduleName(values.noiseSchedule)}` : '',
      'seed' in values ? 'Seed ' + values.seed : '',
      'varietyPlus' in values ? 'Variety+ ' + (values.varietyPlus ? '开启' : '关闭') : ''
    ].filter(Boolean);
    host.innerHTML = '<header><b>图片记录的负面词</b><button class="copy-btn" type="button" data-returned-negative-copy aria-label="复制图片记录的负面词" ' + (hasNegative && values.negativePrompt ? '' : 'disabled') + '>' + icon('copy') + '</button></header>'
      + '<p class="returned-record-note" role="status">' + note + '</p>'
      + (hasNegative ? '<p data-returned-negative>' + escapeHTML(values.negativePrompt || '（空）') + '</p>' : '')
      + (params.length ? '<div class="image-parameter-strip" aria-label="图片记录的参数">' + params.map(value => '<span class="chip">' + escapeHTML(value) + '</span>').join('') + '</div>' : '<p class="returned-record-note">原图没有可读取的生成参数。</p>');
    host.querySelector('[data-returned-negative-copy]').onclick = event => copyText(values.negativePrompt || '', event.currentTarget);
  } catch {
    if (returnedImageDetailsToken === token && currentImage === item && $('imageDialog').open) host.innerHTML = '<header><b>图片记录的负面词与参数</b></header><p role="status">无法读取原图中的生成记录；档案内容保留原样。</p>';
  }
}

let imageOpenRequest = 0;
async function openImageDialog(item) {
  if (!item) return;
  const request = ++imageOpenRequest;
  const dialog = $('imageDialog');
  if (!item.blob) {
    dialog.setAttribute('aria-busy', 'true');
    $('imageDialogTitle').textContent = item.title || '图片记录';
    $('imageDialogOrder').textContent = '';
    $('imageDialogMeta').textContent = '正在读取原图…';
    showDialog(dialog.id);
    try {
      item = await dbGet('artworks', item.id);
      if (!item?.blob) throw new Error('图片已被删除');
    } catch (error) {
      if (request === imageOpenRequest && dialog.open) { closeDialog(dialog.id); toast(error.message); }
      return;
    }
    if (request !== imageOpenRequest || !dialog.open) return;
  }
  dialog.removeAttribute('aria-busy');
  currentImage = item;
  const recipe = recipesCache.find(value => value.id === item.recipeId);
  $('imageDialogTitle').textContent = item.title || '图片记录';
  $('imageDialogMeta').textContent = `${recipe?.name || '未关联配方'} · ${recordTimeText(item, item.imported ? '导入时间' : '生成时间')}`;
  if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
  imagePreviewUrl = URL.createObjectURL(item.blob);
  $('imageDialogPreview').src = imagePreviewUrl;
  $('imageTags').value = (Array.isArray(item.tags) ? item.tags : splitTags(item.tags)).join(', ');
  // Bind the current artwork before rendering optional metadata and prompt controls.
  bindImageActions(item, recipe);
  try {
    renderImageDetails(item);
  } catch (error) {
    // Never leave the previous artwork's prompt text or copy handlers on screen.
    $('imageDialogOrder').textContent = '';
    $('imageParameterStrip').textContent = '';
    $('imagePromptDetails').textContent = '部分图片资料无法显示，仍可下载原图。';
    console.warn('图片详情显示失败', error);
  }
  showDialog('imageDialog');
  void showReturnedImageValues(item);
}

function renderImageDetails(item) {
  const order = promptOrder.forArtwork(item);
  const orderLabel = order && !promptOrder.valid(item.promptOrder) ? '当时词序（还原）' : '当时词序';
  $('imageDialogOrder').textContent = `${orderLabel} · ${order ? promptOrder.describe(order) : '未记录'}`;
  const people = artworkCharacterNames(item);
  const recorded = item.imported && item.rawMetadata?.parsed
    ? reportedImageValues({ text: { metadata: item.rawMetadata.parsed } }) : item;
  const noiseSchedule = recorded.noiseSchedule || item.noiseSchedule;
  const stepLabel = recorded.steps ? `${item.imported ? '原图记录' : '请求'} ${recorded.steps} Steps` : '';
  $('imageParameterStrip').innerHTML = [
    ...people.map(name => `人物：${name}`), shortModel(item.model || '未知模型'), item.size || '未知尺寸',
    stepLabel, recorded.sampler ? samplerName(recorded.sampler) : '',
    noiseSchedule ? `噪声调度 ${noiseScheduleName(noiseSchedule)}` : '',
    recorded.scale !== undefined && recorded.scale !== '' ? `Guidance ${recorded.scale}` : '',
    typeof item.varietyPlus === 'boolean' ? `Variety+ ${item.varietyPlus ? '开启' : '关闭'}` : ''
  ].filter(Boolean).map(value => `<span class="chip"${value === stepLabel ? ' data-steps' : ''}>${escapeHTML(value)}</span>`).join('');
  const promptRows = [
    ['画面描述', item.imported && item.scenePrompt === item.sourcePrompt ? '' : item.scenePrompt],
    ['人物提示词', item.characterPrompt || imageCharacterCaptions(item.rawMetadata?.parsed).positive.map(caption => caption.char_caption).filter(Boolean).join(', ')],
    ['画师串', item.artistPrompt], ['正面提示词', item.positivePrompt], ['负面提示词', item.negativePrompt],
    ['服装', item.clothingPrompt], ...(item.sourcePrompt ? [['原图完整正向词', item.sourcePrompt]] : [])
  ];
  $('imagePromptDetails').innerHTML = promptRows.map(([label, value], index) => `<section class="image-prompt-row"><header><b>${label}${index === 4 ? (item.imported === false ? '（当时填写）' : '（档案保存）') : ''}</b><button type="button" class="copy-btn" data-image-prompt-copy="${index}" aria-label="复制${label}" ${value ? '' : 'disabled'}>${icon('copy')}</button></header><p>${escapeHTML(value || '—')}</p></section>`).join('');
  $('imagePromptDetails').querySelectorAll('[data-image-prompt-copy]').forEach(button => button.onclick = () => copyText(promptRows[Number(button.dataset.imagePromptCopy)][1] || '', button));
}

function bindImageActions(item, recipe) {
  $('imageSetCover').disabled = !recipe;
  $('imageMove').onclick = () => { batchMoveActive = false; $('moveRecipeSelect').value = item.recipeId || ''; showDialog('moveDialog'); };
  $('saveImageTags').onclick = async () => {
    try {
    const tags = splitTags($('imageTags').value);
    const [updated] = await changeGalleryArtworks([item.id], () => ({ tags }));
    if (!updated) throw new Error('图片已删除');
    Object.assign(item, updated);
    await refreshData();
    toast('图片标签已保存，现在可以用它搜索');
    } catch (error) { toast(`保存失败：${error.message}`); }
  };
  $('imageSetCover').onclick = async () => {
    try {
    if (!recipe) return;
    await writeGallery((artworks, recipes, onResult) => {
      onResult(artworks.get(item.id), artwork => {
        if (artwork?.recipeId !== recipe.id) throw new Error('图片已移走或删除');
        onResult(recipes.get(recipe.id), current => {
          if (!current) throw new Error('配方已删除');
          recipes.put({ ...current, coverArtworkId: item.id, updatedAt: Date.now() });
        });
      });
    });
    await refreshData();
    inspectRecipe(recipesCache.find(value => value.id === recipe.id));
    toast('已设为配方封面');
    } catch (error) { toast(`保存失败：${error.message}`); }
  };
  const star = $('imageFavorite');
  const syncStar = () => {
    star.setAttribute('aria-pressed', String(Boolean(item.favorite)));
    star.dataset.flatTooltip = item.favorite ? '取消收藏图片' : '收藏图片';
    star.setAttribute('aria-label', star.dataset.flatTooltip);
  };
  syncStar();
  star.onclick = async () => {
    star.disabled = true;
    try {
      const [updated] = await changeGalleryArtworks([item.id], record => ({ favorite: !record.favorite }));
      if (!updated) throw new Error('图片已不存在');
      item.favorite = updated.favorite;
      const cached = artworksCache.find(record => record.id === item.id);
      if (cached) Object.assign(cached, { favorite: updated.favorite, updatedAt: updated.updatedAt });
      if (currentImage === item) syncStar();
      if (galleryFacets.favorite) renderImageLibrary();
      else {
        const card = document.querySelector(`[data-library-image="${item.id}"]`);
        card?.querySelector('.library-favorite-mark')?.remove();
        if (item.favorite) card?.insertAdjacentHTML('afterbegin', '<span class="library-favorite-mark" aria-label="已收藏">' + icon('star') + '</span>');
      }
    } catch (error) { toast(error.message); }
    finally { star.disabled = false; }
  };
  $('imageReuse').onclick = () => {
    try {
      reuseArtwork(item);
      closeDialog('imageDialog');
      switchView('create');
    } catch (error) { toast(`无法带回创作台：${error.message}`); }
  };
  $('imageDownload').onclick = () => downloadArtwork(item);
  $('imageDownloadJpeg').onclick = () => downloadArtworkJpeg(item, $('imageDownloadJpeg'));
  $('imageDelete').onclick = () => deleteArtwork(item).catch(error => toast(error.message));
}

async function moveArtworkRecords(items, targetRecipeId) {
  return changeGalleryArtworks(items.map(item => item.id), null, { targetRecipeId });
}

$('confirmMoveBtn').onclick = async () => {
  try {
  const targetRecipeId = $('moveRecipeSelect').value;
  if (batchMoveActive) {
    const items = selectedArtworks();
    if (!items.length) { toast('请先选择图片'); return; }
    const moved = await moveArtworkRecords(items, targetRecipeId);
    closeDialog('moveDialog');
    batchMoveActive = false;
    artworkSelectionMode = false;
    selectedArtworkIds.clear();
    await refreshData();
    toast(`已移动 ${moved.length} 张图片`);
    return;
  }
  if (!currentImage) return;
  const [moved] = await moveArtworkRecords([currentImage], targetRecipeId);
  closeDialog('moveDialog');
  closeDialog('imageDialog');
  await refreshData();
  toast(moved ? '图片已重新归档' : '图片已删除');
  } catch (error) { toast(`操作失败：${error.message}`); }
};

$('moveDialog').addEventListener('close', () => { batchMoveActive = false; });

$('confirmBatchTags').onclick = async () => {
  try {
  const tags = splitTags($('batchTags').value);
  const items = selectedArtworks();
  if (!tags.length) { toast('请先填写标签'); return; }
  if (!items.length) { toast('请先选择图片'); return; }
  const updated = await changeGalleryArtworks(items.map(item => item.id), item => ({ tags: [...new Set([...(item.tags || []), ...tags])] }));
  closeDialog('batchTagDialog');
  await refreshData();
  toast(`已给 ${updated.length} 张图片添加标签`);
  } catch (error) { toast(`操作失败：${error.message}`); }
};

async function deleteArtwork(item) {
  if (!confirm('删除这张图片及其生成记录？此操作不可恢复。')) return;
  await changeGalleryArtworks([item.id], null, { remove: true });
  closeDialog('imageDialog');
  await refreshData();
  toast('图片记录已删除');
}

function safeFilenamePart(value = 'image') {
  return String(value).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-').slice(0, 80) || 'image';
}

function triggerBlobDownload(blob, filename) {
  const anchor = document.createElement('a');
  const url = URL.createObjectURL(blob);
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function artworkFilename(item, share = false) {
  const name = item.titleFromTags ? safeFilenamePart(item.title) : `NAI_${item.id || Date.now()}_${safeFilenamePart(item.model)}`;
  if (share) return `${name}_分享版.jpg`;
  const extension = item.blob.type === 'image/jpeg' ? 'jpg' : item.blob.type === 'image/webp' ? 'webp' : 'png';
  return `${name}.${extension}`;
}

function downloadArtwork(item) {
  triggerBlobDownload(item.blob, artworkFilename(item));
  toast('开始下载保留元数据的原图');
}

async function reencodeImageAsJpeg(blob, quality = 0.92) {
  if (!(blob instanceof Blob)) throw new Error('图片文件不可用');
  const source = await imageSourceFromBlob(blob);
  const width = source.naturalWidth || source.width;
  const height = source.naturalHeight || source.height;
  if (!width || !height) throw new Error('无法读取图片尺寸');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('当前浏览器不支持图片转换');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
  source.close?.();
  const jpeg = await new Promise((resolve, reject) => canvas.toBlob(result => {
    if (result) resolve(result);
    else reject(new Error('浏览器没有生成 JPG 文件'));
  }, 'image/jpeg', quality));
  return jpeg;
}

async function downloadArtworkJpeg(item, button) {
  if (!item?.blob) { toast('这里还没有可下载的图片'); return; }
  if (button) button.disabled = true;
  try {
    const jpeg = await reencodeImageAsJpeg(item.blob);
    triggerBlobDownload(jpeg, artworkFilename(item, true));
    toast('JPG 分享版已下载，不含提示词元数据');
  } catch (error) {
    toast(`JPG 转换失败：${error.message}`);
  } finally {
    if (button) button.disabled = false;
  }
}

async function batchDownloadArtworkJpegs() {
  if (batchShareDownloading) return;
  const items = selectedArtworks();
  if (!items.length) { toast('请先选择图片'); return; }
  batchShareDownloading = true;
  document.querySelectorAll('[data-batch-share]').forEach(button => { button.disabled = true; });
  let count = 0;
  try {
    toast(`正在准备 ${items.length} 张 JPG 分享图`);
    for (const item of items) {
      const original = await dbGet('artworks', item.id);
      if (!original?.blob) throw new Error('所选图片已被删除');
      const jpeg = await reencodeImageAsJpeg(original.blob);
      triggerBlobDownload(jpeg, artworkFilename(original, true));
      count++;
    }
    toast(`已发起 ${count} 张 JPG 分享图下载；如被拦截，请允许多文件下载`);
  } catch (error) {
    toast(`已发起 ${count} 张下载，其余未完成：${error.message}`);
  } finally {
    batchShareDownloading = false;
    document.querySelectorAll('[data-batch-share]').forEach(button => { button.disabled = false; });
  }
}

function reuseArtwork(item) {
  characterNegativeSuffix = '';
  resetSeedForSource(item, false);
  trackedWordSources = structuredClone(Array.isArray(item.wordSources) ? item.wordSources : inferredWordSources(item));
  if ($('enableVibe').checked) restoreVibeSelection(item.vibes || [], item.model);
  const raw = item.sourcePrompt || '';
  const captions = item.characterCaptions || imageCharacterCaptions(item.rawMetadata?.parsed);
  for (const key of ['scenePrompt', 'clothingPrompt', 'characterPrompt', 'artistPrompt', 'positivePrompt', 'negativePrompt']) {
    $(key).value = item[key] || '';
  }
  if (item.imported && raw && item.scenePrompt === raw) $('scenePrompt').value = '';
  if (captions.positive.length) $('characterPrompt').value = captions.positive.map(caption => caption.char_caption).filter(Boolean).join(', ');
  if (item.imported && raw && item.artistPrompt === undefined && item.positivePrompt === undefined) $('positivePrompt').value = raw;
  const split = extractArtistPrompt(raw);
  const originalSplit = raw && $('artistPrompt').value === split.artist && $('positivePrompt').value === split.remaining;
  const separate = captions.positive.length > 0;
  const restoredOrder = promptOrder.restore(promptOrder.forArtwork(item));
  reusedImagePrompt = {
    raw: (originalSplit ? raw : item.baseCaption) || '',
    parts: JSON.stringify(orderedPromptParts(separate)),
    characterText: $('characterPrompt').value, captions
  };
  const params = item.imported && item.rawMetadata?.parsed
    ? { model: item.model, size: item.size, ...reportedImageValues({ text: { metadata: item.rawMetadata.parsed } }) } : item;
  ['model', 'size', 'steps', 'scale', 'sampler', 'noiseSchedule'].forEach(key => {
    const value = params[key], field = $(key);
    if (value === undefined || value === null || value === '') return;
    if (field.options && !Array.from(field.options).some(option => option.value === String(value))) return;
    const previous = field.value;
    field.value = value;
    if (!field.value || !field.checkValidity()) field.value = previous;
    else if (key === 'steps') manualSteps = null;
  });
  if (typeof item.baseNegativePrompt === 'string') $('negativePrompt').value = item.baseNegativePrompt;
  $('tags').value = (Array.isArray(item.tags) ? item.tags : splitTags(item.tags)).join(', ');
  setSelectedCharacterIds(inferredArtworkCharacterIds(item));
  $('transparentBg').checked = Boolean(item.transparentBg);
  $('varietyPlus').checked = item.varietyPlus === true;
  $('recipeSelect').value = item.recipeId || '';
  updateActiveRecipeLabel();
  updateModelUI();
  saveSettings();
  if (restoredOrder) toast('图片配方已带回创作台');
}

const pickerCharacterSelection = new Set();

function updatePickerCharacterCount() {
  const count = pickerCharacterSelection.size;
  $('pickerSelectedCount').textContent = `已选 ${count} 人`;
  $('replaceCharactersBtn').disabled = $('appendCharactersBtn').disabled = !count;
}

function renderPickerList() {
  updateSortIcon($('pickerSort'));
  const query = $('pickerSearch').value.trim().toLowerCase();
  const list = sortPickerItems(pickerItems.filter(item => !query || item.search.includes(query)));
  if (!$('pickerMultiActions').hidden) {
    $('pickerList').innerHTML = list.map(item => `<label class="picker-check"><input type="checkbox" value="${escapeHTML(item.id)}" ${pickerCharacterSelection.has(item.id) ? 'checked' : ''}><span><b>${escapeHTML(item.name)}</b><span>${escapeHTML(item.source)} · ${escapeHTML(item.value)}</span></span></label>`).join('') || '<div class="empty">没有匹配的人物</div>';
    $('pickerList').querySelectorAll('input').forEach(input => input.onchange = () => {
      if (input.checked) pickerCharacterSelection.add(input.value);
      else pickerCharacterSelection.delete(input.value);
      updatePickerCharacterCount();
    });
    updatePickerCharacterCount();
    return;
  }
  $('pickerList').innerHTML = list.length ? list.map(item => `<div class="picker-item"><div><b>${escapeHTML(item.name)}</b><span>${escapeHTML(item.source)} · ${escapeHTML(item.value)}</span>${item.favorite ? '<span class="picker-badge">已收藏</span>' : ''}</div><div class="picker-actions"><button class="secondary" data-picker-mode="replace" data-picker-id="${escapeHTML(item.id)}" type="button">替换</button><button class="secondary" data-picker-mode="append" data-picker-id="${escapeHTML(item.id)}" type="button">追加</button></div></div>`).join('') : '<div class="empty"><div><b>没有匹配的内容</b><span>可以搜索名称、正文、分类、标签、备注或来源。</span></div></div>';
  $('pickerList').querySelectorAll('[data-picker-id]').forEach(button => button.onclick = () => {
    const item = pickerItems.find(value => value.id === button.dataset.pickerId);
    if (!item) return;
    if (pickerKind === 'character') {
      applyPickedCharacters([item.id], button.dataset.pickerMode);
      return;
    }
    recordLibraryUse(item.libraryType, item.recordId);
    const target = $(pickerTargetId);
    const previous = pickerTargetId === 'negativePrompt' ? baseNegativePrompt() : target.value.trim();
    if (pickerTargetId === 'negativePrompt') characterNegativeSuffix = '';
    target.value = button.dataset.pickerMode === 'append' && previous ? `${previous}, ${item.value}` : item.value;
    trackWordSource(item.libraryType === 'words' ? words().find(word => String(word.id) === String(item.recordId)) : null, pickerTargetId, item.value, button.dataset.pickerMode === 'append');
    if (pickerTargetId === 'artistPrompt') syncArtistRecipe(item.libraryType === 'recipes' ? item.recordId : '');
    if (pickerKind === 'scene') setAutoSceneTag(item.name);
    if (WORD_PROMPT_FIELDS.includes(pickerTargetId)) {
      const source = item.libraryType === 'recipes'
        ? recipesCache.find(record => String(record.id) === String(item.recordId))
        : words().find(record => String(record.id) === String(item.recordId));
      resetSeedForSource(source);
    }
    saveSettings();
    closeDialog('pickerDialog');
    toast(button.dataset.pickerMode === 'append' ? '已追加到输入框' : '已替换输入框内容');
  });
}

function applyPickedCharacters(ids, mode) {
  const target = $('characterPrompt');
  const append = mode === 'append';
  const existing = append ? selectedPromptCharacters().map(character => character.id) : [];
  const added = ids.filter(id => !existing.includes(id));
  if (!added.length) return toast('所选人物已在使用中');
  const people = characters();
  const prompts = added.map(id => characterPrompt(people.find(person => person.id === id)));
  if (prompts.some(prompt => !prompt)) return toast('人物资料已变化，请重新打开人物选择');
  recordLibraryUse('characters', added);
  reusedImagePrompt = null;
  target.value = [append ? target.value.trim() : '', ...prompts].filter(Boolean).join(', ');
  setSelectedCharacterIds([...existing, ...added]);
  resetSeedForSource();
  saveSettings();
  closeDialog('pickerDialog');
  toast(`已${append ? '追加' : '替换'} ${added.length} 个人物`);
  return true;
}

function setPickerMulti(active) {
  pickerCharacterSelection.clear();
  $('pickerMultiActions').hidden = !active;
  const multi = $('pickerMultiSelectBtn');
  multi.setAttribute('aria-pressed', String(active));
  multi.dataset.flatTooltip = active ? '退出多选' : '多选人物';
  multi.setAttribute('aria-label', multi.dataset.flatTooltip);
  renderPickerList();
}

$('replaceCharactersBtn').onclick = () => applyPickedCharacters([...pickerCharacterSelection], 'replace');
$('appendCharactersBtn').onclick = () => applyPickedCharacters([...pickerCharacterSelection], 'append');

function rememberPickerView() {
  const state = {
    search: $('pickerSearch').value,
    scrollTop: $('pickerList').scrollTop,
    dialogScrollTop: $('pickerDialog').scrollTop
  };
  pickerViewStates[pickerKind] = state;
  try { localStorage.setItem(`nai_picker_view_${pickerKind}`, JSON.stringify(state)); } catch { /* Browsing can continue without persistent preferences. */ }
}
$('pickerDialog').addEventListener('cancel', rememberPickerView);

function openPicker(kind, targetId = `${kind}Prompt`) {
  if ($('pickerDialog').open) rememberPickerView();
  if (!pickerViewStates[kind]) {
    try { pickerViewStates[kind] = JSON.parse(localStorage.getItem(`nai_picker_view_${kind}`)); } catch { /* Ignore invalid browsing preferences. */ }
  }
  const viewState = pickerViewStates[kind] || {};
  pickerKind = kind;
  $('pickerSort').value = localStorage.getItem(`nai_picker_sort_${kind}`) || 'favorite';
  pickerTargetId = targetId;
  $('pickerSearch').value = typeof viewState.search === 'string' ? viewState.search : '';
  const fieldName = { scene: '画面描述词', clothing: '服装', character: '人物提示词', artist: '画师串', positive: '正面词', negative: '负面词' }[kind];
  $('pickerTitle').textContent = `选择${fieldName}`;
  $('pickerHelp').textContent = '“替换”会清空当前字段，“追加”会接在后面。';
  if (kind === 'character') {
    const active = new Set(selectedPromptCharacters().map(character => character.id));
    pickerItems = characters().filter(character => characterPrompt(character)).map(character => ({
      ...pickerRecordInfo(character, 'characters'), source: active.has(character.id) ? '当前使用' : '人物',
      id: character.id, name: character.name, value: characterPrompt(character), favorite: Boolean(character.favorite),
      search: searchableText(character.name, characterPrompt(character), character.tags, character.note, character.sourceUrl)
    })).sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name, 'zh-CN'));
  } else {
    const recipeItems = kind === 'scene' ? [] : recipesCache.map(recipe => ({
      ...pickerRecordInfo(recipe, 'recipes'),
      id: `recipe-${recipe.id}`, name: recipe.name, source: '配方档案', value: recipe[`${kind}Prompt`] || '', favorite: Boolean(recipe.favorite),
      search: searchableText(recipe.name, recipe[`${kind}Prompt`], recipe.tags, recipe.author, recipe.note, recipe.sourceUrl)
    }));
    const wordItems = words().flatMap(word => {
      const value = word.kind === kind ? word.content || '' : word.kind === 'bundle' ? bundleData(word)[`${kind}Prompt`] || '' : '';
      if (!value) return [];
      return [{ ...pickerRecordInfo(word, 'words'), id: `${word.kind}-${word.id}`, name: word.name, source: word.kind === 'bundle' ? '整套配方' : '散词库', value, favorite: Boolean(word.favorite), search: searchableText(word.name, value, word.category, word.tags, word.author, word.note, word.sourceUrl) }];
    });
    pickerItems = [...recipeItems, ...wordItems].filter(item => item.value).sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name, 'zh-CN'));
  }
  $('pickerMultiSelectBtn').hidden = kind !== 'character';
  setPickerMulti(false);
  showDialog('pickerDialog');
  requestAnimationFrame(() => {
    if (pickerKind !== kind || !$('pickerDialog').open) return;
    $('pickerDialog').querySelector('[data-close-dialog]').focus({ preventScroll: true });
    $('pickerList').scrollTop = Number.isFinite(viewState.scrollTop) ? viewState.scrollTop : 0;
    $('pickerDialog').scrollTop = Number.isFinite(viewState.dialogScrollTop) ? viewState.dialogScrollTop : 0;
  });
}

$('pickerSearch').addEventListener('input', renderPickerList);

document.querySelectorAll('[data-pick]').forEach(button => button.onclick = () => openPicker(button.dataset.pick));
document.querySelectorAll('[data-recipe-pick]').forEach(button => button.onclick = () => openPicker(button.dataset.recipePick, `recipe${button.dataset.recipePick[0].toUpperCase()}${button.dataset.recipePick.slice(1)}`));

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
    return `<article class="word-row${authorSelections.words.active ? ' word-selection-mode' : ''}${authorSelections.words.active && authorSelections.words.ids.has(String(word.id)) ? ' selected' : ''}${expandedWordId === String(word.id) ? ' expanded' : ''}">${authorSelections.words.active ? `<label class="word-bulk-select"><input type="checkbox" data-word-select="${escapeHTML(word.id)}" aria-label="选择${escapeHTML(word.name)}" ${authorSelections.words.ids.has(String(word.id)) ? 'checked' : ''}></label>` : ''}<button class="word-mobile-summary" data-word-expand="${escapeHTML(word.id)}" type="button" ${authorSelections.words.active ? `aria-pressed="${authorSelections.words.ids.has(String(word.id))}"` : `aria-expanded="${expandedWordId === String(word.id)}"`}><span><b>${escapeHTML(word.name)}</b> · ${kindName(word.kind)}</span><span>${authorSelections.words.active ? (authorSelections.words.ids.has(String(word.id)) ? '已选择' : '未选择') : expandedWordId === String(word.id) ? '收起' : '展开'}</span></button><div class="word-row-details"><div class="word-kind"><span class="kind-dot ${word.kind}"></span>${kindName(word.kind)}</div><div class="word-content">${inGallery ? extraCardTags(word) : `<b>${escapeHTML(word.name)}</b>`}${summary}${provenance}</div><div class="word-actions">${recordTimeButton(word)}${copyActions}<button type="button" class="icon-btn" data-word-front="${escapeHTML(word.id)}" aria-label="移到最前">${icon('arrow-up-to-line')}</button><button class="icon-btn${word.favorite ? ' favorite-active' : ''}" data-word-favorite="${escapeHTML(word.id)}" type="button" aria-label="${word.favorite ? '取消收藏' : '收藏'}${escapeHTML(word.name)}" aria-pressed="${Boolean(word.favorite)}">${icon('star')}</button>${inGallery ? '' : `<button class="secondary" data-word-use="${escapeHTML(word.id)}" type="button" style="padding:7px 10px">使用</button>`}<button class="secondary" data-word-edit="${escapeHTML(word.id)}" type="button" style="padding:7px 10px">修改</button><button class="icon-btn" data-word-del="${escapeHTML(word.id)}" type="button" aria-label="删除${escapeHTML(word.name)}">${icon('trash')}</button></div></div></article>`;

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
$('wordTabs').onclick = event => {
  const button = event.target.closest('[data-kind]');
  if (!button || button.getAttribute('aria-pressed') === 'true') return;
  for (const tab of $('wordTabs').children) tab.setAttribute('aria-pressed', String(tab === button));
  const people = button.dataset.kind === 'character';
  $('characterPanel').hidden = !people;
  $('wordPanel').hidden = people;
  if (people) return;
  wordKindFilter = button.dataset.kind;
  expandedWordId = '';
  renderWords();
};

for (const [id, render] of [['wordSort', renderWords], ['characterSort', renderCharacters]]) {
  const sort = $(id);
  sort.innerHTML = $('gallerySort').innerHTML;
  sort.querySelector('[value=recent]').textContent = '最近使用';
  sort.addEventListener('change', render);
}

function renderWords() {
  updateSortIcon($('wordSort'));
  const gallery = wordLibraryFormat() === 'gallery';
  resetWordGalleryInspector();
  $('wordGalleryLayout').classList.toggle('gallery-layout', gallery);
  if (!gallery) {
    wordGalleryArtworks = null;
    wordGallerySourceIndex = null;
    wordGalleryImages.clear();
  }
  const query = $('wordSearch').value.trim().toLowerCase();
  const filter = wordKindFilter;
  const list = sortLibraryRecords(words().filter(word => {
    if (workspaceExport && !workspaceExport.includes('words', word)) return false;
    const bundle = word.kind === 'bundle' ? bundleData(word) : {};
    return (!filter || word.kind === filter) && (!query || [
      word.name, word.content, bundle.artistPrompt, bundle.positivePrompt, bundle.negativePrompt,
      word.category, word.author, word.note, word.sourceUrl, ...(word.tags || [])
    ].join(' ').toLowerCase().includes(query));
  }), $('wordSort').value);
  renderAuthorSelection('words', list.map(word => word.id));
  $('wordList').className = gallery ? 'recipe-grid word-gallery' : 'word-list';
  if (gallery) renderWordGallery(list);
  else $('wordList').innerHTML = list.length ? list.map(word => wordRowHTML(word)).join('') : '<div class="empty"><div><b>散词库还是空的</b><span>保存单独词条，或用结构化表单保存整套配方。</span></div></div>';
  if (typeof groupRenderedLibrary === 'function') groupRenderedLibrary('words', list, $('wordList'), gallery ? '.word-gallery-card' : '.word-row');
  if (gallery) renderWordGalleryInspector(list);
  bindWordActions();
}

function moveLocalRecordToFront(type, id) {
  const person = type === 'character';
  const list = person ? characters() : words();
  const record = list.find(item => item.id === id);
  if (!record) return;
  record.manualOrder = list.reduce((rank, item) => Math.min(rank, manualLibraryRank(item)), 0) - 1;
  record.updatedAt = Date.now();
  try {
    writeLocalLibrary(person ? CHARACTERS_KEY : WORDS_KEY, type, list);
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
  document.querySelectorAll('[data-word-use]').forEach(button => button.onclick = () => useWord(button.dataset.wordUse));
  $('wordList').querySelectorAll('[data-word-select]').forEach(input => input.onchange = () => toggleAuthorSelection('words', input.dataset.wordSelect));
  document.querySelectorAll('[data-word-expand]').forEach(button => button.onclick = () => {
    if (authorSelections.words.active) { toggleAuthorSelection('words', button.dataset.wordExpand); return; }
    expandedWordId = expandedWordId === button.dataset.wordExpand ? '' : button.dataset.wordExpand;
    renderWords();
  });
  document.querySelectorAll('[data-word-favorite]').forEach(button => button.onclick = () => {
    const list = words();
    const word = list.find(item => String(item.id) === button.dataset.wordFavorite);
    if (!word) return;
    word.favorite = !word.favorite;
    word.updatedAt = Date.now();
    saveWords(list);
    toast(word.favorite ? '已收藏词条' : '已取消收藏');
  });
  document.querySelectorAll('[data-word-edit]').forEach(button => button.onclick = () => openWordEditor(button.dataset.wordEdit));
  document.querySelectorAll('[data-word-del]').forEach(button => button.onclick = () => {
    if (!confirm('删除这个词条？')) return;
    saveWords(words().filter(item => item.id !== button.dataset.wordDel));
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

function useWord(id) {
  const word = words().find(item => item.id === id);
  if (!word) return;
  recordLibraryUse('words', word.id);
  if (word.kind === 'bundle') {
    const bundle = bundleData(word);
    if (bundle.negativePrompt !== undefined) characterNegativeSuffix = '';
    ['artistPrompt', 'positivePrompt', 'negativePrompt'].forEach(key => {
      if (bundle[key] !== undefined) { $(key).value = bundle[key]; trackWordSource(word, key, bundle[key]); }
    });
  } else {
    if (word.kind === 'negative') characterNegativeSuffix = '';
    $(`${word.kind}Prompt`).value = word.content || '';
    trackWordSource(word, `${word.kind}Prompt`, word.content || '');
    if (word.kind === 'scene') setAutoSceneTag(word.name);
  }
  if (word.kind === 'artist' || word.kind === 'bundle') syncArtistRecipe();
  resetSeedForSource(word);
  saveSettings();
  toast('已放入创作台');
}

$('apiMode').onchange = () => {
  if ($('apiMode').value === 'official' && (!$('endpoint').value || $('endpoint').value.includes('/v1/'))) {
    $('endpoint').value = 'https://image.novelai.net/ai/generate-image';
  } else if ($('apiMode').value === 'proxy' && $('endpoint').value.includes('image.novelai.net/ai/generate-image')) {
    $('endpoint').value = 'https://你的站点域名/v1/images/generations';
  }
  saveSettings();
};

$('model').addEventListener('change', () => { updateModelUI(); saveSettings(); });
fields.forEach(id => {
  const element = $(id);
  if (!element || id === 'recipeSelect' || id === 'model' || id === 'apiMode') return;
  element.addEventListener('input', saveSettings);
  element.addEventListener('change', saveSettings);
});
$('token').addEventListener('input', () => {
  if ($('rememberToken').checked) localStorage.setItem(TOKEN_KEY, $('token').value);
  updateApiStatus();
});
$('copyAllBtn').onclick = () => copyText(fullPrompt());
$('downloadLatest').onclick = () => toast('开始下载最新图片');
$('downloadLatestJpeg').onclick = () => downloadArtworkJpeg(latestArtwork, $('downloadLatestJpeg'));
$('gallerySearch').addEventListener('input', debounce(renderRecipes));
$('gallerySort').addEventListener('change', renderRecipes);
$('librarySearch').addEventListener('input', debounce(renderImageLibrary));
$('librarySort').addEventListener('change', renderImageLibrary);
$('characterPrompt').addEventListener('input', () => {
  const value = $('characterPrompt').value;
  const remaining = selectedCharacterIds().filter(id => {
    const character = characters().find(item => item.id === id);
    const prompt = character ? characterPrompt(character) : '';
    return prompt && value.includes(prompt);
  });
  if (remaining.length !== selectedCharacterIds().length) setSelectedCharacterIds(remaining);
});

$('testPresetBtn').onclick = () => {
  manualSteps = null;
  reusedImagePrompt = null;
  $('model').value = 'nai-diffusion-5-full';
  $('size').value = '512x768';
  $('steps').value = '28';
  $('scale').value = '7';
  $('sampler').value = 'k_euler_ancestral';
  $('noiseSchedule').value = 'karras';
  $('varietyPlus').checked = false;
  if (!$('scenePrompt').value.trim()) $('scenePrompt').value = '1girl, simple background';
  updateModelUI();
  saveSettings();
  toast('已套用 V5 Full 小尺寸 28 步测试参数');
};
