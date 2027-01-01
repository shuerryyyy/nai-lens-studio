'use strict';

const Generation = (() => {
  let latestUrl = '';
  let latestArtwork = null;

  let generationController = null;
  /* Request construction, response validation and the user-triggered generation flow. */

  function varietySupported(model = '') {
    return /^nai-diffusion-(?:3$|4-)/.test(model);
  }

  function varietySigma(meta) {
    if (!meta.varietyPlus) return 0;
    if (!varietySupported(meta.model)) throw new Error('当前模型不支持 Variety+，请关闭后再生成。');
    const [width, height] = (meta.size || '').split('x').map(Number);
    if (![width, height].every(value => Number.isFinite(value) && value >= 8)) throw new Error('Variety+ 需要有效的图片尺寸。');
    // Match NovelAI's model threshold and latent-area scaling (832 × 1216 baseline).
    return (meta.model.startsWith('nai-diffusion-4-5-') ? 58 : 19) * Math.sqrt(Math.floor(width / 8) * Math.floor(height / 8) / (104 * 152));
  }

  function collectMeta() {
    const recipe = Library.recipes.find(item => item.id === $('recipeSelect').value);
    const isMedium = $('model').value === 'nai-diffusion-5-full-medium';
    const tags = splitTags($('tags').value);
    const roles = SceneRoles.resolve();
    const currentCharacterPrompt = roles.marked ? roles.active.map(row => row.text.trim()).join(', ') : $('characterPrompt').value.trim();
    const linkedCharacters = Workbench.selectedPromptCharacters();
    const baseNegativePrompt = Workbench.syncCharacterNegativePrompt(undefined, linkedCharacters).trim();
    const negativePrompt = $('negativePrompt').value.trim();
    const restored = !roles.marked && Workbench.restoredCaptions(currentCharacterPrompt);
    const characterCaptions = !($('model').value === 'nai-diffusion-3') && restored?.positive?.length ? restored : null;
    return {
      wordSources: Workbench.collectedWordSources(Object.fromEntries(Workbench.WORD_PROMPT_FIELDS.map(field => [field, $(field).value]))),
      ...SceneRoles.snapshot(roles),
      ...(roles.marked ? { sceneExpanded: SceneRoles.expand(roles) } : {}),
      titleFromTags: tags.length > 0,
      title: tags.join(', ') || $('scenePrompt').value.trim().slice(0, 42) || recipe?.name || '未命名镜头',
      scenePrompt: $('scenePrompt').value.trim(), clothingPrompt: $('clothingPrompt').value.trim(), characterPrompt: currentCharacterPrompt,
      characterIds: linkedCharacters.map(character => character.id), characterNames: linkedCharacters.map(character => character.name),
      characterId: linkedCharacters[0]?.id || '', characterName: linkedCharacters[0]?.name || '', artistPrompt: $('artistPrompt').value.trim(),
      positivePrompt: $('positivePrompt').value.trim(), baseNegativePrompt, negativePrompt: isMedium ? '' : negativePrompt,
      fullPrompt: Workbench.fullPrompt(), promptOrder: [...promptOrder.current()], model: $('model').value, size: $('size').value,
      ...(characterCaptions ? { characterCaptions, baseCaption: Workbench.fullPrompt(true) } : {}),
      recipeId: recipe?.id || '', category: recipe?.name || '未分类', tags,
      steps: isMedium ? 14 : Number($('steps').value) || 28, scale: $('scale').value.trim() === '' ? 7 : Number($('scale').value),
      ...(!isMedium ? { cfgRescale: Number($('cfgRescale').value) } : {}),
      ...($('model').value === 'nai-diffusion-3' ? { decrisper: $('decrisper').checked } : {}),
      seed: $('seed').value.trim(), sampler: isMedium ? 'k_euler_ancestral' : $('sampler').value,
      noiseSchedule: $('noiseSchedule').value, transparentBg: !$('transparentBg').disabled && $('transparentBg').checked,
      varietyPlus: varietySupported($('model').value) && $('varietyPlus').checked,
      provider: $('apiMode').value,
      vibes: $('enableVibe').checked && Vibes.vibeSupported($('model').value) ? Vibes.enabledReferences() : []
    };
  }

  function randomSeed() {
    return Math.floor(Math.random() * 4294967295);
  }

  function extraSamplingParams(meta) {
    const fields = {};
    if (meta.cfgRescale > 0 && meta.model !== 'nai-diffusion-5-full-medium') fields.cfg_rescale = meta.cfgRescale;
    if (meta.decrisper && meta.model === 'nai-diffusion-3') fields.dynamic_thresholding = true;
    if (meta.varietyPlus) fields.skip_cfg_above_sigma = varietySigma(meta);
    return fields;
  }

  function naiRequest(meta) {
    const [width, height] = meta.size.split('x').map(Number);
    const seed = meta.seed !== '' && meta.seed != null ? Number(meta.seed) : randomSeed();
    meta.seed = String(seed);
    const isV5 = meta.model.startsWith('nai-diffusion-5-');
    const characters = meta.characterCaptions;
    const input = characters ? meta.baseCaption : meta.fullPrompt;
    const caption = (prompt, items = []) => ({ base_caption: prompt, char_captions: items });
    const negativeCharacters = meta.model === 'nai-diffusion-5-full-medium' ? [] : characters?.negative;
    return {
      input, model: meta.model, action: 'generate',
      parameters: {
        params_version: isV5 ? 4 : 3, width, height, scale: meta.scale, sampler: meta.sampler,
        steps: meta.steps, n_samples: 1, seed, negative_prompt: meta.negativePrompt,
        noise_schedule: meta.noiseSchedule, qualityToggle: true, ucPreset: 0, legacy: false,
        ...extraSamplingParams(meta),
        use_coords: characters?.useCoords === true,
        v4_prompt: { caption: caption(input, characters?.positive), use_coords: characters?.useCoords === true, use_order: characters?.useOrder !== false },
        v4_negative_prompt: { caption: caption(meta.negativePrompt, negativeCharacters), use_coords: false, use_order: false },
        ...(isV5 ? {
          qualityPresetId: 'standard', ucPresetId: 'heavy', add_original_image: false,
          characterPrompts: [], reference_image_multiple: [], reference_information_extracted_multiple: [],
          reference_strength_multiple: []
        } : {}),
        ...(isV5 && meta.transparentBg ? { transparent_background: true } : {}),
        ...Vibes.vibeRequestFields(meta)
      }
    };
  }

  function isYesNaiImagesEndpoint(endpoint) {
    try {
      const url = new URL(endpoint);
      return url.protocol === 'https:' && ['ynai.rinko.ai', 'nai.rinko.ai'].includes(url.hostname)
        && /^\/v1\/images\/generations\/?$/.test(url.pathname);
    } catch { return false; }
  }

  function isAuroraImagesEndpoint(endpoint) {
    try {
      const url = new URL(endpoint);
      return url.protocol === 'https:' && url.hostname === 'love.auroralove.cc'
        && /^\/(?:api\/)?(?:v1\/)?images\/generations\/?$/.test(url.pathname);
    } catch { return false; }
  }

  function proxyRequest(meta, endpoint = $('endpoint').value.trim()) {
    if (meta.seed === '' || meta.seed == null) meta.seed = String(randomSeed());
    if (isYesNaiImagesEndpoint(endpoint)) {
      // YesNAI /docs: NAI settings belong inside nai, not the OpenAI top level.
      const parameters = {
        ...extraSamplingParams(meta),
        ...(meta.transparentBg ? { transparent_background: true } : {}),
        ...Vibes.vibeRequestFields(meta)
      };
      return {
        model: meta.model, prompt: meta.fullPrompt, size: meta.size, n: 1,
        response_format: 'b64_json',
        nai: {
          action: 'generate', steps: meta.steps, scale: meta.scale,
          sampler: meta.sampler, seed: Number(meta.seed),
          negative_prompt: meta.negativePrompt, noise_schedule: meta.noiseSchedule,
          qualityToggle: false, ucPreset: 4,
          ...(Object.keys(parameters).length ? { parameters } : {})
        }
      };
    }
    return {
      model: meta.model, prompt: meta.fullPrompt, negative_prompt: meta.negativePrompt,
      size: meta.size, n: 1, steps: meta.steps, scale: meta.scale,
      sampler: meta.sampler, seed: isAuroraImagesEndpoint(endpoint) ? String(meta.seed) : Number(meta.seed), noise_schedule: meta.noiseSchedule,
      ...extraSamplingParams(meta),
      ...(meta.transparentBg ? { transparent_background: true } : {}),
      ...Vibes.vibeRequestFields(meta)
    };
  }

  async function b64Blob(base64) {
    if (typeof base64 !== 'string' || base64.length > MAX_IMAGE_BYTES * 1.4) throw new Error('图片数据无效或超过 64 MB 限制');
    const mime = /^data:(image\/(?:png|jpeg|webp));base64,/i.exec(base64)?.[1].toLowerCase() || 'image/png';
    const clean = base64.replace(/^data:[^;]+;base64,/, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type: mime });
  }

  async function parseImageResponse(response, mode, adapter = null) {
    if (!response.ok) throw new Error(explainHttpError(response.status));
    if (adapter) {
      if (adapter.response.format === 'json') {
        const raw = new TextDecoder().decode(await readLimitedResponse(response, MAX_IMAGE_BYTES * 1.4));
        let data;
        try { data = JSON.parse(raw); }
        catch { throw new Error('适配文件要求JSON返回，但接口返回的内容无法解析；请核对返回格式，保留服务商记录，避免重复生图。'); }
        const value = NaiAdapters.imageValue(adapter,data);
        if (adapter.response.encoding === 'base64' || /^data:image\/(?:png|jpeg|webp);base64,/i.test(value)) return validateGeneratedImage(await b64Blob(value));
        return downloadGeneratedImage(value);
      }
      if (adapter.response.format === 'image') return validateGeneratedImage(new Blob([await readLimitedResponse(response)]));
      if (typeof JSZip === 'undefined') throw new Error('ZIP解析组件未加载');
      const zip = await JSZip.loadAsync(await readLimitedResponse(response));
      const entry = Object.values(zip.files).find(item => !item.dir && /\.(?:png|jpe?g|webp)$/i.test(item.name));
      if (!entry) throw new Error('ZIP中没有可读取的PNG、JPEG或WebP图片');
      if (entry._data?.uncompressedSize > MAX_IMAGE_BYTES) throw new Error('图片超过64 MB限制');
      return validateGeneratedImage(await entry.async('blob'));
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('json')) {
      const data = JSON.parse(new TextDecoder().decode(await readLimitedResponse(response, MAX_IMAGE_BYTES * 1.4)));
      const item = data?.images?.[0] || data?.data?.[0] || data;
      if (item?.b64_json || (mode === 'official' && item?.image)) return validateGeneratedImage(await b64Blob(item.b64_json || item.image));
      if (item?.url) return downloadGeneratedImage(item.url);
      throw new Error(data?.message || data?.error?.message || '返回中没有图片数据');
    }
    if (contentType.includes('zip') || (mode === 'official' && !contentType.startsWith('image/'))) {
      if (typeof JSZip === 'undefined') throw new Error('ZIP 解析组件未加载');
      try {
        const zip = await JSZip.loadAsync(await readLimitedResponse(response));
        const name = Object.keys(zip.files).find(fileName => /\.(png|webp)$/i.test(fileName));
        if (!name) throw new Error('压缩包中没有图片');
        const entry = zip.files[name];
        if (entry._data?.uncompressedSize > MAX_IMAGE_BYTES) throw new Error('图片超过 64 MB 限制');
        return validateGeneratedImage(await entry.async('blob'));
      } catch (error) {
        if (error.message.includes('图片')) throw error;
        throw new Error('无法解析 NovelAI 返回的图片包');
      }
    }
    if (contentType.includes('text/event-stream') || contentType.includes('text/plain')) {
      const raw = new TextDecoder().decode(await readLimitedResponse(response, MAX_IMAGE_BYTES * 1.4));
      const candidates = raw.split(/\r?\n/).map(line => line.replace(/^data:\s*/, '').trim()).filter(Boolean);
      for (const candidate of candidates.reverse()) {
        try {
          const data = JSON.parse(candidate);
          const item = data?.data?.[0] || data?.image || data;
          const base64 = item?.b64_json || item?.base64 || item?.image_base64;
          if (base64) return validateGeneratedImage(await b64Blob(base64));
          if (item?.url) return downloadGeneratedImage(item.url);
        } catch {}
      }
      const base64Match = raw.match(/(?:b64_json|image_base64|base64)["']?\s*[:=]\s*["']([A-Za-z0-9+/=]{100,})/i);
      if (base64Match) return validateGeneratedImage(await b64Blob(base64Match[1]));
      throw new Error('站点返回了流式文本，但没有找到可识别的图片数据');
    }
    return validateGeneratedImage(new Blob([await readLimitedResponse(response)], { type: contentType }));
  }

  async function readLimitedResponse(response, limit = MAX_IMAGE_BYTES) {
    if (Number(response.headers.get('content-length')) > limit) throw new Error('返回数据超过大小限制');
    const reader = response.body?.getReader();
    if (!reader) return new ArrayBuffer(0);
    const parts = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > limit) { await reader.cancel(); throw new Error('返回数据超过大小限制'); }
        parts.push(value);
      }
    } finally { reader.releaseLock(); }
    return new Blob(parts).arrayBuffer();
  }

  async function validateGeneratedImage(blob) {
    if (!blob.size || blob.size > MAX_IMAGE_BYTES) throw new Error('返回图片为空或超过 64 MB 限制');
    const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    const png = [137,80,78,71,13,10,26,10].every((byte, i) => head[i] === byte);
    const jpeg = head[0] === 255 && head[1] === 216 && head[2] === 255;
    const webp = String.fromCharCode(...head.slice(0,4)) === 'RIFF' && String.fromCharCode(...head.slice(8,12)) === 'WEBP';
    if (!png && !jpeg && !webp) throw new Error('接口返回的不是有效 PNG、JPG 或 WebP 图片，未归档');
    const image = new Blob([blob], { type: png ? 'image/png' : jpeg ? 'image/jpeg' : 'image/webp' });
    try { const bitmap = await imageSourceFromBlob(image); if (bitmap.close) bitmap.close(); }
    catch { throw new Error('接口返回的图片已损坏，未归档'); }
    return image;
  }

  async function downloadGeneratedImage(value) {
    const url = safeHttpUrl(value);
    if (!url) throw new Error('返回的图片链接不是 HTTP/HTTPS 地址');
    const response = await fetch(url, { cache: 'no-store', signal: generationController?.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error(`图片下载失败：HTTP ${response.status}`);
    return validateGeneratedImage(new Blob([await readLimitedResponse(response)]));
  }

  function explainHttpError(status, raw = '', mode = $('apiMode')?.value || 'proxy') {
    const recovery = {
      400: '请求参数不被站点接受；尝试默认采样器、小尺寸，并确认模型名称。',
      401: 'Token 无效或已经过期，请重新复制。',
      402: '账户余额或点数可能不足。',
      403: '当前 Token 没有生图权限，或被站点拒绝。',
      404: mode === 'official'
        ? 'NovelAI 官方接口路径或服务状态异常；官方地址应以 /ai/generate-image 结尾。'
        : '接口路径不存在；第三方站点请检查是否缺少 /v1/images/generations。',
      422: '模型或参数不受支持；请确认该站点已经开放 NAI V5 Full。',
      429: '请求过快或达到额度限制，请稍后再试。'
    }[status] || (status >= 500 ? '服务商服务器异常，请稍后再试。' : '请求没有成功。');
    const detail = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    return `HTTP ${status}：${recovery}${detail ? ` 服务端信息：${detail}` : ''}`;
  }

  function setStatus(text, type = '', detail = '') {
    $('status').textContent = text;
    $('status').className = `status ${type}`;
    $('statusDetail').textContent = detail;
  }

  // Pending jobs live only in this tab. Never store credentials with artwork metadata.
  const generationQueue = [];
  let generationPaused = false;

  function renderGenerationDock() {
    const pending = generationQueue.length;
    const active = Boolean(generationController);
    $('cancelGenerateBtn').hidden = !active || generationController.signal.aborted;
    $('clearQueueBtn').hidden = !pending;
    $('resumeQueueBtn').hidden = !generationPaused;
    document.querySelector('.result-sheet').classList.toggle('generating', active);
    if (Backup.workspace) return;
    $('generateBtn').querySelector('span').textContent = generationPaused
      ? `加入队列 · 已暂停 ${pending}`
      : active ? `加入队列${pending ? ' · 等待 ' + pending : ''}` : '生成并归档';
    $('generateBtn').querySelector('.dock-short').textContent = pending ? `排队 ${pending}` : active ? '排队' : '生成';
  }

  $('clearQueueBtn').onclick = () => {
    const count = generationQueue.length;
    if (!count || !confirm(`清空 ${count} 个等待中的任务？已发送的请求不受影响。`)) return;
    generationQueue.length = 0;
    generationPaused = false;
    renderGenerationDock();
    toast('已清空等待中的任务');
  };
  $('resumeQueueBtn').onclick = () => {
    generationPaused = false;
    return runGenerationQueue();
  };

  // Keep drag separate from the click that actually submits an image.
  function initGenerationDrag() {
    const dock = $('generationDock'), button = $('generateBtn');
    const actions = dock.querySelector('.queue-actions');
    const key = 'nai_studio_generate_position_v1';
    let cancelDrag, position, suppressClick = false;
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) position = saved;
    } catch {}
    const clamp = (v, max) => Math.max(0, Math.min(v, max));
    function place() {
      dock.toggleAttribute('data-moved', Boolean(position));
      if (!position) return;
      const view = window.visualViewport;
      const width = view?.width || innerWidth, height = view?.height || innerHeight;
      const x = clamp(position.x, width - button.offsetWidth);
      const y = clamp(position.y, height - button.offsetHeight);
      dock.style.setProperty('--dock-left', x + (view?.offsetLeft || 0) + 'px');
      dock.style.setProperty('--dock-top', y + (view?.offsetTop || 0) + 'px');
      const q = actions.offsetWidth;
      dock.style.setProperty('--queue-left', clamp(x + (button.offsetWidth - q)/2, width - q) - x + 'px');
      dock.toggleAttribute('data-below', y < actions.offsetHeight + 8);
    }
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return;
      cancelDrag?.();
      suppressClick = false;
      const rect = button.getBoundingClientRect();
      const before = position;
      const left = rect.left - (window.visualViewport?.offsetLeft || 0);
      const top = rect.top - (window.visualViewport?.offsetTop || 0);
      cancelDrag = trackPointerDrag(event, button, move => {
        const dx = move.clientX - event.clientX, dy = move.clientY - event.clientY;
        if (!suppressClick && Math.hypot(dx,dy) < 8) return;
        suppressClick = true;
        button.classList.add('dragging');
        position = { x:left + dx, y:top + dy };
        place();
      }, commit => {
        cancelDrag = null;
        button.classList.remove('dragging');
        if (!commit) { position = before; suppressClick = true; place(); return; }
        if (!suppressClick) return;
        try { localStorage.setItem(key, JSON.stringify(position)); } catch {}
      });
    });
    button.addEventListener('click', event => {
      if (suppressClick && event.detail !== 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      suppressClick = false;
    }, true);
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    window.visualViewport?.addEventListener('scroll', place);
    if (window.ResizeObserver) {
      const observer = new ResizeObserver(place);
      observer.observe(button);
      observer.observe(actions);
    }
    place();
  }
  initGenerationDrag();

  $('generateBtn').onclick = async () => {
    if (Settings.clearing) return;
    if (Backup.workspace) return Backup.workspace.download();
    const token = $('token').value.trim();
    const meta = structuredClone(collectMeta());
    if (!meta.model || !/^[1-9]\d*x[1-9]\d*$/.test(meta.size)) {
      setStatus('参数无效', 'err', '请选择可用的模型和画布尺寸。');
      return;
    }
    const parameterErrors = {
      steps: '步数须为1–50的整数。',
      scale: 'Guidance须为0–20的数字。',
      cfgRescale: 'Rescale 须为 0–1 的数字。'
    };
    for (const [id, message] of Object.entries(parameterErrors)) {
      if (!$(id).checkValidity()) {
        if (!$('view-create').classList.contains('active')) switchView('create');
        $(id).closest('details').open = true;
        setStatus('参数无效', 'err', message);
        $(id).reportValidity();
        return;
      }
    }
    if (!token) {
      if (!$('view-create').classList.contains('active')) switchView('create');
      $('apiConfig').open = true;
      setStatus('缺少 Token', 'err', '请在连接设置中填写 Access Token 或 API Key');
      $('token').focus();
      return;
    }
    if (meta.seed !== '' && (!/^\d+$/.test(meta.seed) || Number(meta.seed) > 4294967295)) {
      setStatus('Seed 无效', 'err', '请留空使用随机值，或填写 0–4294967295 的整数。');
      if (!$('view-create').classList.contains('active')) switchView('create');
      $('seed').closest('details').open = true;
      $('seed').focus();
      return;
    }
    try {
      const vibeConfig = Vibes.vibeConnection();
      const { mode, endpoint } = vibeConfig;
      const adapter = structuredClone(NaiAdapters.requireFor(endpoint, mode, meta));
      generationQueue.push({ token, meta, adapter, vibeConfig });
    } catch (error) {
      setStatus('生成失败', 'err', error.message);
      toast(error.message);
      return;
    }
    if (generationController || generationPaused) {
      renderGenerationDock();
      toast(`已加入队列，等待 ${generationQueue.length} 张`);
      return;
    }
    return runGenerationQueue();
  };

  async function runGenerationQueue() {
    if (generationController || generationPaused) return;
    while (generationQueue.length) {
      generationController = new AbortController();
      const job = generationQueue.shift();
      renderGenerationDock();
      try {
        const success = await generateArtwork(job, generationController);
        if (!success) {
          generationPaused = generationQueue.length > 0;
          toast($('status').textContent + (generationPaused ? '，队列已暂停' : ''));
          break;
        }
      } finally {
        generationController = null;
        renderGenerationDock();
      }
    }
  }

  async function generateArtwork({ token, meta, adapter, vibeConfig }, controller) {
    const { mode, endpoint } = vibeConfig;
    let timedOut = false;
    let generatedBlob = null;
    let savedArtworkId = null;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 180000);
    setStatus('请求已发送', 'run', `${meta.model} · ${meta.size} · ${meta.steps} 步`);
    try {
      const nativeRequest = !adapter && (mode === 'official' || /\/ai\/generate-image\/?$/.test(new URL(endpoint).pathname));
      if (!nativeRequest) {
        delete meta.characterCaptions;
        delete meta.baseCaption;
      }
      let adaptedBody = null;
      if (adapter) {
        if (meta.seed === '' || meta.seed == null) meta.seed = String(randomSeed());
        adaptedBody = NaiAdapters.build(adapter,meta);
      }
      await Vibes.prepareVibes(meta, controller.signal, token, vibeConfig);
      if (controller.signal.aborted) throw new DOMException('已停止等待', 'AbortError');
      const response = await fetch(endpoint, {
        method: 'POST',
        cache: 'no-store',
        signal: controller.signal,
        redirect: adapter ? 'error' : 'follow',
        headers: adapter ? NaiAdapters.headers(adapter,token) : { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, image/png, application/zip' },
        body: JSON.stringify(adapter ? adaptedBody : nativeRequest ? naiRequest(meta) : proxyRequest(meta,endpoint))
      });
      if (!response.ok) throw new Error(explainHttpError(response.status, await response.text(), mode));
      const blob = await parseImageResponse(response, mode, adapter);
      if (controller.signal.aborted) throw new DOMException('已停止等待', 'AbortError');
      clearTimeout(timeout);
      $('cancelGenerateBtn').hidden = true;
      generatedBlob = blob;
      meta.requestedSeed = meta.seed;
      meta.seedSource = 'requested';
      let mismatch = '';
      try {
        const returned = await ImageDialog.returnedImageValues(blob);
        mismatch = ImageDialog.stepDifference(meta, returned);
        if (blob.type === 'image/png') {
          const seed = Workbench.seedReference(returned.seed);
          if (seed !== '') { meta.seed = seed; meta.seedSource = 'image-metadata'; }
        }
      } catch {
        // A valid image can lack readable generation metadata.
      }
      const generationNumber = await Library.nextGenerationNumber();
      if (latestUrl) URL.revokeObjectURL(latestUrl);
      latestUrl = URL.createObjectURL(blob);
      latestArtwork = { ...meta, blob, generationNumber, createdAt: Date.now(), imported: false };
      $('resultImage').src = latestUrl;
      $('resultImage').hidden = false;
      $('emptyStage').hidden = true;
      $('downloadLatest').href = latestUrl;
      $('downloadLatest').download = ImageDialog.artworkFilename(latestArtwork);
      $('downloadLatest').hidden = false;
      $('downloadLatestJpeg').hidden = false;
      const savedArtwork = await StudioStorage.archiveGeneratedArtwork(latestArtwork);
      const id = savedArtwork.id;
      savedArtworkId = id;
      Object.assign(latestArtwork, savedArtwork);
      setStatus('生成成功，已归档', 'ok', `${mismatch || `请求 ${meta.steps} 步`} · ${savedArtwork.category} · ${meta.tags.join(' / ') || '无标签'}${meta.seedSource === 'requested' ? ' · Seed 为请求值，图片未提供实际值' : ''}`);
      await Library.refreshData();
      toast(mismatch || '图片与当次完整参数已保存');
      return true;
    } catch (error) {
      if (generatedBlob) {
        setStatus(savedArtworkId ? '图片已保存，列表刷新未完成' : '图片已生成，但归档失败', 'err', `请先下载当前图片，不要重复生成。若正在使用无痕浏览，请保存原图后改用普通模式。${error.message}`);
        if (savedArtworkId) await Library.refreshData().catch(() => {});
        return;
      }
      if (controller.signal.aborted) {
        setStatus(timedOut ? '等待超时' : '已停止等待', 'err', '服务端可能仍在生成或扣费，请先检查服务商记录，不要立即重复提交。');
        return;
      }
      const networkError = /Failed to fetch|NetworkError|Load failed/i.test(error.message);
      const localOfficial = networkError && mode === 'official' && ['file:', 'edge:'].includes(location.protocol);
      setStatus('生成失败', 'err', localOfficial
        ? '当前从手机本地文件打开，浏览器可能阻断官方接口请求。请用 HTTPS 在线版打开镜头台并重新填写 Token；两处档案不会自动同步，先备份再迁移。若在线版也失败，请检查网络或跨域设置。服务端可能已处理，请先核对记录，避免重复生成。'
        : networkError ? '请求未完成，可能是网络、跨域、证书或地址问题。使用适配文件时请填写不需重定向的最终接口地址。服务端可能已处理，请先检查记录，避免重复生成。' : error.message);
    } finally {
      clearTimeout(timeout);
    }
  }
  $('cancelGenerateBtn').onclick = () => generationController?.abort();

  matchMedia('(max-width:1100px)').addEventListener('change', () => {
    if (!StudioStorage.ready) return;
    Gallery.renderImageLibrary();
    Recipes.renderRecipes();
    Words.renderWords();
    Characters.renderCharacters();
  });
  $('downloadLatest').onclick = () => toast('开始下载最新图片');
  $('downloadLatestJpeg').onclick = () => ImageDialog.downloadArtworkJpeg(latestArtwork, $('downloadLatestJpeg'));

  return Object.freeze({
    proxyRequest, naiRequest, varietySupported, collectMeta, readLimitedResponse,
    renderGenerationDock, setStatus, explainHttpError, validateGeneratedImage, varietySigma,
    b64Blob,
    get active() { return Boolean(generationController); },
    get waitingCount() { return generationQueue.length; },
  });
})();
