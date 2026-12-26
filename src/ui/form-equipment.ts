/**
 * The Edit form's categories of the equipment types (see ui/form-kit.ts): what differs from the shell's base content.
 * Ports count network and opaque ports apart and offer "+ Opaque port" (for every device that may hold opaque transit,
 * not an external network); Transit says which ports it joins, its explanation behind the ⓘ.
 */
import type { FormKit, FormModule, PartBuilder } from './form-kit';
import { typeDef } from '../model/device-types';
import { plural } from './plural';

const isEquipment = (kit: FormKit): boolean => (typeDef(kit.doc.text(kit.base.concat('type')) || '') || { behaviour: '' }).behaviour === 'equipment';

/** "1 network · 2 opaque", and the logical interfaces when there are some. */
function portsSaid(kit: FormKit): string {
  const entries = kit.doc.interfaceEntries(kit.index);
  const phys = entries.filter((e) => e.kind === 'interface');
  const opaque = phys.filter((e) => kit.doc.text(e.path.concat('stack')) === 'opaque').length;
  const logical = entries.length - phys.length;
  const out = [phys.length - opaque ? `${phys.length - opaque} network` : '', opaque ? `${opaque} opaque` : '', logical ? `${logical} logical` : ''].filter((x) => !!x);
  return out.join(' · ') || plural(0, 'port');
}

const ifaces: PartBuilder = (kit, _part, base) => {
  const c = base();
  if (!c) return c;
  if (kit.caps.opaqueTransit && !kit.caps.externalTransit) {
    for (const k of c.kids) {
      const add = k && k.getAttribute('data-list') === 'interfaces' ? k.querySelector('[data-act="add-iface"]') : null;
      if (add) add.after(kit.e('button', { type: 'button', class: 'mini', 'data-act': 'add-opaque', 'data-index': String(kit.index), title: 'Add one opaque port: no network stack (USB, serial, a bus, a signal or a supply); it connects through an interconnect' }, ['+ Opaque port']));
    }
  }
  return isEquipment(kit) ? { ...c, summary: portsSaid(kit), info: 'Its ports. A network port can be cabled and has an address; an opaque port (USB, serial, a signal, a supply) has no network stack and joins an interconnect.' } : c;
};

const opaqueTransit: PartBuilder = (kit, _part, base) => {
  const c = base();
  if (!c) return c;
  // (the explanation stands behind the ⓘ; what to do while it has no opaque port stays in the open)
  const hasOpaque = kit.doc.interfaceEntries(kit.index).some((e) => e.kind === 'interface' && kit.doc.text(e.path.concat('stack')) === 'opaque');
  const help = hasOpaque ? c.kids.find((k) => !!k && k.classList.contains('help')) : undefined;
  const t = kit.doc.get(kit.base.concat('opaque_transit'));
  const groups = t && t.kind === 'seq' ? t.items.map((_x, j) => kit.texts(kit.base.concat('opaque_transit', j, 'ports'))) : [];
  const summary = !groups.length ? 'none: nothing passes' : groups.length === 1 && groups[0].length ? `1 group: ${groups[0].join(', ')}` : plural(groups.length, 'group');
  return { ...c, kids: c.kids.filter((k) => k !== help), summary, info: help ? help.textContent || '' : c.info };
};

export const EQUIPMENT_FORM: FormModule = { parts: { ifaces, 'opaque-transit': opaqueTransit } };
