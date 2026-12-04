/* Only visible previews read an original. The bounded session cache is disposable. */
(() => {
  const cache = new Map(), pending = new Map(), queue = new Set();
  let active = 0;

  async function thumbnail(id) {
    const record = await dbGet('artworks', Number(id));
    if (!record?.blob) throw new Error('找不到原图');
    const source = await imageSourceFromBlob(record.blob);
    try {
      const scale = Math.min(1, 384 / Math.max(source.width, source.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/webp', 0.8);
    } finally { source.close?.(); }
  }

  async function load(img) {
    const id = img.dataset.artThumb;
    let preview = cache.get(id);
    if (!preview) {
      if (!pending.has(id)) pending.set(id, thumbnail(id).finally(() => pending.delete(id)));
      preview = await pending.get(id);
    }
    cache.delete(id);
    cache.set(id, preview);
    if (cache.size > 160) cache.delete(cache.keys().next().value);
    if (img.isConnected) img.src = preview;
  }

  function drain() {
    while (active < 2 && queue.size) {
      const img = queue.values().next().value;
      queue.delete(img);
      if (!img.isConnected) continue;
      active++;
      load(img).catch(() => { img.title = '缩略图不可用，可打开原图'; }).finally(() => { active--; drain(); });
    }
  }
  const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && !target.hasAttribute('src')) queue.add(target);
      else queue.delete(target);
    }
    drain();
  }, { rootMargin: '160px' });

  const selector = 'img[data-art-thumb]';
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
      if (!img.isConnected) { observer?.unobserve(img); queue.delete(img); }
      else if (!img.hasAttribute('src')) {
        if (observer) observer.observe(img);
        else queue.add(img);
      }
    }
    if (!observer) drain();
  });
  for (const id of ['view-library', 'view-gallery', 'view-words']) {
    changes.observe(document.getElementById(id), { childList: true, subtree: true });
  }
})();
