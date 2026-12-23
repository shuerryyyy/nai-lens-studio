'use strict';

const promptOrder = (() => {
  const key = 'nai_studio_prompt_order_v1';
  const host = $('promptBoxes');
  const boxes = new Map(Array.from(host.children, box => [box.dataset.promptField, box]));
  const defaults = [...boxes.keys()];
  const names = new Map(defaults.map(id => [id, host.querySelector(`label[for="${id}"]`).textContent]));
  const order = () => Array.from(host.children, box => box.dataset.promptField);
  const place = ids => ids.forEach(id => host.append(boxes.get(id)));
  const valid = ids => Array.isArray(ids) && ids.length === boxes.size && new Set(ids).size === boxes.size && ids.every(id => boxes.has(id));
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch { /* Use the default order if storage is unavailable. */ }
  let layout = valid(saved?.layout) ? saved.layout : defaults;
  let locked = valid(saved?.locked) ? saved.locked : null;
  let cancelDrag;
  const lock = $('lockPromptOrder');
  const effective = () => locked ?? layout;
  const describe = ids => ids.map(id => names.get(id)).join(' → ');
  const showOrder = () => {
    lock.checked = locked !== null;
    $('promptGenerationOrder').textContent = `${locked ? '已锁定' : '随词框调整'} · ${describe(effective())}`;
  };
  const save = (nextLayout, nextLock) => {
    const previousPrompt = Workbench.fullPrompt();
    try { localStorage.setItem(key, JSON.stringify({ layout: nextLayout, locked: nextLock })); }
    catch {
      place(layout);
      showOrder();
      toast('无法保存提示词顺序，已保留原设置');
      return false;
    }
    layout = nextLayout;
    locked = nextLock;
    showOrder();
    if (previousPrompt !== Workbench.fullPrompt()) NaiAdapters.invalidateCheck();
    return true;
  };
  place(layout);
  showOrder();
  lock.onchange = () => {
    cancelDrag?.();
    save(layout, lock.checked ? [...layout] : null);
  };

  const forArtwork = item => {
    if (valid(item.promptOrder)) return item.promptOrder;
    if (item.imported || typeof item.fullPrompt !== 'string' || !item.fullPrompt) return null;
    const fields = defaults.map(id => [id, typeof item[id] === 'string' ? item[id].trim() : '']).filter(([, text]) => text);
    const matches = [];
    // Old archives only identify the order of fields that contributed to the prompt.
    const match = (text, remaining, ids) => {
      if (matches.length > 1) return;
      if (!remaining.length) {
        if (!text) matches.push(ids);
        return;
      }
      for (const [id, value] of remaining) {
        const prefix = remaining.length > 1 ? value + ', ' : value;
        if (text.startsWith(prefix)) match(text.slice(prefix.length), remaining.filter(([other]) => other !== id), [...ids, id]);
      }
    };
    match(item.fullPrompt, fields, []);
    return matches.length === 1 ? matches[0] : null;
  };
  const restore = ids => {
    if (!ids) return true;
    cancelDrag?.();
    const remaining = [...ids];
    const next = effective().map(id => ids.includes(id) ? remaining.shift() : id);
    const restored = save(locked ? layout : next, locked ? next : null);
    if (restored && !locked) place(layout);
    return restored;
  };

  const moved = id => {
    if (save(order(), locked)) $('promptSortStatus').textContent = `${names.get(id)}已移到第 ${layout.indexOf(id) + 1} 项`;
  };
  for (const [id, box] of boxes) {
    const header = box.querySelector('.field-top');
    const handle = quietTool('grip-vertical', `排序${names.get(id)}，按住拖动或用上下方向键`);
    handle.classList.add('prompt-sort-handle');
    handle.dataset.promptSort = id;
    header.querySelector('.field-actions').prepend(handle);
    handle.oncontextmenu = event => event.preventDefault();
    handle.onkeydown = event => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      if (cancelDrag) return;
      const from = layout.indexOf(id);
      const to = event.key === 'Home' ? 0 : event.key === 'End' ? layout.length - 1 : from + (event.key === 'ArrowUp' ? -1 : 1);
      if (to === from || to < 0 || to >= layout.length) return;
      host.insertBefore(box, to < from ? boxes.get(layout[to]) : boxes.get(layout[to]).nextElementSibling);
      moved(id);
      handle.focus({ preventScroll: true });
      handle.scrollIntoView({ block: 'nearest' });
    };
    handle.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0 || cancelDrag) return;
      const startY = event.clientY;
      const scroller = dragScroller(host);
      let y = startY, dragging = false, frame;
      const reorder = direction => {
        let target = direction < 0 ? box.previousElementSibling : box.nextElementSibling;
        while (target) {
          const rect = target.querySelector('.field-top').getBoundingClientRect();
          if (direction * (y - rect.top - rect.height / 2) <= 0) break;
          const next = direction < 0 ? target.previousElementSibling : target.nextElementSibling;
          host.insertBefore(box, direction < 0 ? target : next);
          target = next;
        }
      };
      const scroll = () => {
        const bottom = scroller === document.scrollingElement ? innerHeight : scroller.getBoundingClientRect().bottom;
        const delta = y < 80 ? -12 : y > bottom - 72 ? 12 : 0;
        const neighbor = delta < 0 ? box.previousElementSibling : box.nextElementSibling;
        if (delta && neighbor) {
          scroller.scrollBy({ top: delta, behavior: 'instant' });
          reorder(delta);
        }
        frame = requestAnimationFrame(scroll);
      };
      const finish = commit => {
        cancelAnimationFrame(frame);
        cancelDrag = null;
        box.classList.remove('prompt-dragging');
        if (!dragging) return;
        if (!commit) place(layout);
        else if (order().some((value, index) => value !== layout[index])) moved(id);
      };
      cancelDrag = trackPointerDrag(event, host, move => {
        const previousY = y;
        y = move.clientY;
        if (!dragging) {
          if (Math.abs(y - startY) < 6) return;
          dragging = true;
          box.classList.add('prompt-dragging');
          frame = requestAnimationFrame(scroll);
          reorder(y - startY);
        } else if (y !== previousY) reorder(y - previousY);
      }, finish);
    };
  }
  return Object.freeze({ current: effective, describe, valid, forArtwork, restore });
})();
