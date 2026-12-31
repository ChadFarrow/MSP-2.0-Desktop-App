/**
 * Tells a slow answer whether the person still waits for it. Each thing the person does
 * in the dialog begins a step, and only the last one counts, while the dialog is open.
 * Without it, an old answer closed the next dialog or replaced the feed in the editor.
 */
export function createDialogSteps() {
  let isOpen = false;
  let last = 0;
  let kept = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const isCurrent = (step: number) => isOpen && step === last;
  return {
    open() {
      isOpen = true;
    },
    end() {
      isOpen = false;
      clearTimeout(timer);
    },
    /** The person does something: earlier steps are over, and so is their delayed close. */
    begin(): number {
      clearTimeout(timer);
      return ++last;
    },
    isCurrent,
    /** The person reads the help: a running step goes on, but does not close the dialog. */
    keepOpen() {
      clearTimeout(timer);
      kept = last;
    },
    /** Close the dialog after a success, unless the person went on. */
    closeAfter(step: number, close: () => void, delay: number) {
      if (!isCurrent(step) || step === kept) return;
      clearTimeout(timer);
      timer = setTimeout(close, delay);
    }
  };
}
