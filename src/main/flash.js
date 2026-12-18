// flash.js — the taskbar flash sync.
//
// The taskbar button flashes while an approval waits and the window is not in
// front. syncFlash() reads the state and flashes or stops the flash.
//
// The window can be closed while the state is being read, so the window is
// checked again after the wait: a call on a destroyed window throws
// "TypeError: Object has been destroyed" and nothing catches it. The current
// window is looked up again afterwards, so a window opened in the meantime is
// the one that flashes.

export function createFlashSync({ getWindow, getController }) {
  return async function syncFlash() {
    const window = getWindow();
    if (!window || window.isDestroyed() || !getController()) return;
    let waiting = false;
    try {
      const st = await getController().getState();
      waiting = st.approvals.length > 0;
    } catch {
      return;
    }
    const current = getWindow();
    if (!current || current.isDestroyed()) return;
    if (waiting && !current.isFocused()) current.flashFrame(true);
    else current.flashFrame(false);
  };
}