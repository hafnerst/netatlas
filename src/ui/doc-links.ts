/**
 * Documentation links (`doc:`, model/doc-link.ts) in the UI: what the
 * pointer over a link icon shows, and the hyperlinks of the SVG export.
 * The scene carries a link only as data (`data-doc`); this is the one place
 * that turns it into an `href`, and only after checking it again.
 */
import { docRawOf } from '../diagram/doc-badges';
import { docOpenUrl, docUrlProblem } from '../model/doc-link';
import { Model } from '../model/types';
import { SVG_NS } from './dom';

/** The tooltip of a link icon: the URL as configured, where it leads when that differs (a relative link), and what a click does. */
export function docTipLines(model: Model, ref: string, href: string, pageBase: string): string[] {
  const raw = docRawOf(model, ref) || href;
  const url = docOpenUrl(href, pageBase);
  if (!url) return [raw, 'Not an allowed link: only http:, https: and file: links open'];
  const lines = [raw];
  if (url !== raw) lines.push('Opens ' + url);
  lines.push('Click to open in a new tab');
  return lines;
}

/**
 * In an exported picture: every link icon becomes a hyperlink to its URL
 * (as the diagram has it: a relative link stays relative, to where the
 * file is kept), with the URL as its tooltip. An icon whose URL is not an
 * allowed http:, https: or file: link is left as it is, without a link.
 */
export function linkDocIcons(svg: Element, doc: Document): number {
  const icons = svg.querySelectorAll('.doc-link[data-doc]');
  let n = 0;
  for (let i = 0; i < icons.length; i++) {
    const g = icons[i];
    const href = (g.getAttribute('data-doc') || '').trim();
    if (docUrlProblem(href) || !g.parentNode) continue;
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
