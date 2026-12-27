// Self-test section "import-export" (src/app/selftest.ts runs it; "#selftest=import-export" runs it alone).
import { ModelDoc } from '../../editor/document';
import { networkMembers } from '../../model/derive';
import { type SelfTestContext, tick } from './context';

export async function importExport(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, setField, click, q, answerDialog, lastDownload, exampleNamed } = ctx;
  // ------------------------ editor: import → edit → export → reload
  const wanText = exampleNamed('enterprise-wan.yaml')!.text.replace('    label: hq-rtr1\n    type: router\n    group: hq-edge\n', '    label: hq-rtr1\n    type: router\n    group: hq-edge\n    attrs:\n      serial: JN11AB22CD\n      contract: {id: C-77, expires: 2027-01-31}\n');
  const imp = await app.loadFile(new File([wanText], 'acme-wan.yaml'));
  // setup: the view this section's checks were written in (in a full run the section before leaves it)
  app.setView('logical');
  check('imported file opens in the editor', imp.ok && (app.mdoc as ModelDoc).origin === 'file' && (app.mdoc as ModelDoc).valid);
  app.select('device:hq-rtr1');
  await setField('#side-body [data-t="id"]', 'hq-edge-a');
  const renamed = (app.mdoc as ModelDoc).exportText();
  check('renaming a device updates every reference', (app.mdoc as ModelDoc).valid && !/hq-rtr1:|device: hq-rtr1|id: hq-rtr1/.test(renamed) && /label: hq-rtr1/.test(renamed) && (renamed.match(/hq-edge-a/g) || []).length >= 12,
    String((renamed.match(/hq-edge-a/g) || []).length));
  await setField('#side-body [data-p=\'["devices",3,"description"]\']', 'Primary edge router');
  click('#side-body [data-act="add-logical"][data-kind="loopback"]');
  await tick();
  await setField(`#side-body [data-t="list-append"][data-p='["devices",3,"logical_interfaces",2,"ip"]']`, '2001:db8:0:ff::1/128');
  click('#btn-save-as');
  await tick(10);
  check('without a save picker, Save model as… of an imported file offers a downloaded copy under a new name (the opened file is not changed)', /“acme-wan.yaml” on your disk is not changed/.test(q('#modal')!.textContent || '') && (q('#dl-name') as HTMLInputElement).value === 'acme-wan-edited.yaml');
  await answerDialog('download');
  const edited = await lastDownload();
  if (edited) {
    const back = ModelDoc.fromText(edited.text, edited.name, 'file').doc as ModelDoc;
    const bm = back.result.model!;
    check('import → edit → export → reload keeps the edits', back.valid && bm.index.devices.get('hq-edge-a')!.description === 'Primary edge router' && bm.index.devices.get('hq-edge-a')!.logical.map((l) => l.id).join() === 'lo0,st0.10,lo1' && bm.index.interfaces.get('hq-edge-a:lo1')!.addresses[0] === '2001:db8:0:ff::1/128' &&
      bm.index.interfaces.get('hq-edge-a:st0.10')!.source!.iface === 'ge-0/0/0' && bm.index.interfaces.get('hq-edge-a:st0.10')!.destination!.device === 'muc-rtr');
    check('attributes not shown in diagrams survive the round trip', /serial: JN11AB22CD/.test(edited.text) && /contract: \{id: C-77, expires: 2027-01-31\}/.test(edited.text) && /cipher: GCM-AES-XPN-256/.test(edited.text));
    check('comments of the imported file are kept', /# --- Munich: IPsec carries GRE carries OSPF/.test(edited.text) && /^# NetAtlas example: enterprise WAN/.test(edited.text));
  } else check('import → edit → export → reload keeps the edits', false, 'no download captured');

  // unsaved-change guards
  await setField('#side-body [data-p=\'["devices",3,"description"]\']', 'Primary edge router (MX304)');
  click('#menu-examples [data-example="0"]');
  await tick(10);
  check('replacing a dirty model asks first', !!q('#modal[open]') && /Unsaved changes/.test(q('#modal')!.textContent || ''));
  await answerDialog('cancel');
  check('cancel keeps the edited model', (app.mdoc as ModelDoc).fileName === 'acme-wan.yaml' && (app.mdoc as ModelDoc).dirty);
  const bu = new Event('beforeunload', { cancelable: true });
  (doc.defaultView as Window).dispatchEvent(bu);
  check('closing the page with unsaved changes asks the browser to confirm', bu.defaultPrevented);

  // undo / redo
  doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
  check('Ctrl+Z undoes the last edit', app.mdoc!.result.model!.index.devices.get('hq-edge-a')!.description === 'Primary edge router');
  doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true }));
  check('Ctrl+Y redoes it', app.mdoc!.result.model!.index.devices.get('hq-edge-a')!.description === 'Primary edge router (MX304)');

  // broken references: deleting a device others refer to
  app.select('device:muc-rtr');
  click('#side-body [data-act="del-entity"]');
  await tick(10);
  check('delete asks for confirmation and counts references', /references? to it will become invalid/.test(q('#modal')!.textContent || ''));
  await answerDialog('delete');
  const dC = app.mdoc as ModelDoc;
  check('broken references are reported (not silently removed)', !dC.valid && dC.errors.some((e) => /there is no device "muc-rtr"/.test(e.message)) && /muc-rtr/.test(dC.exportText()));
  check('entities with errors are flagged in the outline', doc.querySelectorAll('#outline .ol-badge.err').length > 0);
  click('#btn-save-as');
  await tick(10);
  check('exporting an invalid model warns explicitly', /has errors/.test(q('#modal h2')!.textContent || '') && !!q('#modal [data-value="download"].danger'));
  await answerDialog('cancel');
  doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
  check('undo restores the deleted device', (app.mdoc as ModelDoc).valid);

  // YAML tab: apply text edits, reject broken YAML without losing the model
  click('[data-tab="yaml"]');
  const ta = q('#yaml-src') as HTMLTextAreaElement;
  ta.value = ta.value.replace('title: Enterprise WAN — HQ and two branches over VPN', 'title: ACME WAN (edited as text)');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  click('[data-tab="legend"]');
  click('[data-tab="yaml"]');
  check('unapplied YAML text survives switching tabs', /edited as text/.test((q('#yaml-src') as HTMLTextAreaElement).value));
  click('[data-yaml="apply"]');
  check('YAML tab edits are applied', app.mdoc!.result.model!.title === 'ACME WAN (edited as text)');
  (q('#yaml-src') as HTMLTextAreaElement).value = 'netatlas: 1\ndevices:\n  - &x {id: a}\n';
  click('[data-yaml="apply"]');
  check('invalid YAML in the text tab is rejected with a line number', /line 3/.test(q('#side-body .field-err')!.textContent || '') && app.mdoc!.result.model!.devices.length > 3);
  click('[data-yaml="revert"]');

  // unknown keys are kept and shown
  const unk = app.loadText('netatlas: 1\ndevices:\n  - id: r1\n    colour: blue\n    logical_interfaces: [{id: lo0, type: loopback, ip: [10.0.0.1/32], weird: {x: 1}}]\n', 'unknown.yaml', 'file');
  app.select('device:r1');
  check('unknown properties are shown in the inspector, not dropped', unk.errors.length > 0 && !!q('#side-body .other') && /colour/.test(app.exportText()) && /weird: \{x: 1\}/.test(app.exportText()));
  click('#side-body [data-act="to-attrs"][data-k="colour"]');
  await tick();
  check('"move into attrs" fixes an unknown property', /attrs:\n\s+colour: blue/.test(app.exportText()));

  // keys that are not part of the format are unknown keys (never read or converted)
  {
    const badFile = app.loadText(
      'netatlas: 1\ngroups:\n  - {id: g1, kind: row}\ndevices:\n  - id: r1\n    vendor: Acme\n    router_id: lo0\n    interfaces: [{id: e0, type: physical, speed: 1G, media: fiber, vlan: 5, ip: 10.0.0.1/24, children: [{id: t0, type: tunnel}]}]\n    loopbacks: [{id: lo0, ip: 10.9.9.9/32}]\nnetworks:\n  - {id: n1, kind: vlan, vrf: red, cidr: 10.0.0.0/24, members: [r1]}\n',
      'unsupported-keys.yaml',
      'file',
    );
    const msgs = badFile.errors.map((e) => e.message).join(' | ');
    check(
      'a file with keys outside the format opens as a draft with one error per key',
      badFile.ok && badFile.errors.length === 11 && ['children', 'loopbacks', 'speed', 'vendor', 'type', 'members'].every((k) => msgs.indexOf(`unknown key "${k}"`) >= 0) && msgs.indexOf('"lo0" is not a router ID') >= 0 &&
        (app.mdoc as ModelDoc).result.model!.devices[0].logical.length === 0 && (app.mdoc as ModelDoc).result.model!.devices[0].interfaces.length === 1 && (app.mdoc as ModelDoc).result.model!.devices[0].interfaces.every((i) => i.type === 'physical') && (app.mdoc as ModelDoc).result.model!.groups[0].kind === 'row' &&
        (app.mdoc as ModelDoc).result.model!.networks[0].vlan === undefined && networkMembers((app.mdoc as ModelDoc).result.model!, 'n1').length === 1,
      msgs,
    );
  }
}
