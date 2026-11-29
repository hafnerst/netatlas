/**
 * Documentation links (`doc:`, model/doc-link.ts) in the UI: what the
 * pointer over a link icon shows, and the hyperlinks of the SVG export.
 * The scene's icon names its object (`data-doc-of`); the URL is always
 * taken from the model (docOf: validated and resolved there), never read
 * back from the page, so no text of the page can become an `href`.
 */
import { docOf, docRawOf } from '../diagram/doc-badges';
import { docOpenUrl } from '../model/doc-link';
import { Model } from '../model/types';
import { SVG_NS } from './dom';

/** The tooltip of `ref`'s link icon: the URL as configured, where it leads when that differs (a relative link), and what a click does. */
export function docTipLines(model: Model, ref: string, pageBase: string): string[] {
  const href = docOf(model, ref);
  const raw = docRawOf(model, ref) || href || '';
  const url = href ? docOpenUrl(href, pageBase) : null;
  if (!url) return [raw, 'Not an allowed link: only http:, https: and file: links open'];
  const lines = [raw];
  if (url !== raw) lines.push('Opens ' + url);
  lines.push('Click to open in a new tab');
  return lines;
}

/**
 * In an exported picture: every link icon becomes a hyperlink to its
 * object's URL (as the diagram has it: a relative link stays relative, to
 * where the file is kept), with the URL as its tooltip. An icon whose object
 * has no allowed http:, https: or file: link is left as it is, without a link.
 */
export function linkDocIcons(svg: Element, doc: Document, model: Model): number {
  const icons = svg.querySelectorAll('.doc-link[data-doc-of]');
  let n = 0;
  for (let i = 0; i < icons.length; i++) {
    const g = icons[i];
    const href = docOf(model, g.getAttribute('data-doc-of') || '');
    if (!href || !g.parentNode) continue;
    const a = doc.createElementNS(SVG_NS, 'a');
    a.setAttribute('href', href);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
    const title = doc.createElementNS(SVG_NS, 'title');
    title.textContent = href;
    a.appendChild(title);
    g.parentNode.insertBefore(a, g);
    a.appendChild(g);
    n++;
  }
  return n;
}
