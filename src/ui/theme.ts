// Three palettes, switched with data-pal on <html>. The choice is remembered
// on this browser (it is a preference, not call data).

export const PALETTES = [
  { id: 'midnight', label: 'Medianoche' },
  { id: 'ivory', label: 'Marfil' },
  { id: 'ember', label: 'Brasa' },
] as const;

export type PaletteId = (typeof PALETTES)[number]['id'];

const KEY = 'writethisai.palette';

export const isPalette = (v: unknown): v is PaletteId => PALETTES.some((p) => p.id === v);

export function loadPalette(): PaletteId {
  try {
    const v = localStorage.getItem(KEY);
    if (isPalette(v)) return v;
  } catch {
    /* storage unavailable */
  }
  return 'midnight';
}

export function applyPalette(id: PaletteId) {
  document.documentElement.dataset.pal = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* ignore */
  }
}

export const nextPalette = (id: PaletteId): PaletteId => PALETTES[(PALETTES.findIndex((p) => p.id === id) + 1) % PALETTES.length].id;

/** Wires a button that cycles through the palettes and names the next one in its tooltip. */
export function initTheme(btn: HTMLElement) {
  let current = loadPalette();
  const label = (id: PaletteId) => PALETTES.find((p) => p.id === id)!.label;
  const refresh = () => {
    document.documentElement.dataset.pal = current;
    btn.title = `Apariencia: ${label(current)}. Clic para pasar a ${label(nextPalette(current))}`;
  };
  refresh();
  btn.onclick = () => {
    current = nextPalette(current);
    applyPalette(current);
    refresh();
  };
}
