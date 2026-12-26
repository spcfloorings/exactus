// Subtle contextual tips for controls with a [data-tip] attribute.
// Pointer hover (mouse or pen) shows one floating tip near the control after a
// short delay; touch devices never depend on hover, so a long press shows the
// same tip and swallows the click that would otherwise toggle the control.
// Keyboard focus also shows the tip for accessibility. Event delegation keeps
// this module lightweight and independent from any screen lifecycle.

import { el } from '../core/dom.js';

const HOVER_DELAY_MS = 140;
const TOUCH_HOLD_MS = 480;
const TOUCH_MOVE_TOLERANCE_PX = 10;
const TOUCH_RELEASE_HIDE_MS = 1400;
const CLICK_SUPPRESS_MS = 600;
const TIP_MARGIN_PX = 8;
const TIP_GAP_PX = 8;

let initialized = false;
let tipNode = null;
let shownTarget = null;
let hoverTimer = 0;
let hideTimer = 0;
let holdTimer = 0;
let holdTarget = null;
let holdStart = null;
let holdTriggered = false;
let suppressClick = false;
let suppressTimer = 0;
let lastTouchDownAt = 0;
const savedDescribedBy = new WeakMap();

function ensureTipNode() {
  if (tipNode) return tipNode;
  tipNode = el('div', {
    class: 'app-tip',
    id: 'app-tip',
    role: 'tooltip',
    hidden: true,
  });
  document.body.appendChild(tipNode);
  return tipNode;
}

function tipTargetFrom(node) {
  if (!(node instanceof Element)) return null;
  const target = node.closest('[data-tip]');
  if (!target) return null;
  const text = target.getAttribute('data-tip');
  return text && text.trim() ? target : null;
}

function restoreDescribedBy(target) {
  if (!target || !savedDescribedBy.has(target)) return;
  const previous = savedDescribedBy.get(target);
  savedDescribedBy.delete(target);
  if (previous === null) target.removeAttribute('aria-describedby');
  else target.setAttribute('aria-describedby', previous);
}

function placeTip(target) {
  const node = ensureTipNode();
  const rect = target.getBoundingClientRect();
  const viewWidth = window.innerWidth;
  const viewHeight = window.innerHeight;
  node.style.left = '0px';
  node.style.top = '0px';
  const tipRect = node.getBoundingClientRect();
  let left = rect.left + rect.width / 2 - tipRect.width / 2;
  left = Math.max(TIP_MARGIN_PX, Math.min(left, viewWidth - tipRect.width - TIP_MARGIN_PX));
  let top = rect.bottom + TIP_GAP_PX;
  if (top + tipRect.height > viewHeight - TIP_MARGIN_PX) {
    top = rect.top - TIP_GAP_PX - tipRect.height;
  }
  if (top < TIP_MARGIN_PX) top = TIP_MARGIN_PX;
  node.style.left = `${Math.round(left)}px`;
  node.style.top = `${Math.round(top)}px`;
}

function showTip(target) {
  const text = target && target.getAttribute ? target.getAttribute('data-tip') : '';
  if (!text || !text.trim()) return;
  clearTimeout(hideTimer);
  hideTimer = 0;
  if (shownTarget && shownTarget !== target) restoreDescribedBy(shownTarget);
  const node = ensureTipNode();
  node.textContent = text.trim();
  node.hidden = false;
  shownTarget = target;
  if (!savedDescribedBy.has(target)) {
    savedDescribedBy.set(target, target.getAttribute('aria-describedby'));
    target.setAttribute('aria-describedby', 'app-tip');
  }
  placeTip(target);
}

function hideTipNow() {
  clearTimeout(hideTimer);
  hideTimer = 0;
  const target = shownTarget;
  shownTarget = null;
  if (tipNode) {
    tipNode.hidden = true;
    tipNode.textContent = '';
  }
  restoreDescribedBy(target);
}

function hideTipSoon(delayMs) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    hideTimer = 0;
    hideTipNow();
  }, delayMs);
}

function cancelHover() {
  if (hoverTimer) {
    clearTimeout(hoverTimer);
    hoverTimer = 0;
  }
}

function cancelHold() {
  if (holdTimer) {
    clearTimeout(holdTimer);
    holdTimer = 0;
  }
  if (!holdTriggered) {
    holdTarget = null;
    holdStart = null;
  }
}

