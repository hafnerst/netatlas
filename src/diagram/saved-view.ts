/**
 * A saved view (`views:`, model/views.ts) applied to a Session: its diagram,
 * display options, device-type and protocol filters, device selection and
 * collapsed groups, and the focus it asks for. One definition for opening a
 * view on screen (ui/app.ts openSavedView) and for drawing it into an
 * exported file (diagram/drawio.ts), so both show the same thing. Display
 * state only: the model is never changed. DOM-free.
 */
import { FocusContext } from '../analysis/focus';
import { splitRef } from '../model/queries';
import { Model } from '../model/types';
import { SavedView, focusRef } from '../model/views';
import { Session } from './session';

/** Set a session's view, options, filters and collapsed groups as the saved view has them (not its focus, see viewFocus). */
export function applyViewState(s: Session, v: SavedView): void {
  s.setView(v.view);
  s.state.showLabels = v.options.labels !== false;
  s.state.showGroups = v.options.groups !== false;
  s.state.showNetworks = v.options.networks !== false;
  s.state.showRoutes = v.options.routes !== false;
  if (s.state.hiddenTypes.size) s.setTypesVisible(Array.from(s.state.hiddenTypes), true);
  if (v.hideTypes.length) s.setTypesVisible(v.hideTypes, false);
  for (const p of Array.from(s.state.hiddenProtocols)) s.toggleProtocol(p, true);
  for (const p of v.hideProtocols) s.toggleProtocol(p, false);
  s.setDevices(v.devices || s.model.devices.map((d) => d.id));
  for (const g of Array.from(s.state.collapsed)) s.setCollapsed(g, false);
  for (const g of v.collapse || []) s.setCollapsed(g, true);
}

/** The focus a saved view asks for, as Session.setFocus takes it: the object, its hops (1 for a contextual focus) and the context; null without one or when its target is no longer in the model. */
export function viewFocus(model: Model, v: SavedView): { ref: string; hops: number; context?: FocusContext } | null {
  const f = v.focus;
  const ref = f ? focusRef(model, f.target) : null;
  if (!f || !ref) return null;
  if (!f.context) return { ref, hops: f.hops || 1 };
  const device = splitRef(ref)[1];
  const context: FocusContext =
    f.context === 'vlan' ? { kind: 'vlan', vlan: f.vlan as number } : f.context === 'multicast' ? { kind: 'multicast', group: f.group as string } : f.context === 'vrf' ? { kind: 'vrf', vrf: f.vrf as string } : f.context === 'dependencies' ? { kind: 'app', device } : { kind: 'timing', device };
  return { ref, hops: 1, context };
}
