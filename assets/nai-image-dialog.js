'use strict';

// The two previews already display the original Blob. Keep the selected URL
// on a separate image so a later generation cannot replace the open view.
(() => {
  const dialog = $('imageZoom'), canvas = $('zoomCanvas'), image = $('zoomImage');
  const pointers = new Map();
  let scale = 1, x = 0, y = 0;

  function fittedSize(img) {
    const fit = Math.min(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight);
    return { width: img.naturalWidth * fit, height: img.naturalHeight * fit };
  }

  for (const preview of [$('resultImage'), $('imageDialogPreview')]) {
    const button = preview.nextElementSibling;
    function placeButton() {
      button.hidden = !preview.naturalWidth || !preview.clientWidth || !preview.clientHeight;
      if (button.hidden) return;
      // Anchor to the visible picture, excluding the object-fit gutters.
      const { width, height } = fittedSize(preview);
      button.style.right = (preview.clientWidth - width) / 2 + 8 + 'px';
      button.style.top = (preview.clientHeight - height) / 2 + 8 + 'px';
    }
    new ResizeObserver(placeButton).observe(preview);
    preview.addEventListener('load', placeButton);
    preview.addEventListener('error', placeButton);
    button.onclick = () => {
      if (!preview.naturalWidth || !preview.complete) return;
      image.alt = preview.alt;
      image.src = preview.src;
      showDialog(dialog.id);
      reset();
    };
  }

  function render() {
    if (!dialog.open || !image.naturalWidth) return;
    const { width, height } = fittedSize(image);
    // Let every corner reach the center, even under the floating controls.
    const limit = (offset, size) => {
      const edge = scale > 1 ? size * scale / 2 : 0;
      return Math.min(edge, Math.max(-edge, offset));
    };
    x = limit(x, width);
    y = limit(y, height);
    image.style.transform = `translate(${x}px,${y}px) scale(${scale})`;
    canvas.classList.toggle('zoomed', scale > 1);
    $('zoomReset').textContent = Math.round(scale * 100) + '%';
    $('zoomOut').disabled = scale === 1;
    $('zoomIn').disabled = scale === 16;
  }
  function reset() {
    scale = 1;
    x = y = 0;
    render();
  }
  image.onload = render;
  new ResizeObserver(render).observe(canvas);
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    for (const pointer of pointers.values()) pointer.cancel();
    image.removeAttribute('src');
    image.style.transform = '';
  });

  // Keep the pixel under the mouse or pinch midpoint anchored while scaling.
  function zoom(factor, cx = 0, cy = 0, dx = 0, dy = 0) {
    const next = Math.min(16, Math.max(1, scale * factor));
    x = cx + dx + (x - cx) * next / scale;
    y = cy + dy + (y - cy) * next / scale;
    scale = next;
    render();
  }
  $('zoomIn').onclick = () => zoom(1.5);
  $('zoomOut').onclick = () => zoom(1 / 1.5);
  $('zoomReset').onclick = reset;
  dialog.addEventListener('wheel', event => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
    const factor = Math.exp(-event.deltaY * unit * (event.ctrlKey ? 0.01 : 0.002));
    zoom(factor, event.clientX - canvas.clientWidth / 2, event.clientY - canvas.clientHeight / 2);
  }, { passive: false });
  for (const type of ['touchmove', 'gesturestart', 'gesturechange', 'gestureend']) {
    dialog.addEventListener(type, event => event.preventDefault(), { passive: false });
  }

  function gesture() {
    const [a, b = a] = pointers.values();
    return {
      cx: (a.x + b.x - canvas.clientWidth) / 2,
      cy: (a.y + b.y - canvas.clientHeight) / 2,
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
    };
  }
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    const point = { x: event.clientX, y: event.clientY };
    point.cancel = trackPointerDrag(event, canvas, move => {
      const before = gesture();
      point.x = move.clientX;
      point.y = move.clientY;
      const after = gesture();
      zoom(after.distance / before.distance, before.cx, before.cy, after.cx - before.cx, after.cy - before.cy);
    }, () => pointers.delete(event.pointerId));
    if (point.cancel) pointers.set(event.pointerId, point);
  });
})();