function clearSuppress() {
  suppressClick = false;
  if (suppressTimer) {
    clearTimeout(suppressTimer);
    suppressTimer = 0;
  }
}

// --- Event handlers -----------------------------------------------------------

function onPointerOver(event) {
  if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
  const target = tipTargetFrom(event.target);
  if (!target || target === shownTarget) return;
  const from = event.relatedTarget instanceof Element ? event.relatedTarget : null;
  if (from && target.contains(from)) return;
  cancelHover();
  hoverTimer = setTimeout(() => {
    hoverTimer = 0;
    showTip(target);
  }, HOVER_DELAY_MS);
}

function onPointerOut(event) {
  if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
  const target = tipTargetFrom(event.target);
  if (!target) return;
  const to = event.relatedTarget instanceof Element ? event.relatedTarget : null;
  if (to && target.contains(to)) return;
  cancelHover();
  if (shownTarget === target) hideTipNow();
}

function onPointerDown(event) {
  if (event.pointerType === 'touch') {
    lastTouchDownAt = Date.now();
    cancelHover();
    cancelHold();
    clearSuppress();
    if (shownTarget) hideTipNow();
    const target = tipTargetFrom(event.target);
    holdTarget = target;
    holdStart = { x: event.clientX, y: event.clientY };
    holdTriggered = false;
    if (!target) return;
    holdTimer = setTimeout(() => {
      holdTimer = 0;
      if (!holdTarget || !holdTarget.isConnected) return;
      holdTriggered = true;
      suppressClick = true;
      showTip(holdTarget);
      if (suppressTimer) clearTimeout(suppressTimer);
      suppressTimer = setTimeout(() => {
        suppressTimer = 0;
        suppressClick = false;
      }, CLICK_SUPPRESS_MS);
    }, TOUCH_HOLD_MS);
    return;
  }
  if (event.pointerType === 'mouse' || event.pointerType === 'pen') {
    cancelHover();
    if (shownTarget) hideTipNow();
  }
}

function onPointerMove(event) {
  if (event.pointerType !== 'touch' || !holdTarget || holdTriggered) return;
  if (!holdStart) return;
  const dx = event.clientX - holdStart.x;
  const dy = event.clientY - holdStart.y;
  if (Math.hypot(dx, dy) > TOUCH_MOVE_TOLERANCE_PX) cancelHold();
}

function onPointerUp(event) {
  if (event.pointerType !== 'touch') return;
  if (holdTimer) {
    clearTimeout(holdTimer);
    holdTimer = 0;
  }
  const triggered = holdTriggered;
  holdTarget = null;
  holdStart = null;
  holdTriggered = false;
  if (triggered) hideTipSoon(TOUCH_RELEASE_HIDE_MS);
}

function onClickCapture(event) {
  if (!suppressClick) return;
  clearSuppress();
  event.preventDefault();
  event.stopPropagation();
}

function onContextMenu(event) {
  if (Date.now() - lastTouchDownAt > 1500) return;
  const target = tipTargetFrom(event.target);
  if (target) event.preventDefault();
}

function onFocusIn(event) {
  const target = tipTargetFrom(event.target);
  if (!target) return;
  let keyboardFocus = false;
  try {
    keyboardFocus = target.matches(':focus-visible');
  } catch (err) {
    keyboardFocus = false;
  }
  if (keyboardFocus) showTip(target);
}

function onFocusOut(event) {
  const target = tipTargetFrom(event.target);
  if (target && shownTarget === target) hideTipNow();
}

function onKeyDown(event) {
  if (event.key === 'Escape' && shownTarget) hideTipNow();
}

function onViewportChange() {
  if (shownTarget) hideTipNow();
}

export function initTips() {
  if (initialized) return;
  initialized = true;
  document.addEventListener('pointerover', onPointerOver);
  document.addEventListener('pointerout', onPointerOut);
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('pointermove', onPointerMove);
  document.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', onPointerUp, true);
  document.addEventListener('click', onClickCapture, true);
  document.addEventListener('contextmenu', onContextMenu);
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('focusout', onFocusOut);
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('scroll', onViewportChange, true);
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('blur', onViewportChange);
}
