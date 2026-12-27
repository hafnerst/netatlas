/**
 * How a device is named beside its diagram: the box shows the label, the file and most lists the id. One place writes
 * both ("Berlin router (ber-rtr)"), and finds the device a typed name means.
 */
import { Device, Model } from './types';

/** "Berlin router (ber-rtr)", or the id alone when the device has no label of its own. */
export function nameWithId(d: { id: string; label?: string }): string {
  return d.label && d.label !== d.id ? `${d.label} (${d.id})` : d.id;
}

/**
 * The devices a typed name means: the one with that id, else those with that label (or "label (id)"), whatever its case.
 * Empty: none. Several: the label is not unique, and which one is meant is the person's to say.
 */
export function devicesNamed(model: Model, text: string): Device[] {
  const t = text.trim();
  if (!t) return [];
  const exact = model.index.devices.get(t);
  if (exact) return [exact];
  const q = t.toLowerCase();
  return model.devices.filter((d) => (d.label || '').toLowerCase() === q || nameWithId(d).toLowerCase() === q);
}