const ImageDialog = (() => {
  // Image preview, actions, move confirmation and download lifecycle.
  let batchShareDownloading = false;
  let currentImage = null;
  let characterCover = null;
  let pendingMove = null;
  let imagePreviewUrl = '';

  $('imageDialog').addEventListener('close', () => {
    const dialog = $('imageDialog');
    if (dialog.open) return;
    currentImage = null;
    characterCover = null;
    imageOpenRequest++;
    dialog.removeAttribute('aria-busy');
    if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
    imagePreviewUrl = '';
    $('imageDialogPreview').removeAttribute('src');
  });

  // Read returned values from the original image. Never replace the archived request.
  const returnedImageMetadataCache = new WeakMap();
  let returnedImageDetailsToken = null;
  function reportedImageValues(metadata) {
    const raw = flattenImageMetadata(metadata.text || {}), result = readGuidanceOptions(raw);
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
  function guidanceChips(values) {
    return [
      values.cfgRescale !== undefined ? 'Rescale ' + values.cfgRescale : '',
      typeof values.decrisper === 'boolean' ? 'Decrisper ' + (values.decrisper ? '开启' : '关闭') : ''
    ];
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
        ...guidanceChips(values),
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
  async function openImageDialog(item, coverTarget = null) {
    if (!item) return;
    currentImage = null;
    characterCover = null;
    const request = ++imageOpenRequest;
    const dialog = $('imageDialog');
    if (!item.blob) {
      dialog.setAttribute('aria-busy', 'true');
      $('imageDialogTitle').textContent = item.title || '图片记录';
      $('imageDialogOrder').textContent = '';
      $('imageDialogMeta').textContent = '正在读取原图…';
      showDialog(dialog.id);
      try {
        item = await StudioStorage.dbGet('artworks', item.id);
        if (!item?.blob) throw new Error('图片已被删除');
      } catch (error) {
        if (request === imageOpenRequest && dialog.open) { closeDialog(dialog.id); toast(error.message); }
        return;
      }
      if (request !== imageOpenRequest || !dialog.open) return;
    }
    if (!(item.blob instanceof Blob)) {
      closeDialog(dialog.id);
      return toast('原图数据不可用，请检查备份');
    }
    dialog.removeAttribute('aria-busy');
    currentImage = item;
    characterCover = coverTarget;
    const recipe = Library.recipes.find(value => value.id === item.recipeId);
    $('imageDialogTitle').textContent = item.title || '图片记录';
    $('imageDialogMeta').textContent = `${recipe?.name || '未关联配方'} · ${recordTimeText(item, item.imported ? '导入时间' : '生成时间')}`;
    if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
    imagePreviewUrl = URL.createObjectURL(item.blob);
    $('imageDialogPreview').src = imagePreviewUrl;
    $('imageTags').value = (Array.isArray(item.tags) ? item.tags : splitTags(item.tags)).join(', ');
    const coverButton = $('imageSetCover');
    coverButton.disabled = !characterCover && !recipe;
    coverButton.dataset.flatTooltip = characterCover
      ? '设为人物封面' + (characterCover.label ? ' · ' + characterCover.label : '')
      : '设为配方封面';
    coverButton.setAttribute('aria-label', coverButton.dataset.flatTooltip);
    syncImageFavorite(item);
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
    const people = Characters.artworkCharacterNames(item);
    const recorded = item.imported && item.rawMetadata?.parsed
      ? reportedImageValues({ text: { metadata: item.rawMetadata.parsed } }) : item;
    const noiseSchedule = recorded.noiseSchedule || item.noiseSchedule;
    const stepLabel = recorded.steps ? `${item.imported ? '原图记录' : '请求'} ${recorded.steps} Steps` : '';
    $('imageParameterStrip').innerHTML = [
      ...people.map(name => `人物：${name}`), shortModel(item.model || '未知模型'), item.size || '未知尺寸',
      stepLabel, recorded.sampler ? samplerName(recorded.sampler) : '',
      noiseSchedule ? `噪声调度 ${noiseScheduleName(noiseSchedule)}` : '',
      recorded.scale !== undefined && recorded.scale !== '' ? `Guidance ${recorded.scale}` : '',
      ...guidanceChips(recorded),
      typeof item.varietyPlus === 'boolean' ? `Variety+ ${item.varietyPlus ? '开启' : '关闭'}` : ''
    ].filter(Boolean).map(value => `<span class="chip"${value === stepLabel ? ' data-steps' : ''}>${escapeHTML(value)}</span>`).join('');
    const promptRows = [
      ['画面描述', item.imported && item.scenePrompt === item.sourcePrompt ? '' : item.sceneExpanded ?? item.scenePrompt],
      ['人物提示词', item.characterPrompt || imageCharacterCaptions(item.rawMetadata?.parsed).positive.map(caption => caption.char_caption).filter(Boolean).join(', ')],
      ['画师串', item.artistPrompt], ['正面提示词', item.positivePrompt], ['负面提示词', item.negativePrompt],
      ['服装', item.clothingPrompt], ...(item.sourcePrompt ? [['原图完整正向词', item.sourcePrompt]] : [])
    ];
    $('imagePromptDetails').innerHTML = promptRows.map(([label, value], index) => `<section class="image-prompt-row"><header><b>${label}${index === 4 ? (item.imported === false ? '（当时填写）' : '（档案保存）') : ''}</b><button type="button" class="copy-btn" data-image-prompt-copy="${index}" aria-label="复制${label}" ${value ? '' : 'disabled'}>${icon('copy')}</button></header><p>${escapeHTML(value || '—')}</p></section>`).join('');
    $('imagePromptDetails').querySelectorAll('[data-image-prompt-copy]').forEach(button => button.onclick = () => copyText(promptRows[Number(button.dataset.imagePromptCopy)][1] || '', button));
  }

  // Static controls bind once. Each action captures the image at the moment of
  // the click, never an image left over from a previously opened dialog.
  function onImageAction(id, action) {
    const button = $(id);
    button.onclick = async () => {
      const item = currentImage;
      if (!item || !$('imageDialog').open || button.disabled) return;
      button.disabled = true;
      try { await action(item); }
      catch (error) { toast(`操作失败：${error.message}`); }
      finally {
        button.disabled = id === 'imageSetCover' && !characterCover && !Library.recipes.some(recipe => recipe.id === currentImage?.recipeId);
      }
    };
  }

  function syncImageFavorite(item) {
    const star = $('imageFavorite');
    star.setAttribute('aria-pressed', String(Boolean(item.favorite)));
    star.dataset.flatTooltip = item.favorite ? '取消收藏图片' : '收藏图片';
    star.setAttribute('aria-label', star.dataset.flatTooltip);
  }

  onImageAction('saveImageTags', async item => {
    const tags = splitTags($('imageTags').value);
    const [updated] = await StudioStorage.changeGalleryArtworks([item.id], () => ({ tags }));
    if (!updated) throw new Error('图片已删除');
    Object.assign(item, updated);
    await Library.refreshData();
    toast('图片标签已保存，现在可以用它搜索');
  });

  onImageAction('imageSetCover', async item => {
    if (characterCover) return Characters.setCover(item, characterCover);
    await StudioStorage.writeGallery((artworks, recipes, onResult) => {
      onResult(artworks.get(item.id), artwork => {
        if (!item.recipeId || artwork?.recipeId !== item.recipeId) throw new Error('图片已移走或删除');
        onResult(recipes.get(item.recipeId), recipe => {
          if (!recipe || recipe.deletedAt || artwork.deletedAt) throw new Error('配方已删除');
          recipes.put({ ...recipe, coverArtworkId: item.id, updatedAt: Date.now() });
        });
      });
    });
    await Library.refreshData();
    toast('已设为配方封面');
  });

  onImageAction('imageFavorite', async item => {
    const [updated] = await StudioStorage.changeGalleryArtworks([item.id], record => ({ favorite: !record.favorite }));
    if (!updated) throw new Error('图片已不存在');
    item.favorite = updated.favorite;
    Library.updateFavorite(updated);
    if (currentImage === item) syncImageFavorite(item);
    if (Gallery.favoritesOnly) return Gallery.renderImageLibrary();
    const card = document.querySelector(`[data-library-image="${item.id}"]`);
    card?.querySelector('.library-favorite-mark')?.remove();
    if (item.favorite) card?.insertAdjacentHTML('afterbegin', '<span class="library-favorite-mark" aria-label="已收藏">' + icon('star') + '</span>');
  });

  onImageAction('imageReuse', item => {
    Workbench.reuseArtwork(item);
    closeDialog('imageDialog');
    switchView('create');
  });
  onImageAction('imageDownload', downloadArtwork);
  onImageAction('imageDownloadJpeg', item => downloadArtworkJpeg(item));
  onImageAction('imageDelete', deleteArtwork);
  onImageAction('imageMove', item => openArtworkMove(item));

  function openArtworkMove(item = null) {
    const items = item ? [item] : SelectionTools.selectedArtworks();
    if (!items.length) return toast('请先选择图片');
    pendingMove = { item, items };
    $('moveRecipeSelect').value = item?.recipeId || '';
    showDialog('moveDialog');
  }

  async function moveArtworkRecords(items, targetRecipeId) {
    return StudioStorage.changeGalleryArtworks(items.map(item => item.id), null, { targetRecipeId });
  }

  $('confirmMoveBtn').onclick = async () => {
    const move = pendingMove, target = $('moveRecipeSelect'), button = $('confirmMoveBtn');
    if (!move || button.disabled) return;
    if (target.selectedIndex < 0) return toast('目标配方已删除，请重新选择');
    button.disabled = true;
    try {
      const moved = await moveArtworkRecords(move.items, target.value);
      if (move === pendingMove) {
        closeDialog('moveDialog');
        if (move.item && move.item === currentImage) closeDialog('imageDialog');
        if (!move.item) {
          SelectionTools.resetArtworkSelection();
        }
      }
      await Library.refreshData();
      toast(moved.length ? `已移动 ${moved.length} 张图片` : '图片已删除');
    } catch (error) { toast(`操作失败：${error.message}`); }
    finally { button.disabled = false; }
  };
  $('moveDialog').addEventListener('close', () => { if (!$('moveDialog').open) pendingMove = null; });

  $('confirmBatchTags').onclick = async () => {
    try {
    const tags = splitTags($('batchTags').value);
    const items = SelectionTools.selectedArtworks();
    if (!tags.length) { toast('请先填写标签'); return; }
    if (!items.length) { toast('请先选择图片'); return; }
    const updated = await StudioStorage.changeGalleryArtworks(items.map(item => item.id), item => ({ tags: [...new Set([...(item.tags || []), ...tags])] }));
    closeDialog('batchTagDialog');
    await Library.refreshData();
    toast(`已给 ${updated.length} 张图片添加标签`);
    } catch (error) { toast(`操作失败：${error.message}`); }
  };

  async function deleteArtwork(item) {
    if (!confirm('将这张图片及其生成记录移入回收站？')) return;
    await StudioStorage.changeGalleryArtworks([item.id], null, { remove: true });
    if (currentImage === item) closeDialog('imageDialog');
    await Library.refreshData();
    toast('图片已移入回收站');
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
    const number = Library.artworkNumber(item) || item.createdAt || Date.now();
    const name = `NAI_${number}_${safeFilenamePart(item.model)}`;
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
    const items = SelectionTools.selectedArtworks();
    if (!items.length) { toast('请先选择图片'); return; }
    batchShareDownloading = true;
    document.querySelectorAll('[data-batch-share]').forEach(button => { button.disabled = true; });
    let count = 0;
    try {
      toast(`正在准备 ${items.length} 张 JPG 分享图`);
      for (const item of items) {
        const original = await StudioStorage.dbGet('artworks', item.id);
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

  return Object.freeze({
    downloadArtwork, openImageDialog, reportedImageValues, batchDownloadArtworkJpegs,
    openArtworkMove, returnedImageValues, stepDifference, artworkFilename, downloadArtworkJpeg,
    triggerBlobDownload, safeFilenamePart,
    get downloading() { return batchShareDownloading; },
  });
})();
