/* TimesTravelCTV v5.2.1 | Safe In-App Back Navigation & Exit Confirmation Guard
 * Prevents accidental page exit on Android Back button, iOS swipe-back, or in-app "Quay lại" clicks:
 * 1. Closes open dialogs/modals/drawers first.
 * 2. Steps back cleanly inside the SPA (Hotel/Landtour detail -> List -> Home).
 * 3. At root Home, intercepts exit and displays a clean in-app confirmation modal ("Bạn có muốn rời trang?").
 */

export function createExitGuard(opts = {}) {
  const win = opts.window || globalThis.window;
  const doc = opts.document || globalThis.document;
  let armed = false;
  let allowingExit = false;
  let activeDialog = null;

  const isUnlocked = () => {
    if (typeof opts.isUnlocked === 'function') return Boolean(opts.isUnlocked());
    return !doc?.body?.classList?.contains('auth-locked');
  };

  const arm = () => {
    if (!win?.history || typeof win.history.pushState !== 'function') return false;
    if (armed) return true;
    const curHash = win.location?.hash || '';
    const baseState = { ...(win.history.state || {}), ctv: true, ttExitBase: true };
    try {
      win.history.replaceState(baseState, '', curHash || win.location?.pathname + win.location?.search);
      win.history.pushState({ ...(win.history.state || {}), ctv: true, ttExitSentinel: true, ttExitBase: false }, '', curHash || win.location?.pathname + win.location?.search);
      armed = true;
      return true;
    } catch (_) {
      return false;
    }
  };

  const pushViewState = (tag) => {
    if (!win?.history || typeof win.history.pushState !== 'function') return;
    if (!armed && isUnlocked()) arm();
    try {
      const curHash = win.location?.hash || '';
      win.history.pushState({ ...(win.history.state || {}), ctv: true, ttExitSentinel: true, ttExitBase: false, ttSubView: String(tag || 'detail') }, '', curHash || undefined);
    } catch (_) { /* ignore */ }
  };

  const closeLeaveModal = () => {
    if (activeDialog) {
      try { activeDialog.remove(); } catch (_) {}
      activeDialog = null;
    }
  };

  const showLeaveConfirmModal = () => {
    if (!doc?.body) return;
    if (activeDialog && doc.body.contains(activeDialog)) return;

    const overlay = doc.createElement('div');
    overlay.id = 'tt-leave-dialog';
    overlay.className = 'tt-leave-overlay';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'tt-leave-title');

    const box = doc.createElement('div');
    box.className = 'tt-leave-box';

    const title = doc.createElement('h3');
    title.id = 'tt-leave-title';
    title.textContent = 'Xác nhận rời trang';

    const msg = doc.createElement('p');
    msg.className = 'tt-leave-msg';
    msg.textContent = 'Bạn có muốn rời khỏi Cổng CTV Times Travel không?';

    const acts = doc.createElement('div');
    acts.className = 'tt-leave-actions';

    const stayBtn = doc.createElement('button');
    stayBtn.type = 'button';
    stayBtn.className = 'action p4primary tt-leave-stay';
    stayBtn.textContent = 'Ở lại trang';
    stayBtn.onclick = () => {
      closeLeaveModal();
    };

    const leaveBtn = doc.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.className = 'action soft tt-leave-confirm';
    leaveBtn.textContent = 'Rời trang';
    leaveBtn.onclick = () => {
      closeLeaveModal();
      allowingExit = true;
      armed = false;
      try {
        if (typeof opts.onConfirmedExit === 'function') {
          opts.onConfirmedExit();
        } else if (win?.history) {
          win.history.go(-2);
        }
      } catch (_) {
        try { win?.close?.(); } catch (__) {}
      }
    };

    acts.append(stayBtn, leaveBtn);
    box.append(title, msg, acts);
    overlay.append(box);
    overlay.addEventListener('click', (ev) => {
      if (ev.target === overlay) closeLeaveModal();
    });
    doc.body.append(overlay);
    activeDialog = overlay;
    try { stayBtn.focus(); } catch (_) {}
  };

  const closeTopTransientUi = () => {
    if (!doc) return false;
    // 1. If leave dialog itself is open, close it
    if (activeDialog && doc.body?.contains(activeDialog)) {
      closeLeaveModal();
      return true;
    }
    // 2. Close open lightbox / full-screen photo viewer
    const lightbox = doc.querySelector('.tt-lightbox, .tt-photo-lightbox');
    if (lightbox) {
      lightbox.remove();
      return true;
    }
    // 3. Close open side drawer
    const drawer = doc.getElementById('tt-side-drawer');
    if (drawer && !drawer.hidden && drawer.classList?.contains('open')) {
      const closeBtn = doc.getElementById('tt-drawer-close');
      if (closeBtn) closeBtn.click();
      else drawer.classList.remove('open');
      return true;
    }
    // 4. Close any open native <dialog open>
    const openDialogs = [...(doc.querySelectorAll('dialog[open]') || [])];
    if (openDialogs.length) {
      const topDlg = openDialogs[openDialogs.length - 1];
      try { topDlg.close(); } catch (_) { topDlg.removeAttribute('open'); }
      return true;
    }
    return false;
  };

  const rePushSentinel = () => {
    try {
      const curHash = win.location?.hash || '';
      win.history.pushState({ ...(win.history.state || {}), ctv: true, ttExitSentinel: true, ttExitBase: false }, '', curHash || win.location?.pathname + win.location?.search);
    } catch (_) { /* ignore */ }
  };

  const handlePopState = (ev) => {
    if (allowingExit) return false;
    if (!isUnlocked()) return false;

    // Step 1: Close any open modal/drawer/lightbox first
    if (closeTopTransientUi()) {
      rePushSentinel();
      return true;
    }

    // Step 2: Let app handle stepping back within SPA (detail -> list -> Home)
    if (typeof opts.tryStepBackInApp === 'function' && opts.tryStepBackInApp(ev)) {
      rePushSentinel();
      return true;
    }

    // Step 3: Hit base sentinel while at root -> block accidental exit & ask confirmation!
    const st = ev?.state || win.history?.state || null;
    if (!st || st.ttExitBase === true) {
      rePushSentinel();
      showLeaveConfirmModal();
      return true;
    }

    return false;
  };

  const requestExitConfirm = () => {
    if (!isUnlocked()) return;
    if (!armed) arm();
    showLeaveConfirmModal();
  };

  const destroy = () => {
    closeLeaveModal();
    if (win && opts.autoBind !== false) win.removeEventListener('popstate', handlePopState);
  };

  if (win && opts.autoBind !== false && typeof win.addEventListener === 'function') {
    win.addEventListener('popstate', handlePopState);
  }

  return {
    arm,
    pushViewState,
    handlePopState,
    requestExitConfirm,
    closeLeaveModal,
    isArmed: () => armed,
    destroy
  };
}
