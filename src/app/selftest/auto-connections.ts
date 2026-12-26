// Self-test section "auto-connections": what settings and services imply is drawn dashed in the Logical view (both themes,
// never the Physical one, gone with the switch), explained in its card, kept as a relation in one undo step, added to by
// + Add server, and marked per row in the communication matrix, where one press writes the relation.
import { type SelfTestContext, tick } from './context';

const srv = (id: string, n: number, more = ''): string => `  - {id: ${id}, type: server, interfaces: [{id: e0, ip: 10.0.0.${n}/24}]${more}}\n`;
const MODEL = `netatlas: 1
devices:
  - id: core1
    type: router
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
    settings: {logging: {syslog_servers: [10.0.0.11, 10.0.0.99]}}
    policy: {enabled: true, default_action: deny}
    communication_matrix:
      - {id: cm-1, s-host: web1, d-host: db1, p-type: TCP, d-port: "5432", dir: UNI, action: ACCEPT}
      - {id: cm-2, s-host: core1, d-host: log1, p-type: UDP, d-port: "514", dir: UNI, action: ACCEPT}
      - {id: cm-3, s-host: ANY, d-host: db1, p-type: TCP, d-port: "22", dir: UNI, action: DENY}
${srv('log1', 11, ', services: {syslog: {}}')}${srv('web1', 21)}${srv('db1', 22)}networks: [{id: lan, cidr: 10.0.0.0/24}]
`;
const SYSLOG = 'auto:syslog:core1>log1';

export async function autoConnections(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q, count } = ctx;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  const rels = (): string => app.mdoc!.result.model!.relations.map((r) => r.id).join();
  const lines = (): string => all('#viewport .auto-conn').map((e) => e.getAttribute('data-ref') || '').join();

  app.loadText(MODEL, 'auto-connections.yaml', 'file');
  app.setView('logical');
  await tick(30);
  check('the setting draws one line, and nothing is written', lines() === SYSLOG && !app.mdoc!.canUndo(), lines());
  const win = doc.defaultView as Window;
  const paint = (): string => {
    const p = q('#viewport .auto-line');
    return p ? `${win.getComputedStyle(p).stroke} ${win.getComputedStyle(p).strokeDasharray}` : 'none';
  };
  const dark = paint();
  app.theme.set('light');
  await tick(10);
  const light = paint();
  app.theme.set('dark');
  check('it is dashed in both themes, in that theme’s accent', /px/.test(dark) && /px/.test(light) && !/none/.test(dark + light) && dark !== light, `${dark} | ${light}`);
  app.setView('physical');
  const physical = count('.auto-conn');
  app.setView('logical');
  (q('#opt-auto') as HTMLInputElement).click();
  const off = count('.auto-conn');
  (q('#opt-auto') as HTMLInputElement).click();
  check('the Physical view draws none, the switch hides and shows it', physical === 0 && off === 0 && count('.auto-conn') === 1, `${physical} ${off} ${count('.auto-conn')}`);
  app.showTab('legend');
  await tick(10);
  check('the legend names the dashed lines', /auto: from settings and services/.test((q('#side-body') as HTMLElement).textContent || ''), '');

  app.select(SYSLOG);
  await tick(20);
  const card = (q('#side-body') as HTMLElement).textContent || '';
  check('the card says what it joins, on which port and from which setting', /syslog: core1 → log1/.test(card) && /UDP 514/.test(card) && /Logging › Syslog servers/.test(card), card.slice(0, 200));
  (q('#side-body [data-auto-act="keep"]') as HTMLButtonElement).click();
  await tick(20);
  check('Keep as relation writes one relation, which draws in place of the line', rels() === 'syslog-core1-log1' && lines() === '', `${rels()} | ${lines()}`);
  app.undo();
  await tick(20);
  check('one Undo takes it back', rels() === '' && lines() === SYSLOG && !app.mdoc!.canUndo(), `${rels()} | ${lines()}`);

  app.select('device:core1');
  await tick(20);
  const list = (q('#side-body [data-cat="connections"]') as HTMLElement | null)?.textContent || '';
  check('the device’s Connections lists the line and the server the model does not have', /1 automatic/.test(list) && /10\.0\.0\.99.*not in the model/.test(list), list.slice(0, 200));
  const cat = q('#side-body details[data-cat="connections"]') as HTMLDetailsElement | null;
  if (cat) {
    cat.setAttribute('data-auto-open', '');
    cat.open = true;
  }
  (q('#side-body [data-auto-act="add-server"]') as HTMLButtonElement).click();
  await tick(40);
  check('+ Add server adds it, and its line is drawn', lines().split(',').length === 2 && app.mdoc!.result.model!.index.devices.has('log2'), lines());
  app.undo();
  await tick(20);
  check('one Undo takes the server back', lines() === SYSLOG && !app.mdoc!.canUndo(), lines());

  const marks = (): string => all('#modal .rs-row').map((r) => ((r.querySelector('.rs-mk, .rs-mk-no') as HTMLElement).className.match(/rs-mk-(\w+)/) || ['', ''])[1]).join();
  void app.openRulesetEditor('communication_matrix', 'core1');
  await tick(60);
  check('the matrix marks each row: not modelled, automatic, no connection', marks() === 'none,auto,no', marks());
  (q('#modal .rs-mk-none') as HTMLElement).click();
  await tick(40);
  check('one press on the hollow mark writes the relation and the row names it, in one undo step', marks() === 'modelled,auto,no' && rels() === 'tcp-5432-web1-db1' && /id: cm-1,.*relation: tcp-5432-web1-db1/.test(app.exportText()) && app.mdoc!.canUndo() === 'Create relation', `${marks()} | ${rels()} | ${app.mdoc!.canUndo()}`);
  const dlg = q('dialog[open]') as HTMLDialogElement | null;
  if (dlg) dlg.close();
  app.undo();
  await tick(20);
  check('Undo takes the relation and the row’s name back', rels() === '' && !/relation: tcp/.test(app.exportText()), rels());
}
