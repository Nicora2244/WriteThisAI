// Small inline icon set (stroke icons, 16 px). Static strings only, so they are
// safe to assign with innerHTML. Elements opt in with data-icon="name".

const svg = (paths: string) =>
  `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

export const ICONS = {
  call: svg('<path d="M3 5a2 2 0 0 1 2-2h2l2 5-2.5 1.5a11 11 0 0 0 5 5L15 12l5 2v2a2 2 0 0 1-2 2A15 15 0 0 1 3 5z"/>'),
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  file: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>'),
  stop: svg('<rect x="6" y="6" width="12" height="12" rx="2"/>'),
  palette: svg('<circle cx="12" cy="12" r="9"/><path d="M12 3v18"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none"/>'),
  insert: svg('<path d="M12 5v14M5 12h14"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  copy: svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>'),
  translate: svg('<path d="M4 5h9M8.5 3v2M6 5c.5 3 2.5 6 6 8M12 5c-.5 3-3 6.5-7 8M13 21l4-10 4 10M14.5 17.5h5"/>'),
  check: svg('<path d="M5 12l4 4 10-10"/>'),
} as const;

export type IconName = keyof typeof ICONS;

/** Fills every <span data-icon="…"> under `root` with its icon. */
export function mountIcons(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
    const name = el.dataset.icon as IconName;
    if (name in ICONS) {
      el.innerHTML = ICONS[name];
      el.classList.add('ico');
    }
  });
}

/** A ready-made icon element for buttons built from code. */
export function icon(name: IconName): HTMLElement {
  const el = document.createElement('span');
  el.className = 'ico';
  el.innerHTML = ICONS[name];
  return el;
}
