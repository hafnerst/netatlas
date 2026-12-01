// Self-test section "command-palette" (src/app/selftest.ts runs it; "#selftest=command-palette" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function commandPalette(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, q, check } = ctx;
  // ------------------------------------------------ the command palette
  {
    app.loadExampleNamed('enterprise-wan.yaml');
    click('[data-view-btn="physical"]');
    await tick();
    const yamlBefore = app.exportText();
    const ctrlK = (): void => {
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
    };
    const pin = (): HTMLInputElement => q('#palette-input') as HTMLInputElement;
    const type = async (v: string): Promise<void> => {
      pin().value = v;
      pin().dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
    };
    const keyIn = async (k: string): Promise<void> => {
      pin().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      await tick();
    };
    const activeOpt = (): HTMLElement | null => (pin() ? doc.getElementById(pin().getAttribute('aria-activedescendant') || '') : null);
    (q('#btn-outline-filter') as HTMLElement).focus();
    ctrlK();
    await tick();
    const list = q('#palette-list');
    check(
      'Ctrl+K opens the command palette: a combobox with the focus, a listbox of results (the commands, by group, with their shortcuts), and a live count',
      app.paletteOpen && doc.activeElement === pin() && pin().getAttribute('role') === 'combobox' && pin().getAttribute('aria-controls') === 'palette-list' && !!list && list.getAttribute('role') === 'listbox' &&
        doc.querySelectorAll('#palette-list [role="option"]').length >= 20 && /results?\./.test(q('#palette-status')!.textContent || '') && /Ctrl\+S/.test(list.textContent || '') && !!activeOpt() && activeOpt()!.getAttribute('aria-selected') === 'true',
      `${doc.querySelectorAll('#palette-list [role="option"]').length} options; ${q('#palette-status') ? q('#palette-status')!.textContent : ''}`,
    );
    await type('adrsng');
    check('fuzzy matching: “adrsng” finds Addressing, highlighted first', /^Addressing/.test(activeOpt() ? activeOpt()!.textContent || '' : ''), activeOpt() ? activeOpt()!.textContent || '' : 'none');
    await type('exit focus');
    const disabled = q('#palette-list [role="option"][aria-disabled="true"]');
    check('an unavailable command is listed, disabled, with the reason', !!disabled && /Exit focus/.test(disabled.textContent || '') && /Unavailable: Focus mode is off/.test(disabled.textContent || ''));
    // a disabled command can't run: Enter on it says why and the palette stays
    const dIndex = Number(disabled!.getAttribute('data-index'));
    while (activeOpt() && Number(activeOpt()!.getAttribute('data-index')) !== dIndex) await keyIn('ArrowDown');
    await keyIn('Enter');
    check('… Enter on it runs nothing, the palette stays open and the reason is announced', app.paletteOpen && /unavailable: Focus mode is off/.test(q('#palette-status')!.textContent || ''));
    // an object: Enter selects it in the diagram and closes the palette
    await type('hq-rtr1');
    const first = activeOpt();
    check('objects are found by id (and label, address …): hq-rtr1 first, as a device', !!first && /hq-rtr1/.test(first.textContent || '') && /device/.test(first.textContent || ''), first ? first.textContent || '' : 'none');
    await keyIn('Enter');
    check('Enter selects the object in the diagram and closes the palette; the model is unchanged', !app.paletteOpen && app.session!.state.selected === 'device:hq-rtr1' && app.exportText() === yamlBefore);
    // a command: through the palette, the Logical view
    ctrlK();
    await tick();
    const recentHead = q('#palette-list .pal-head');
    check('reopened: the recent entries come first', !!recentHead && recentHead.textContent === 'Recent' && /hq-rtr1/.test((q('#palette-list [role="option"]') as HTMLElement).textContent || ''));
    await type('logical view');
    await keyIn('Enter');
    check('Enter runs a command: the Logical view is shown', !app.paletteOpen && app.session!.state.view === 'logical');
    // Esc closes it; the focus goes back
    (q('#btn-undo') as HTMLElement).focus();
    const opener = doc.activeElement;
    ctrlK();
    await tick();
    (q('#modal') as HTMLDialogElement).dispatchEvent(new Event('cancel', { cancelable: true }));
    await tick();
    check('Esc closes the palette and returns the focus', !app.paletteOpen && doc.activeElement === opener);
    // from the Find menu too
    click('#find-btn');
    (q('#btn-palette') as HTMLElement).click();
    await tick();
    check('Find → Command palette… opens it', app.paletteOpen);
    (q('#modal') as HTMLDialogElement).dispatchEvent(new Event('cancel', { cancelable: true }));
    await tick();
    check('the palette changed nothing in the model and added no undo step', app.exportText() === yamlBefore && (q('#btn-undo') as HTMLButtonElement).disabled);
  }
}
