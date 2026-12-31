/**
 * The delayed close of a dialog after a success. It ends with its dialog: a timer
 * that outlived it, or a slow save that finished after it, closed the next one.
 */
export function createAutoClose() {
  let isOpen = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    open() {
      isOpen = true;
    },
    end() {
      isOpen = false;
      clearTimeout(timer);
    },
    start(close: () => void, delay: number) {
      if (!isOpen) return;
      clearTimeout(timer);
      timer = setTimeout(close, delay);
    }
  };
}
