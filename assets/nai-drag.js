'use strict';

// Capture on a node that stays mounted while its children are reordered.
// Each gesture owns its listeners and has exactly one completion or cancellation.
function trackPointerDrag(event, host, move, finish) {
  const { pointerId } = event;
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  function end(commit) {
    if (listeners.signal.aborted) return;
    listeners.abort();
    if (host.hasPointerCapture(pointerId)) host.releasePointerCapture(pointerId);
    finish(commit);
  }
  const cancel = () => end(false);
  const own = handler => e => { if (e.pointerId === pointerId) handler(e); };
  try { host.setPointerCapture(pointerId); }
  catch { return null; } // Contact already ended or the view was replaced.
  host.addEventListener('pointermove', own(move), options);
  host.addEventListener('pointerup', own(() => end(true)), options);
  host.addEventListener('pointercancel', own(cancel), options);
  host.addEventListener('lostpointercapture', own(cancel), options);
  window.addEventListener('blur', cancel, options);
  window.addEventListener('pagehide', cancel, options);
  window.addEventListener('keydown', key => {
    if (key.key === 'Escape') { key.preventDefault(); cancel(); }
  }, options);
  return cancel;
}

function dragScroller(host) {
  const app = host.closest('.app');
  return app && ['auto', 'scroll'].includes(getComputedStyle(app).overflowY) ? app : document.scrollingElement;
}
