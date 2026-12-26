// Self-test section "edit-categories": a device's form as categories (EDIT-UX) over edge-router: which categories a router and
// a Layer 2 switch have, that they arrive folded with a computed summary, the main toggles (what they write, that Off has
// no body and keeps the rows), the VLANs table, the filters, what opens a category, and a switch made unmanaged.
import { type SelfTestContext, tick } from './context';

export async function editCategories(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q, answerDialog } = ctx;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  const cats = (): string => all('#side-body .cat-wrap').map((x) => x.getAttribute('data-cat')).join();
  const cat = (k: string): HTMLElement => q(`#side-body .cat-wrap[data-cat="${k}"]`) as HTMLElement;
  const sum = (k: string): string => (cat(k).querySelector('.fold-sum') as HTMLElement).textContent || '';
  const open = (k: string): HTMLDetailsElement | null => cat(k).querySelector('details.cat') as HTMLDetailsElement | null;
  const press = async (sel: string): Promise<void> => {
    (q(sel) as HTMLElement).click();
    await tick(30);
  };
  const unfold = async (k: string): Promise<void> => {
    const d = open(k);
    if (d && !d.open) (d.firstElementChild as HTMLElement).click();
    await tick(20);
  };

  app.select('device:edge1', true);
  await tick(30);
  check('a router has its categories in order (what it is connected to last), each folded to one line, below Identity', cats() === 'ifaces,routing,netservices,policy,nat,config,other,connections' && all('#side-body details.cat').every((d) => !(d as HTMLDetailsElement).open) && !!q('#side-body section[data-group="identity"]'), cats());
  check('the summaries are computed: ports, protocols and the default route, rules', /4 ports · .*logical/.test(sum('ifaces')) && /^OSPF, VRRP · 3 static routes \(0\.0\.0\.0\/0 via /.test(sum('routing')) && /^default deny · stateful · 8 rules$/.test(sum('policy')) && /^2 rules · inside .* → outside /.test(sum('nat')), ['ifaces', 'routing', 'policy', 'nat'].map(sum).join(' | '));
  const tog = q('#side-body [data-cat="policy"] .feat-tog') as HTMLElement;
  check('a main toggle is a named switch beside the header, never inside its summary', tog.getAttribute('role') === 'switch' && tog.getAttribute('aria-checked') === 'true' && /: on$/.test(tog.getAttribute('aria-label') || '') && !tog.closest('summary') && !!tog.getAttribute('aria-describedby'));

  // off keeps the rows and has no body; on again is where it was
  const before = app.exportText();
  await press('#side-body [data-cat="policy"] .feat-tog');
  check('Off writes enabled: false, keeps the rows and leaves a header without a body', /policy:\n\s+enabled: false/.test(app.exportText()) && !open('policy') && sum('policy') === 'Off · 8 rules kept' && !!q('#side-body [data-cat="policy"] [data-act="rs-open"]'), sum('policy'));
  app.undo();
  await tick(30);
  check('… and one Undo takes it back byte for byte', app.exportText() === before);

  // the ⓘ: a press pins the explanation, Esc closes it
  const inf = q('#side-body [data-cat="nat"] .cat-info') as HTMLElement;
  const pop = doc.getElementById(inf.getAttribute('aria-controls') || '') as HTMLElement;
  inf.click();
  const pinned = !pop.hidden && inf.getAttribute('aria-expanded') === 'true';
  inf.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  check('a category’s ⓘ shows its explanation on a press, and Esc closes it', pinned && pop.hidden && inf.getAttribute('aria-expanded') === 'false');

  // what is inside
  await unfold('routing');
  check('Routing holds the protocols in use with a toggle each, where they run, and the static routes with the default first', all('#side-body [data-cat="routing"] [data-act="disable-service"][role="switch"]').length === 2 && !!q('#side-body [data-cat="routing"] .where-run') && /^0\.0\.0\.0\/0/.test((q('#side-body [data-list="routes"] > details.card .card-title') as HTMLElement).textContent || ''));
  app.select('device:sw1', true);
  await tick(30);
  check('a category opened on one device is open on the next, the others stay folded', !!open('routing') && (open('routing') as HTMLDetailsElement).open && !(open('config') as HTMLDetailsElement).open);
  (open('routing')!.firstElementChild as HTMLElement).click();
  await tick(20);

  // a Layer 2 switch
  check('a Layer 2 switch has Management instead of Routing, an ACL and no NAT', cats() === 'ifaces,routing,netservices,policy,config,other' && /Management/.test(cat('routing').textContent || '') && !cat('nat'), cats());
  check('a feature nobody stated is off, "not stated", without a body; nothing is written', sum('policy') === 'Off · not stated' && !open('policy') && (q('#side-body [data-cat="policy"] .feat-tog') as HTMLElement).getAttribute('data-state') === 'unstated');
  const sw0 = app.exportText();
  await press('#side-body [data-cat="policy"] .feat-tog');
  const da = q('#side-body [data-cat="policy"] [data-p$="\\"default_action\\"]"]') as HTMLSelectElement | null;
  check('On writes only that it is on, opens it, and the default action is asked for, not chosen', /policy:\s*(\{\s*enabled: true\s*\}|\n\s+enabled: true\n)/.test(app.exportText()) && !/sw1[\s\S]{0,900}default_action/.test(app.exportText().split('- id: sw1')[1].split('\n  - id: ')[0]) && !!open('policy') && (open('policy') as HTMLDetailsElement).open && !!da && da.value === '' && doc.activeElement === da, da ? `value "${da.value}", focus ${(doc.activeElement as HTMLElement).tagName}` : 'no field');
  app.undo();
  await tick(30);
  check('… and Undo restores the model byte for byte', app.exportText() === sw0);

  await unfold('ifaces');
  const rows = all('#side-body .vlan-table tbody tr');
  check('the VLANs table has a row per VLAN with its network, ports and snooping toggle', rows.length === 2 && rows.every((r) => !!r.querySelector('[data-act="snoop"][role="switch"]')) && /trunk|access/.test(rows[0].textContent || ''), rows.map((r) => r.textContent).join(' | '));
  const portCard = q('#side-body [data-list="interfaces"] > details.card') as HTMLDetailsElement;
  (portCard.firstElementChild as HTMLElement).click();
  await tick(20);
  check('a Layer 2 switch’s port offers no address, VRF or IPv6; its own settings are one fold line', !portCard.querySelector('[data-p$="\\"ip\\"]"], [data-act="dhcp"], [data-p$="\\"vrf\\"]"], [data-p$="\\"ipv6\\"]"]') && /^Port configuration · \d+ set/.test((portCard.querySelector('details.port-config > summary') as HTMLElement).textContent || ''));
  const s0 = app.exportText();
  const first = q('#side-body [data-act="snoop"]') as HTMLElement;
  const was = first.getAttribute('aria-checked');
  first.click();
  await tick(30);
  check('a snooping toggle writes the VLAN’s choice; the table shows it', app.exportText() !== s0 && (q('#side-body [data-act="snoop"]') as HTMLElement).getAttribute('aria-checked') !== was);
  app.undo();
  await tick(30);
  const vlan = (q('#side-body [data-act="vlan-ports"]') as HTMLElement).getAttribute('data-vlan');
  await press('#side-body [data-act="vlan-ports"]');
  const hid = all('#side-body [data-list="interfaces"] > details.card[data-cf-hidden]').length;
  const shown = all('#side-body [data-list="interfaces"] > details.card:not([data-cf-hidden])');
  check('pressing a VLAN shows only its ports, says so, and writes nothing', app.exportText() === s0 && shown.length > 0 && shown.length + hid === 4 && new RegExp(`^${shown.length} of 4 ports$`).test((q('#side-body .cf-count') as HTMLElement).textContent || '') && !!q('#side-body .cf-vlan'), `VLAN ${vlan}: ${shown.length} shown, ${hid} hidden`);
  await press('#side-body .cf-vlan');
  check('… its chip shows every port again', !all('#side-body [data-cf-hidden]').length);

  // a diagram selection opens the category around it
  (open('ifaces')!.firstElementChild as HTMLElement).click();
  await tick(20);
  const port = portCard.getAttribute('data-iface');
  app.select(`iface:sw1:${port}`, true);
  await tick(40);
  const target = q('#side-body details.card.sel-mark') as HTMLElement | null;
  check('selecting a port opens Interfaces & VLANs and its card', !!open('ifaces') && (open('ifaces') as HTMLDetailsElement).open && !!target && target.getAttribute('data-iface') === port);

  // unmanaged
  app.select('device:sw1', true);
  await tick(30);
  const m0 = app.exportText();
  (q('#side-body .switch-kind input[value="unmanaged"]') as HTMLElement).click();
  await tick(30);
  const asked = ((q('#modal') as HTMLElement).textContent || '').slice(0, 300);
  await answerDialog('cancel');
  await tick(30);
  check('making a switch with VLANs unmanaged asks first and lists what goes; Cancel changes nothing', /Make sw1 an unmanaged switch\?/.test(asked) && /VLANs of 4 ports/.test(asked) && app.exportText() === m0 && (q('#side-body .switch-kind input[value="l2"]') as HTMLInputElement).checked, asked);
  (q('#side-body .switch-kind input[value="unmanaged"]') as HTMLElement).click();
  await tick(30);
  await answerDialog('go');
  await tick(30);
  const um = app.exportText().split('- id: sw1')[1].split('\n  - id: ')[0];
  check('an unmanaged switch has Identity, Ports and Simulation & attributes only, and its Objects row says UM', /unmanaged: true/.test(um) && !/vlans:|igmp_mld_snooping/.test(um) && cats() === 'ifaces,other' && /^Ports/.test((cat('ifaces').querySelector('h4') as HTMLElement).textContent || '') && !q('#side-body .vlan-table') && !!q('#outline-body .ol-layer.um'), cats());
  app.undo();
  await tick(30);
  check('… and one Undo brings everything back byte for byte', app.exportText() === m0);

  // the filters appear from eight entries on
  check('four ports have no filter box', !q('#side-body .cf-text'));
  app.loadExampleNamed('vlan-ports.yaml');
  await tick(60);
  app.select('device:acc1', true);
  await tick(30);
  await unfold('ifaces');
  const box = q('#side-body .cf-text') as HTMLInputElement | null;
  const cards = all('#side-body [data-list="interfaces"] > details.card').length;
  check('a switch with many ports has a filter box with chips only for the kinds it has', !!box && cards >= 8 && all('#side-body .cf-chip').length >= 3 && !!q('#side-body [data-cf-kind="trunk"]'), `${cards} ports, ${all('#side-body .cf-chip').map((x) => x.textContent).join(', ')}`);
  const count = (): number => all('#side-body [data-list="interfaces"] > details.card:not([data-cf-hidden])').length;
  (q('#side-body [data-cf-kind="trunk"]') as HTMLElement).click();
  const trunks = count();
  check('the Trunk chip leaves only the trunks', trunks > 0 && trunks < cards && (q('#side-body [data-cf-kind="trunk"]') as HTMLElement).getAttribute('aria-pressed') === 'true', `${trunks} of ${cards}`);
  (q('#side-body [data-cf-kind=""]') as HTMLElement).click();
  if (box) {
    box.value = 'no such port';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    const none = count();
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    check('typing filters by words, Esc in the box clears it', none === 0 && count() === cards && box.value === '', `${none}, then ${count()}`);
  }
}
