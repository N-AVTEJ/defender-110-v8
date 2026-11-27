export function initFilmGrain(canvas: HTMLCanvasElement, reducedMotion: boolean) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const size = 160;
  canvas.width = size;
  canvas.height = size;
  const img = ctx.createImageData(size, size);

  const renderNoise = () => {
    const buf = img.data;
    for (let i = 0; i < buf.length; i += 4) {
      const v = (Math.random() * 255) | 0;
      buf[i] = v;
      buf[i + 1] = v;
      buf[i + 2] = v;
      buf[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  };

  renderNoise();
  if (reducedMotion) return;

  let last = 0;
  const loop = (now: number) => {
    if (now - last > 80) {
      last = now;
      renderNoise();
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
