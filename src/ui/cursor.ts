export function initCursor(cursorEl: HTMLElement) {
  const isTouch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  if (isTouch) {
    cursorEl.style.display = 'none';
    return;
  }

  let tx = -100;
  let ty = -100;
  let cx = -100;
  let cy = -100;
  let initialized = false;

  window.addEventListener(
    'pointermove',
    (e) => {
      tx = e.clientX;
      ty = e.clientY;
      if (!initialized) {
        cx = tx;
        cy = ty;
        initialized = true;
      }
      cursorEl.classList.add('is-visible');
    },
    { passive: true }
  );

  document.addEventListener('pointerover', (e) => {
    const target = (e.target as HTMLElement | null)?.closest('[data-cursor="grow"], button, a');
    cursorEl.classList.toggle('is-grow', Boolean(target));
  });

  const tick = () => {
    if (initialized) {
      cx += (tx - cx) * 0.16;
      cy += (ty - cy) * 0.16;
      cursorEl.style.transform = `translate3d(${cx}px, ${cy}px, 0)`;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
