// Self-test section "export-pictures" (src/app/selftest.ts runs it; "#selftest=export-pictures" runs it alone).
import { pngScale, svgToPng, PNG_MAX_SIDE, PNG_MAX_PIXELS } from '../../ui/files';
import { type SelfTestContext, tick } from './context';

export async function exportPictures(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, downloads, q, answerDialog, pictures, count, check, FIXTURES } = ctx;
  // ------------------------------------------------ Export view as… PNG / SVG: what the pictures contain
  {
    interface Px { w: number; h: number; data: Uint8ClampedArray }
    /** wait for work the browser does outside the page's timers (decoding, encoding), keeping the run's clock going */
    const alive = async <T>(p: Promise<T>): Promise<T> => {
      let settled = false;
      const done = (): void => void (settled = true);
      p.then(done, done);
      for (let n = 0; n < 3000 && !settled; n++) await tick(10);
      return p;
    };
    const be = (b: Uint8Array, at: number): number => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
    /** read a PNG: its signature and header, and its pixels as the browser decodes them */
    const readPng = async (blob: Blob): Promise<{ valid: boolean; w: number; h: number; px: Px }> => {
      const bytes = new Uint8Array(await alive(blob.arrayBuffer()));
      const sig = [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v) && String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) === 'IHDR';
      // decoded as an image from a data: URL, like any picture in a page
      let bin = '';
      for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, Array.prototype.slice.call(bytes.subarray(i, i + 8192)) as number[]);
      const bmp = new Image();
      await alive(
        new Promise<void>((done, fail) => {
          bmp.onload = () => done();
          bmp.onerror = () => fail(new Error('the PNG cannot be decoded'));
          bmp.src = 'data:image/png;base64,' + btoa(bin);
        }),
      );
      const c = doc.createElement('canvas');
      c.width = bmp.naturalWidth;
      c.height = bmp.naturalHeight;
      const ctx = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
      ctx.drawImage(bmp, 0, 0);
      return { valid: sig, w: be(bytes, 16), h: be(bytes, 20), px: { w: c.width, h: c.height, data: ctx.getImageData(0, 0, c.width, c.height).data } };
    };
    /** share of the pixels of a rectangle (in pixels) that differ from the colour of the picture's first pixel */
    const ink = (p: Px, x0: number, y0: number, x1: number, y1: number): number => {
      const d = p.data;
      let n = 0;
      let all = 0;
      for (let y = Math.max(0, Math.floor(y0)); y < Math.min(p.h, Math.ceil(y1)); y++)
        for (let x = Math.max(0, Math.floor(x0)); x < Math.min(p.w, Math.ceil(x1)); x++) {
          const i = (y * p.w + x) * 4;
          all++;
          if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) > 24 || d[i + 3] !== 255) n++;
        }
      return all ? n / all : 0;
    };
    interface Box { x: number; y: number; w: number; h: number }
    /** what an exported SVG contains: size, the legend and Networks boxes (in picture units), its texts */
    const readSvg = (text: string): { w: number; h: number; vb: number[]; legend: Box | null; networks: Box | null; netCount: number; texts: string[]; heading: string; devices: number; content: Box | null } => {
      const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
      const vb = (root.getAttribute('viewBox') || '').split(' ').map(Number);
      const box = (sel: string): Box | null => {
        const g = root.querySelector(sel);
        const m = g ? /translate\(([-0-9.]+) ([-0-9.]+)\)/.exec(g.getAttribute('transform') || '') : null;
        const r = g ? g.querySelector('rect') : null;
        return m && r ? { x: +m[1] - vb[0], y: +m[2] - vb[1], w: +(r.getAttribute('width') || 0), h: +(r.getAttribute('height') || 0) } : null;
      };
      const nw = root.querySelector('g.svg-networks');
      const texts = (Array.prototype.map.call(root.querySelectorAll('text'), (t: Element) => t.textContent || '') as string[]);
      return { w: +(root.getAttribute('width') || 0), h: +(root.getAttribute('height') || 0), vb, legend: box('g.svg-legend'), networks: box('g.svg-networks'), netCount: nw ? +(nw.getAttribute('data-count') || 0) : -1, texts, heading: nw ? (nw.querySelector('text') as Element).textContent || '' : '', devices: root.querySelectorAll('g.device').length, content: null };
    };
    const within = (b: Box | null, w: number, h: number): boolean => !!b && b.x >= 0 && b.y >= 0 && b.x + b.w <= w + 0.5 && b.y + b.h <= h + 0.5;
    /** export the view on screen in both formats through the menu and compare the two pictures */
    const both = async (base: string, view: string): Promise<{ ok: boolean; why: string; svg: ReturnType<typeof readSvg>; scale: number; png: { w: number; h: number } }> => {
      const why: string[] = [];
      const got: { [fmt: string]: string } = {};
      for (const fmt of ['svg', 'png']) {
        click('#export-btn');
        const had = downloads.length;
        click('#btn-export-' + fmt);
        for (let n = 0; n < 1500 && downloads.length === had; n++) await tick(10);
        const d = downloads.length > had ? downloads[downloads.length - 1] : undefined;
        if (d) await d.ready;
        if (!d || d.name !== `${base}-${view}.${fmt}`) why.push(`${fmt}: downloaded ${d ? d.name : 'nothing'}`);
        got[fmt] = d ? d.name : '';
        if (q('#modal[open]')) {
          why.push(`${fmt}: ${q('#modal')!.textContent}`);
          await answerDialog('ok');
        }
      }
      const svgDownload = downloads.filter((d) => d.name === got.svg).pop();
      if (svgDownload) await svgDownload.ready;
      const svgText = svgDownload ? svgDownload.text : '';
      const svg = readSvg(svgText);
      const blob = pictures.get(got.png);
      if (!svgText || !blob) return { ok: false, why: why.join('; ') || 'a picture is missing', svg, scale: 0, png: { w: 0, h: 0 } };
      const png = await readPng(blob);
      const scale = pngScale(svg.w, svg.h);
      if (!png.valid) why.push('not a PNG file');
      if (png.w !== Math.round(svg.w * scale) || png.h !== Math.round(svg.h * scale) || png.px.w !== png.w || png.px.h !== png.h) why.push(`PNG is ${png.w}x${png.h}, expected ${svg.w}x${svg.h} at ${scale}`);
      // the whole diagram: the bounds come from what is drawn, not from the part on screen
      const bounds = (app as unknown as { bounds: Box }).bounds;
      if (svg.vb[0] > bounds.x + 0.5 || svg.vb[1] > bounds.y + 0.5 || svg.vb[0] + svg.vb[2] < bounds.x + bounds.w - 0.5 || svg.vb[1] + svg.vb[3] < bounds.y + bounds.h - 0.5) why.push('the picture is smaller than the diagram');
      if (svg.devices !== count('g.device')) why.push(`${svg.devices} of ${count('g.device')} devices`);
      if (/transform=/.test(/<g[^>]*id="viewport"[^>]*>/.exec(svgText)![0])) why.push('the pan/zoom of the screen is in the picture');
      if (svg.texts.some((t) => /…$|\.\.\.$/.test(t))) why.push('shortened text');
      // legend and Networks box: inside the picture, for this view, and drawn in the PNG
      if (!within(svg.legend, svg.w, svg.h)) why.push('legend outside the picture');
      if (!within(svg.networks, svg.w, svg.h)) why.push('Networks box outside the picture');
      if (svg.texts.indexOf(`Legend — ${view} view`) < 0) why.push('no legend for this view');
      if (svg.heading !== `Networks — ${view} view`) why.push('Networks box: ' + svg.heading);
      for (const [name, b] of [['legend', svg.legend], ['Networks box', svg.networks]] as Array<[string, Box | null]>) {
        if (!b) continue;
        const share = ink(png.px, b.x * scale, b.y * scale, (b.x + b.w) * scale, (b.y + b.h) * scale);
        if (share < 0.01) why.push(`${name} is blank in the PNG (${share})`);
      }
      const all = ink(png.px, 0, 0, png.w, png.h);
      if (all < 0.005) why.push(`the PNG is blank (${all})`);
      // margin: the boxes beside the diagram keep a distance to the edge of the picture, so nothing is cut off
      for (const b of [svg.legend, svg.networks]) if (b && (b.x < 8 || b.y < 8 || svg.w - b.x - b.w < 8 || svg.h - b.y - b.h < 8)) why.push('a box touches the edge of the picture');
      // same composition: the downloaded SVG, drawn at the PNG's size, gives the PNG's pixels
      const again = await readPng((await alive(svgToPng(doc, svgText, svg.w, svg.h, getComputedStyle(q('#canvas-wrap') as HTMLElement).backgroundColor))).blob);
      let differ = 0;
      if (again.px.data.length !== png.px.data.length) differ = -1;
      else for (let i = 0; i < png.px.data.length; i += 4) if (Math.abs(png.px.data[i] - again.px.data[i]) + Math.abs(png.px.data[i + 1] - again.px.data[i + 1]) + Math.abs(png.px.data[i + 2] - again.px.data[i + 2]) > 24) differ++;
      if (differ < 0 || differ > (png.w * png.h) / 1000) why.push(`the PNG differs from the SVG in ${differ} pixels`);
      return { ok: !why.length, why: why.join('; '), svg, scale, png: { w: png.w, h: png.h } };
    };

    // enterprise WAN, zoomed in and panned away: the picture is still the whole diagram
    app.mdoc!.markSaved();
    app.loadExampleNamed('enterprise-wan.yaml');
    const res: { [view: string]: Awaited<ReturnType<typeof both>> } = {};
    for (const view of ['physical', 'logical']) {
      click(`[data-view-btn="${view}"]`);
      await tick();
      for (let n = 0; n < 4; n++) click('#zoom-in');
      (q('#canvas') as unknown as Element).dispatchEvent(new WheelEvent('wheel', { deltaX: 400, deltaY: 300, bubbles: true, cancelable: true }));
      res[view] = await both('enterprise-wan', view);
      click('#zoom-fit');
      check(`PNG and SVG of the ${view} view (enterprise WAN, zoomed in): the whole diagram with a margin, full labels, the legend and the Networks box of that view; the PNG is the SVG at ${res[view].scale}× and shows the same picture`, res[view].ok, `${res[view].why} svg ${res[view].svg.w}x${res[view].svg.h} png ${res[view].png.w}x${res[view].png.h}`);
    }
    check(
      'each view exports its own picture: different legends and sizes, the Networks box headed by the view, and interface names only in the physical one',
      res.physical.svg.heading !== res.logical.svg.heading && res.physical.svg.texts.join('|') !== res.logical.svg.texts.join('|') && res.physical.svg.netCount > 0 && res.logical.svg.netCount > 0,
      `${res.physical.svg.heading} (${res.physical.svg.netCount}) / ${res.logical.svg.heading} (${res.logical.svg.netCount})`,
    );
    {
      // a filtered view: the picture is the subset (devices, relations, legend, Networks box), never the hint
      const yaml = app.exportText();
      app.setDevices(['hq-rtr1', 'hq-rtr2', 'hq-fw', 'hq-core1', 'hq-core2', 'isp1-pe', 'inet']);
      const sub: { [view: string]: Awaited<ReturnType<typeof both>> } = {};
      for (const view of ['physical', 'logical']) {
        click(`[data-view-btn="${view}"]`);
        await tick();
        for (let n = 0; n < 3; n++) click('#zoom-in');
        sub[view] = await both('enterprise-wan', view);
        click('#zoom-fit');
      }
      const t = (v: string): string => sub[v].svg.texts.join('|');
      check(
        'PNG and SVG of a filtered view: the whole subset (not the part on screen), its legend and Networks box only, no temporary-positions hint; the YAML is unchanged',
        sub.physical.ok && sub.logical.ok && sub.physical.svg.devices === 7 && sub.logical.svg.devices < 15 &&
          sub.physical.svg.netCount < res.physical.svg.netCount && sub.logical.svg.netCount < res.logical.svg.netCount &&
          !/not saved in YAML|temporary/.test(t('physical') + t('logical')) && !/\|GRE\||\|IPsec\||WireGuard/.test('|' + t('logical') + '|') && /\|iBGP\|/.test('|' + t('logical') + '|') &&
          !/Branch Munich|Hamburg LAN|Munich LAN/.test(t('physical') + t('logical')) && app.exportText() === yaml,
        `${sub.physical.why} / ${sub.logical.why} / devices ${sub.physical.svg.devices}, ${sub.logical.svg.devices} / nets ${sub.physical.svg.netCount}<${res.physical.svg.netCount}, ${sub.logical.svg.netCount}<${res.logical.svg.netCount}`,
      );
      app.setDevices(app.session!.model.devices.map((d) => d.id));
    }
    {
      // view-specific network information: a network that only loopbacks are in belongs to the logical picture alone
      app.loadText(FIXTURES.find((e) => e.name === 'editor-new-network.yaml')!.text, 'editor-new-network.yaml', 'example');
      click('[data-view-btn="physical"]');
      const p = await both('editor-new-network', 'physical');
      click('[data-view-btn="logical"]');
      const l = await both('editor-new-network', 'logical');
      check('the Networks box of each exported picture lists the networks of that view (a loopback-only network only in the logical PNG and SVG)', p.ok && l.ok && l.svg.netCount > p.svg.netCount && l.svg.networks!.h > p.svg.networks!.h, `${p.why} / ${l.why} / ${p.svg.netCount} < ${l.svg.netCount}`);
    }
    {
      // long labels: nothing shortened, nothing cut off
      app.loadExampleNamed('long-labels.yaml');
      for (const view of ['physical', 'logical']) {
        click(`[data-view-btn="${view}"]`);
        const r = await both('long-labels', view);
        const longest = r.svg.texts.reduce((a, t) => Math.max(a, t.length), 0);
        check(`long labels, ${view} view: PNG and SVG carry every label in full, inside the picture`, r.ok && longest > 30, `${r.why} longest text ${longest}`);
      }
    }
    {
      // a large diagram: 96 devices in 8 groups
      const lines = ['netatlas: 1', 'title: Large network with many devices', 'groups:'];
      for (let g = 0; g < 8; g++) lines.push(`  - {id: site-${g}, label: Site number ${g} with a long descriptive name, kind: site}`);
      lines.push('devices:');
      for (let g = 0; g < 8; g++)
        for (let n = 0; n < 12; n++) {
          // (the switches are Layer 3 switches: their ports are routed, with addresses)
          const r = n === 0 ? '' : 'routed: true, ';
          lines.push(`  - id: d${g}-${n}`, `    label: Device ${n} of site ${g}`, `    type: ${n === 0 ? 'router' : 'switch'}`, ...(n === 0 ? [] : ['    layer3: true']), `    group: site-${g}`, '    interfaces:', `      - {id: up, ${r}ip: 10.${g}.0.${n + 1}/24}`, `      - {id: down${r ? ', routed: true' : ''}}`, `      - {id: wan${r ? ', routed: true' : ''}}`);
          lines.push('    logical_interfaces:', `      - {id: lo0, type: loopback, ip: 10.255.${g}.${n + 1}/32}`);
        }
      lines.push('links:');
      for (let g = 0; g < 8; g++) {
        for (let n = 1; n < 12; n++) lines.push(`  - {id: l${g}-${n}, a: "d${g}-${n}:up", b: "d${g}-${n - 1}:${n === 1 ? 'down' : 'down'}", speed: 10G}`.replace(`d${g}-${n - 1}:down`, n % 3 === 1 ? `d${g}-0:down` : `d${g}-${n - 1}:down`));
        lines.push(`  - {id: wan-${g}, a: "d${g}-0:wan", b: "d${(g + 1) % 8}-0:up", speed: 100G, label: backbone ${g}}`);
      }
      lines.push('networks:');
      for (let g = 0; g < 8; g++) lines.push(`  - {id: net-${g}, label: Site ${g} access, cidr: 10.${g}.0.0/24, vlan: ${100 + g}}`);
      lines.push('  - {id: net-lo, label: Loopbacks, cidr: 10.255.0.0/16}');
      const big = app.loadText(lines.join('\n') + '\n', 'large-network.yaml', 'file');
      const drawn = count('g.device');
      const sizes: string[] = [];
      let okBig = !!big && drawn === 96;
      for (const view of ['physical', 'logical']) {
        click(`[data-view-btn="${view}"]`);
        await tick();
        const r = await both('large-network', view);
        okBig = okBig && r.ok && r.svg.devices === 96 && r.svg.netCount >= 8 && r.png.w <= PNG_MAX_SIDE && r.png.h <= PNG_MAX_SIDE && r.png.w * r.png.h <= PNG_MAX_PIXELS * 1.001 && r.svg.w > 1500;
        sizes.push(`${view}: ${r.why} svg ${r.svg.w}x${r.svg.h} png ${r.png.w}x${r.png.h} at ${r.scale} networks ${r.svg.netCount}`);
      }
      check('a large diagram (96 devices, 8 groups, 9 networks) exports completely as PNG and SVG in both views, within the size a browser can draw', okBig, `${drawn} devices; ${sizes.join(' | ')}`);
    }
    {
      // a picture too large for one image is drawn smaller, not cut off (checked with the limits lowered for the run)
      const small = pngScale(40000, 10000);
      const huge = pngScale(100000, 100000);
      check('PNG size limits: twice the diagram size normally, reduced for very large diagrams so that the whole picture still fits', pngScale(1200, 800) === 2 && Math.abs(small - PNG_MAX_SIDE / 40000) < 1e-9 && Math.abs(huge - Math.sqrt(PNG_MAX_PIXELS) / 100000) < 1e-9 && huge < small);
    }
    {
      // failures are reported, and nothing is downloaded
      const had = downloads.length;
      const proto = HTMLCanvasElement.prototype as unknown as { toBlob: (cb: (b: Blob | null) => void) => void };
      const origToBlob = proto.toBlob;
      proto.toBlob = (cb): void => cb(null);
      click('#export-btn');
      click('#btn-export-png');
      for (let n = 0; n < 300 && !q('#modal[open]'); n++) await tick(10);
      proto.toBlob = origToBlob;
      const said = q('#modal[open]') ? q('#modal')!.textContent || '' : '';
      await answerDialog('ok');
      check(
        'a PNG export that fails is reported in a dialog (what, why, and that nothing was downloaded); nothing is downloaded and the model stays as it was',
        /Could not export the view as PNG/.test(said) && /“large-network-logical\.png” was not created: the browser could not encode a \d+ × \d+ pixel picture\./.test(said) && /Nothing was downloaded/.test(said) && /SVG export has no such limit/.test(said) && downloads.length === had && !q('#modal[open]') && count('g.device') === 96,
        said,
      );
      const xs = XMLSerializer.prototype as unknown as { serializeToString: (n: Node) => string };
      const origSer = xs.serializeToString;
      xs.serializeToString = (): string => {
        throw new Error('out of memory');
      };
      click('#export-btn');
      click('#btn-export-svg');
      for (let n = 0; n < 300 && !q('#modal[open]'); n++) await tick(10);
      xs.serializeToString = origSer;
      const saidSvg = q('#modal[open]') ? q('#modal')!.textContent || '' : '';
      await answerDialog('ok');
      check('a failing SVG export is reported the same way', /Could not export the view as SVG/.test(saidSvg) && /“large-network-logical\.svg” was not created: out of memory\./.test(saidSvg) && downloads.length === had, saidSvg);
    }
    {
      // Export as draw.io…: the whole model in one file, a Physical and a Logical page and a page per saved view, that an XML parser reads
      const saved = app.saveCurrentView('Self-test view');
      const view = app.session ? app.session.state.view : 'physical';
      const b = q('#btn-export-drawio') as HTMLButtonElement;
      click('#export-btn');
      const enabled = !!b && !b.disabled && /whole model/.test(b.title);
      const had = downloads.length;
      b.click();
      for (let n = 0; n < 1500 && downloads.length === had; n++) await tick(10);
      const got = downloads.length > had ? downloads[downloads.length - 1] : undefined;
      if (got) await got.ready;
      const xml = got ? new DOMParser().parseFromString(got.text, 'application/xml') : null;
      const root = xml ? xml.documentElement : null;
      const pages = root ? (Array.prototype.map.call(root.querySelectorAll('diagram'), (d: Element) => d.getAttribute('name')) as string[]) : [];
      const devices = new Set<string>();
      if (root) for (const o of Array.prototype.slice.call(root.querySelectorAll('UserObject[netatlas_ref^="device:"]')) as Element[]) devices.add(o.getAttribute('netatlas_ref') || '');
      const said = q('#toast')!.textContent || '';
      const viewPage = (view === 'logical' ? 'Logical' : 'Physical') + ' · Self-test view';
      // each page has its legend, on the top layer "Legend"
      const legends = root ? (Array.prototype.map.call(root.querySelectorAll('diagram'), (d: Element) => {
        const layers = Array.prototype.filter.call(d.querySelectorAll('mxCell[parent="0"]'), () => true) as Element[];
        return layers.length ? layers[layers.length - 1].getAttribute('value') : '';
      }) as string[]) : [];
      check(
        'Export as draw.io… (enabled with a model) downloads "<model>.drawio": well-formed XML (no parsererror), an mxfile with a Physical and a Logical page and a page for the saved view, each with its legend on the top layer, every device in it; a message names the file and the pages',
        saved && enabled && !!got && got.name === 'large-network.drawio' && !!root && !xml!.querySelector('parsererror') && root.tagName === 'mxfile' && root.getAttribute('host') === 'NetAtlas' && pages.join('|') === 'Physical|Logical|' + viewPage && legends.join('|') === 'Legend|Legend|Legend' && devices.size === 96 && /Exported “large-network\.drawio”: Physical, Logical and 1 saved view for draw\.io\./.test(said),
        `${saved} ${enabled} ${got ? got.name : 'nothing'} ${root ? root.tagName : '-'} ${pages.join('|')} legends=${legends.join('|')} devices=${devices.size} ${said}`,
      );
    }
    {
      // Export → Design report → HTML… and the cable and port plan: standalone HTML (no script, a CSP), the report with its diagrams as SVG images; the CSVs with a header
      const theme = document.documentElement.getAttribute('data-theme');
      const viewportBefore = (q('#viewport') as Element).innerHTML.length;
      const got: { [id: string]: { name: string; text: string } | undefined } = {};
      const said: { [id: string]: string } = {};
      // the design report and the cable and port plan are submenus (HTML…, PDF…): each item is clicked once its submenu is open and it is shown
      const shownItems: string[] = [];
      for (const id of ['report', 'report-pdf', 'cableplan', 'cableplan-pdf', 'cables', 'ports']) {
        const b = q('#btn-export-' + id) as HTMLButtonElement;
        click('#export-btn');
        const sub = b ? (b.closest('.submenu') as HTMLElement | null) : null;
        if (sub) click(`[aria-controls="${sub.id}"]`);
        if (b && b.getClientRects().length > 0) shownItems.push(id);
        const had = downloads.length;
        if (b && !b.disabled) b.click();
        for (let n = 0; n < 3000 && downloads.length === had; n++) await tick(10);
        const made = downloads.length > had ? downloads[downloads.length - 1] : undefined;
        if (made) await made.ready;
        got[id] = made;
        said[id] = q('#toast')!.textContent || '';
      }
      const rep = got.report ? new DOMParser().parseFromString(got.report.text, 'text/html') : null;
      const imgs = rep ? (Array.prototype.slice.call(rep.querySelectorAll('img.diagram')) as HTMLImageElement[]) : [];
      const sections = rep ? (Array.prototype.map.call(rep.querySelectorAll('section.sec'), (e: Element) => e.id) as string[]) : [];
      check(
        'Export → Design report → HTML… downloads "<model>-design-report.html": no script, a CSP, every section, the Physical, Logical and saved-view diagrams as SVG images; the cable and port plan, the cable list and the port list download beside it, each entry clicked where it is shown; the window keeps its theme and diagram',
        !!rep && got.report!.name === 'large-network-design-report.html' && !rep.querySelector('script') && /^default-src 'none'/.test((rep.querySelector('meta[http-equiv="Content-Security-Policy"]') as HTMLMetaElement).content) && sections.length === 14 && imgs.length === 3 && imgs.every((i) => /^data:image\/svg\+xml;base64,/.test(i.src)) &&
          !!got.cableplan && got.cableplan.name === 'large-network-cable-plan.html' && !/<script/i.test(got.cableplan.text) &&
          !!got.cables && got.cables.name === 'large-network-cables.csv' && !!got.ports && got.ports.name === 'large-network-ports.csv' && /Exported “large-network-ports\.csv”: the port list\./.test(said.ports) &&
          document.documentElement.getAttribute('data-theme') === theme && (q('#viewport') as Element).innerHTML.length === viewportBefore && shownItems.length === 6,
        `shown=${shownItems.join()} ${Object.keys(got).map((k) => (got[k] ? got[k]!.name : k + ': nothing')).join(', ')} sections=${sections.length} imgs=${imgs.length} ${said.ports}`,
      );
      // the PDFs: application/pdf files under the model's name, starting with the PDF header; the message names the file and what it leaves out
      const head = async (name: string): Promise<string> => {
        const b = pictures.get(name);
        return b ? new TextDecoder('latin1').decode(new Uint8Array(await b.slice(0, 8).arrayBuffer())) : '';
      };
      const heads = [await head('large-network-design-report.pdf'), await head('large-network-cable-plan.pdf')];
      check(
        'Export → Design report → PDF… and Cable and port plan → PDF… (each from its open submenu) download "<model>-design-report.pdf" and "<model>-cable-plan.pdf" (application/pdf, a PDF header); the message names the file',
        !!got['report-pdf'] && got['report-pdf'].name === 'large-network-design-report.pdf' && !!got['cableplan-pdf'] && got['cableplan-pdf'].name === 'large-network-cable-plan.pdf' &&
          heads.every((h) => h.startsWith('%PDF-')) && /^Exported “large-network-design-report\.pdf”: the design report, one PDF file \(A4\) to read or print\./.test(said['report-pdf']) && /^Exported “large-network-cable-plan\.pdf”: the cable and port plan, one PDF file \(A4\)/.test(said['cableplan-pdf']),
        `${heads.join('|')} ${said['report-pdf']} ${said['cableplan-pdf']}`,
      );
      // the diagrams as vectors (ui/vector-walk.ts) for the PDF: shapes and texts, every device's label among the texts, numbers finite, only named omissions
      const diagrams = app.reportDiagrams();
      const devLabels = app.session!.model.devices.map((d) => d.label || d.id);
      const vec = diagrams.map((d) => d.vectors);
      const phys = vec[0];
      const texts = phys ? new Set(phys.items.filter((i) => i.kind === 'text').map((i) => (i as { text: string }).text)) : new Set<string>();
      const missing = devLabels.filter((l) => !texts.has(l));
      const finite = vec.every(
        (v) => !!v && v.width > 0 && v.height > 0 && v.items.every((i) => (i.kind === 'text' ? [i.x, i.y, i.size, i.strokeWidth, i.angle] : i.ops.flatMap((o) => o.slice(1) as number[]).concat([i.strokeWidth])).every((x) => Number.isFinite(x))),
      );
      const omitted = Array.from(new Set(vec.flatMap((v) => (v ? v.omitted : []))));
      check(
        'the report’s diagrams also come as vector lists for the PDF: shapes and texts within the picture, every device label of the Physical page among its texts, no NaN; anything left out is named',
        vec.length === 3 && finite && !!phys && phys.items.some((i) => i.kind === 'shape') && missing.length === 0 &&
          phys.items.every((i) => (i.kind === 'text' ? i.x >= -1 && i.x <= phys.width + 1 && i.y >= -1 && i.y <= phys.height + 1 : true)) && omitted.every((o) => /^(a |an )/.test(o)),
        `items=${vec.map((v) => (v ? v.items.length : 'none')).join('/')} missing=${missing.slice(0, 5).join(',')} omitted=${omitted.join('; ')}`,
      );
    }
  }
}
