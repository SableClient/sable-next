
export function setPWAThemeColor(string: color) {
  document.querySelector('meta[name="theme-color"]').setAttribute('content', '#000000');
}

export function useWindowControlsOverlay() {
  let active = $state(false);

  $effect(() => {
    const mq = window.matchMedia("(display-mode: window-controls-overlay)");
    active = mq.matches;

    const onChange = (e: MediaQueryListEvent) => {
      active = e.matches;
    };

    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  });

  return {
    get active() {
      return active;
    },
  };
}
