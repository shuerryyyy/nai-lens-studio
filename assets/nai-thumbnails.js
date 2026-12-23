'use strict';

/* The library displays originals. Smaller recipe and word covers use a session cache. */
(() => {
  const cache = new Map(), pending = new Map(), queue = new Map();
  const requested = new WeakMap();
  const releaseTimers = new WeakMap();
  let active = 0, cachedLength = 0;
  const loadTimeout = 12000, retryDelays = [300, 1200];

  async function thumbnail(id, width, height) {
    const record = await StudioStorage.dbGet('artworks', Number(id));
    if (!record?.blob) throw new Error('找不到原图');
    const source = await imageSourceFromBlob(record.blob);
    try {
      // Crop the same centered area as object-fit: cover before downsampling.
      const cropScale = Math.min(source.width / width, source.height / height);
      const cropWidth = width * cropScale, cropHeight = height * cropScale;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(Math.min(width, cropWidth)));
      canvas.height = Math.max(1, Math.round(Math.min(height, cropHeight)));
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, (source.width - cropWidth) / 2, (source.height - cropHeight) / 2,
        cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.9));
      if (!blob) throw new Error('缩略图编码失败');
      return Backup.blobToDataURL(blob);
    } finally { source.close?.(); }
  }

  async function load(img, request) {
    const { key, width, height } = request;
    if (img.hasAttribute('data-art-original')) {
      request.reader = new AbortController();
      const record = await StudioStorage.dbGet('artworks', Number(img.dataset.artOriginal), request.reader.signal);
      delete request.reader;
      if (!img.isConnected || requested.get(img) !== request) return;
      if (!record?.blob) throw new Error('找不到原图');
      img.src = URL.createObjectURL(record.blob);
      // Decode only two originals at once. Leaving the viewport cancels this wait.
      await img.decode();
      return;
    }
    let preview = cache.get(key);
    if (preview) {
      cache.delete(key);
      cache.set(key, preview);
    } else {
      if (!pending.has(key)) {
        const task = thumbnail(img.dataset.artThumb, width, height).then(data => {
          if (pending.get(key) !== task) return data;
          cache.set(key, data);
          cachedLength += data.length;
          while (cache.size > 160 || cachedLength > 16 * 1024 * 1024) {
            const oldest = cache.keys().next().value;
            cachedLength -= cache.get(oldest).length;
            cache.delete(oldest);
          }
          return data;
        }).finally(() => { if (pending.get(key) === task) pending.delete(key); });
        pending.set(key, task);
      }
      request.task = pending.get(key);
      preview = await request.task;
    }
    if (img.isConnected && requested.get(img) === request) img.src = preview;
  }

  async function run(img, request) {
    // Some engines leave decode() pending after revoking a blob URL. A stale
    // read must neither keep a slot nor assign its result to a newer request.
    let timeout;
    const stop = new Promise((resolve, reject) => {
      request.cancel = resolve;
      timeout = setTimeout(() => reject(new Error('图片加载超时')), loadTimeout);
    });
    try {
      await Promise.race([load(img, request), stop]);
    } catch {
      if (request.task && pending.get(request.key) === request.task) pending.delete(request.key);
      if (requested.get(img) !== request) return;
      if (img.hasAttribute('data-art-original') && img.complete && img.naturalWidth) return;
      release(img);
      const attempts = request.attempts || 0;
      if (attempts >= retryDelays.length) {
        img.title = '图片加载失败，可点开重试';
        return;
      }
      // Retry at the back of the queue. release() cancels the timer on scroll.
      const retry = { key:request.key, width:request.width, height:request.height, attempts:attempts + 1 };
      requested.set(img, retry);
      retry.timer = setTimeout(() => {
        if (!img.isConnected || requested.get(img) !== retry) return;
        if (img.hasAttribute('data-art-thumb')) resize?.observe(img);
        queue.set(img, retry);
        drain();
      }, retryDelays[attempts]);
    } finally {
      clearTimeout(timeout);
      delete request.cancel;
      delete request.task;
      active--;
      drain();
    }
  }
  function drain() {
    while (active < 2 && queue.size) {
      const [img, request] = queue.entries().next().value;
      queue.delete(img);
      if (!img.isConnected || requested.get(img) !== request) continue;
      active++;
      img.removeAttribute('title');
      run(img, request);
    }
  }
  function enqueue(img) {
    if (img.hasAttribute('data-art-original')) {
      if (!requested.has(img)) {
        const request = { key: img.dataset.artOriginal };
        requested.set(img, request);
        queue.set(img, request);
      }
      return;
    }
    const box = img.getBoundingClientRect();
    const edge = Math.max(box.width, box.height);
    if (!box.width || !box.height) return;
    const target = Math.min(768, Math.ceil(edge * window.devicePixelRatio / 128) * 128);
    const width = Math.max(1, Math.round(target * box.width / edge));
    const height = Math.max(1, Math.round(target * box.height / edge));
    const key = img.dataset.artThumb + '/' + width + 'x' + height;
    if (requested.get(img)?.key === key) return;
    const request = { key, width, height };
    requested.set(img, request);
    queue.set(img, request);
  }
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
    for (const { target } of entries) if (requested.has(target)) enqueue(target);
    drain();
  });
  function release(img) {
    const request = requested.get(img);
    clearTimeout(request?.timer);
    request?.reader?.abort();
    if (img.hasAttribute('data-art-original')) request?.cancel?.();
    clearTimeout(releaseTimers.get(img));
    releaseTimers.delete(img);
    resize?.unobserve(img);
    queue.delete(img);
    requested.delete(img);
    if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    img.removeAttribute('src');
  }
  const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && target.isConnected) {
        clearTimeout(releaseTimers.get(target));
        releaseTimers.delete(target);
        enqueue(target);
        if (target.hasAttribute('data-art-thumb')) resize?.observe(target);
      } else if (target.isConnected && target.hasAttribute('data-art-original') &&
          target.complete && target.naturalWidth && !$('view-library').classList.contains('active')) {
        requested.get(target)?.cancel?.();
        if (!releaseTimers.has(target)) releaseTimers.set(target, setTimeout(() => release(target), 60000));
      } else release(target);
    }
    drain();
  }, { rootMargin: '160px' });

  const selector = 'img[data-art-thumb],img[data-art-original]';
  const changes = new MutationObserver(records => {
    const images = new Set();
    for (const record of records) {
      for (const node of [...record.addedNodes, ...record.removedNodes]) {
        if (node.nodeType !== 1) continue;
        if (node.matches(selector)) images.add(node);
        else node.querySelectorAll(selector).forEach(img => images.add(img));
      }
    }
    for (const img of images) {
      if (!img.isConnected) { observer?.unobserve(img); release(img); }
      else if (!img.hasAttribute('src')) {
        if (observer) observer.observe(img);
        else enqueue(img);
      }
    }
    if (!observer) drain();
  });
  for (const id of ['view-library', 'view-gallery', 'view-words', 'pickGrid']) {
    changes.observe(document.getElementById(id), { childList: true, subtree: true });
  }
})();
