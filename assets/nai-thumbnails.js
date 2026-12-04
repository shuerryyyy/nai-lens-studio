/* The library displays originals. Smaller recipe and word covers use a session cache. */
(() => {
  const cache = new Map(), pending = new Map(), queue = new Map();
  const requested = new WeakMap();
  const releaseTimers = new WeakMap();
  let active = 0, cachedLength = 0;

  async function thumbnail(id, width, height) {
    const record = await dbGet('artworks', Number(id));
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
      return blobToDataURL(blob);
    } finally { source.close?.(); }
  }

  async function load(img, request) {
    const { key, width, height } = request;
    if (img.hasAttribute('data-art-original')) {
      const record = await dbGet('artworks', Number(img.dataset.artOriginal));
      if (!img.isConnected || requested.get(img) !== request) return;
      if (!record?.blob) throw new Error('找不到原图');
      img.src = URL.createObjectURL(record.blob);
      // Keep the slot until the original is decoded, including during fast scrolling.
      await img.decode();
      return;
    }
    let preview = cache.get(key);
    if (preview) {
      cache.delete(key);
      cache.set(key, preview);
    } else {
      if (!pending.has(key)) {
        pending.set(key, thumbnail(img.dataset.artThumb, width, height).then(data => {
          cache.set(key, data);
          cachedLength += data.length;
          while (cache.size > 160 || cachedLength > 16 * 1024 * 1024) {
            const oldest = cache.keys().next().value;
            cachedLength -= cache.get(oldest).length;
            cache.delete(oldest);
          }
          return data;
        }).finally(() => pending.delete(key)));
      }
      preview = await pending.get(key);
    }
    if (img.isConnected && requested.get(img) === request) img.src = preview;
  }

  function drain() {
    while (active < 2 && queue.size) {
      const [img, size] = queue.entries().next().value;
      queue.delete(img);
      if (!img.isConnected) continue;
      active++;
      load(img, size).catch(() => {
        if (requested.get(img) === size) {
          release(img);
          img.title = '图片加载失败，可点开重试';
        }
      }).finally(() => { active--; drain(); });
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
          target.hasAttribute('src') && !$('view-library').classList.contains('active')) {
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
  for (const id of ['view-library', 'view-gallery', 'view-words']) {
    changes.observe(document.getElementById(id), { childList: true, subtree: true });
  }
})();
