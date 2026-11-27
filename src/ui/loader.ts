export interface LoaderController {
  setProgress: (pct: number) => void;
  showEnter: () => Promise<boolean>;
}

export function initLoader(): LoaderController {
  const loaderEl = document.getElementById('loader')!;
  const counterEl = document.getElementById('loader-counter')!;
  const barFillEl = document.getElementById('loader-bar-fill')!;
  const enterPanel = document.getElementById('loader-enter-panel')!;
  const btnYes = document.getElementById('enter-sound-yes') as HTMLButtonElement;
  const btnNo = document.getElementById('enter-sound-no') as HTMLButtonElement;

  return {
    setProgress(pct: number) {
      const clamped = Math.max(0, Math.min(100, Math.round(pct)));
      counterEl.textContent = String(clamped).padStart(3, '0');
      barFillEl.style.transform = `scaleX(${clamped / 100})`;
    },

    showEnter(): Promise<boolean> {
      enterPanel.hidden = false;
      loaderEl.classList.add('is-ready');
      btnYes.focus();

      return new Promise((resolve) => {
        const dismiss = (soundOn: boolean) => {
          loaderEl.classList.add('is-leaving');
          window.setTimeout(() => {
            loaderEl.style.display = 'none';
          }, 700);
          resolve(soundOn);
        };

        btnYes.addEventListener('click', () => dismiss(true), { once: true });
        btnNo.addEventListener('click', () => dismiss(false), { once: true });
      });
    },
  };
}
