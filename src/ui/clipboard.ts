import { icon } from './icons.ts';

/** Copies text to the clipboard (with a fallback for browsers that block the async API). */
export async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/** Brief "copied" feedback on a button. With `withLabel` the content is swapped for a check and "Copiado". */
export function flashCopied(el: HTMLElement, withLabel = false) {
  const prev = el.innerHTML;
  el.classList.add('copied', 'ok');
  if (withLabel) el.replaceChildren(icon('check'), 'Copiado');
  setTimeout(() => {
    el.classList.remove('copied', 'ok');
    if (withLabel) el.innerHTML = prev;
  }, 1200);
}
