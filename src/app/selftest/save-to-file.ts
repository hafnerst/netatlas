// Self-test section "save-to-file" (src/app/selftest.ts runs it; "#selftest=save-to-file" runs it alone).
import { ModelDoc } from '../../editor/document';
import { WritableFile } from '../../ui/files';
import { type SelfTestContext, tick } from './context';

export async function saveToFile(ctx: SelfTestContext): Promise<void> {
  const { app, doc, q, downloads, click, check, answerDialog, exampleNamed } = ctx;
  // ------------------------------------------------ saving to a file the page may write (a stand-in for the browser's file handles)
  {
    interface FakeHandle extends WritableFile {
      text: string;
      writes: number;
      perm: string;
      fail: boolean;
    }
    const handle = (name: string, text = '', perm = 'granted'): FakeHandle => {
      const h: FakeHandle = {
        kind: 'file',
        name,
        text,
        writes: 0,
        perm,
        fail: false,
        getFile: async () => new File([h.text], name),
        queryPermission: async () => h.perm,
        requestPermission: async () => (h.perm === 'prompt' ? (h.perm = 'granted') : h.perm),
        createWritable: async () => {
          let buf = '';
          return {
            write: async (d: string): Promise<void> => {
              if (h.fail) throw new Error('the disk is full');
              buf += d;
            },
            close: async (): Promise<void> => {
              h.text = buf;
              h.writes++;
            },
          };
        },
      };
      return h;
    };
    let nextSave: FakeHandle | null = null;
    let nextOpen: FakeHandle | null = null;
    let suggested = '';
    let picks = 0;
    const abort = (): Error => Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });
    app.fileAccess = {
      saveFile: async (name: string) => {
        picks++;
        suggested = name;
        const h = nextSave;
        nextSave = null;
        if (!h) throw abort();
        return h;
      },
      openFile: async () => {
        const h = nextOpen;
        nextOpen = null;
        if (!h) throw abort();
        return h;
      },
    };
    const md = (): ModelDoc => app.mdoc as ModelDoc;
    const edit = (title: string): void => {
      md().setText(['title'], title);
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
    };
    const toastText = (): string => q('#toast')!.textContent || '';
    const saveBtn = q('#btn-save') as HTMLButtonElement;
    const saveAsBtn = q('#btn-save-as') as HTMLButtonElement;
    const activeEx = (): string => (Array.prototype.map.call(doc.querySelectorAll('#menu-examples .active-example'), (e: Element) => e.getAttribute('data-example')) as string[]).join();
    const had = downloads.length;

    app.loadExample(2);
    edit('Minimal, to be saved');
    const before = { save: saveBtn.disabled, saveAs: saveAsBtn.disabled, ex: activeEx() };
    // a cancelled picker changes nothing
    click('#menu-btn');
    saveAsBtn.click();
    await tick(30);
    check(
      'Save model as…: closing the save picker without choosing saves nothing, keeps every edit and the unsaved state, and says so',
      before.save && !before.saveAs && before.ex === '2' && picks === 1 && suggested === 'datacenter-evpn.yaml' && md().dirty && !app.linked && activeEx() === '2' && /cancelled: nothing was saved/.test(toastText()) && downloads.length === had && !q('#modal[open]'),
      `${JSON.stringify(before)} picks=${picks} ${toastText()}`,
    );
    // choosing a file saves there and links the model to it: the example becomes the user's file
    const mine = handle('my-minimal.yaml');
    nextSave = mine;
    click('#menu-btn');
    saveAsBtn.click();
    await tick(30);
    const fs = app.fileState();
    check(
      'Save model as… with a chosen file writes the YAML there, links the model to it (Save model becomes available) and stops marking the example; nothing is downloaded',
      mine.writes === 1 && mine.text === app.exportText() && !md().dirty && app.linked && !saveBtn.disabled && md().fileName === 'my-minimal.yaml' && activeEx() === '' && fs.kind === 'linked' &&
        (q('#status .fname-text') as HTMLElement).textContent === 'my-minimal.yaml' && !q('#status .fname .mod-dot') && /Saved as “my-minimal\.yaml”\. Save model now updates this file\./.test(toastText()) && downloads.length === had,
      `${mine.writes} ${fs.kind} ${toastText()}`,
    );
    // Save model: no file name, no confirmation of the application
    edit('Minimal, saved twice');
    const dotOnSave = saveBtn.getAttribute('data-modified') === 'true' && !!q('#status .fname .mod-dot');
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
    await tick(30);
    check(
      'Save model (Ctrl+S) updates the linked file at once: no file name asked, no dialog; the modified marks go away',
      dotOnSave && mine.writes === 2 && /title: Minimal, saved twice/.test(mine.text) && !md().dirty && !q('#modal[open]') && picks === 2 && saveBtn.getAttribute('data-modified') === 'false' && /Saved “my-minimal\.yaml”\./.test(toastText()),
      `${dotOnSave} writes=${mine.writes} picks=${picks}`,
    );
    // modified follows undo and redo against what was saved
    app.undo();
    const afterUndo = md().dirty && !!q('#status .fname .mod-dot');
    app.redo();
    check('after saving, undo marks the model modified again (it differs from the saved file) and redo returns to the saved state', afterUndo && !md().dirty && !q('#status .fname .mod-dot'));
    // a failed write keeps everything, including the link
    edit('Minimal, write fails');
    mine.fail = true;
    click('#menu-btn');
    saveBtn.click();
    await tick(30);
    const failText = q('#modal[open]') ? q('#modal')!.textContent || '' : '';
    await answerDialog('ok');
    mine.fail = false;
    check(
      'a failed write is reported with the reason; the changes and the unsaved state are kept, and the model stays linked to its file',
      /The model was not saved/.test(failText) && /“my-minimal\.yaml” was not saved: the disk is full\./.test(failText) && /still marked as modified/.test(failText) && md().dirty && app.linked && mine.writes === 2 && /title: Minimal, saved twice/.test(mine.text),
      failText,
    );
    // a refused permission ends the link: Save model is no longer offered, Save model as… still is
    mine.perm = 'denied';
    click('#menu-btn');
    saveBtn.click();
    await tick(30);
    const deniedText = q('#modal[open]') ? q('#modal')!.textContent || '' : '';
    await answerDialog('ok');
    check(
      'a refused write permission is reported; the changes stay unsaved, Save model becomes unavailable and Save model as… stays available',
      /did not allow this page to write to the file/.test(deniedText) && /Save model is no longer available for this file/.test(deniedText) && md().dirty && !app.linked && saveBtn.disabled && !saveAsBtn.disabled && mine.writes === 2,
      deniedText,
    );
    // Open model… with the browser's picker links the model to the opened file (write permission is asked for on the first save)
    const opened = handle('opened.yaml', exampleNamed('metro-ring.yaml')!.text, 'prompt');
    nextOpen = opened;
    click('#menu-btn');
    click('#open');
    // (on a slow machine the question about the unsaved changes, and the opening after it, take longer than a few ticks)
    for (let n = 0; n < 300 && !q('#modal[open]'); n++) await tick(10);
    const discarded = await answerDialog('discard');
    for (let n = 0; n < 1000 && (!app.mdoc || md().fileName !== 'opened.yaml'); n++) await tick(10);
    const linkedAfterOpen = app.linked && !saveBtn.disabled && app.fileState().kind === 'linked' && activeEx() === '';
    edit('Opened and saved');
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
    await tick(30);
    check(
      'Open model… through the browser’s picker links the model to the opened file; Save model asks the browser for write permission and updates that file',
      linkedAfterOpen && opened.perm === 'granted' && opened.writes === 1 && /title: Opened and saved/.test(opened.text) && !md().dirty,
      `${linkedAfterOpen} ${opened.perm} ${opened.writes} discard answered=${discarded} file=${app.mdoc ? md().fileName : ''}`,
    );
    // a file read through the file input (or dropped without a handle) is never linked
    await app.loadFile(new File([exampleNamed('minimal.yaml')!.text], 'from-input.yaml'));
    const inputState = [app.linked, saveBtn.disabled, app.fileState().kind].join();
    // Ctrl+S without a link means Save model as…; here the picker is cancelled
    edit('From the input, edited');
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
    await tick(30);
    check(
      'a file opened through the file input is not linked (Save model unavailable); Ctrl+S then opens Save model as…, and cancelling it keeps the changes',
      inputState === 'false,true,unlinked' && picks === 3 && md().dirty && md().fileName === 'from-input.yaml',
      inputState + ' picks=' + picks,
    );
    md().markSaved();
    // the example mark follows what is open: another example, a new model, closing
    app.loadExample(0);
    const a0 = activeEx();
    app.loadExample(3);
    const a3 = activeEx();
    app.newModel();
    const aNew = activeEx();
    app.loadExample(1);
    const a1 = activeEx();
    app.closeModel();
    check('the example mark moves to another example, and is cleared by a new model and by closing the model', a0 === '0' && a3 === '3' && aNew === '' && a1 === '1' && activeEx() === '', [a0, a3, aNew, a1, activeEx()].join('|'));
    // without a save picker, a downloaded copy is not a saved file: the example stays the example
    app.fileAccess = { saveFile: null, openFile: null };
    app.loadExample(2);
    edit('Example, downloaded');
    click('#menu-btn');
    saveAsBtn.click();
    await answerDialog('download');
    await tick(30);
    check(
      'without a save picker, Save model as… downloads a copy: the status says it is a copy that is not linked, the example stays marked, Save model stays unavailable',
      downloads.length === had + 1 && downloads[downloads.length - 1].name === 'datacenter-evpn.yaml' && app.fileState().kind === 'copy' && /copy downloaded as “datacenter-evpn\.yaml”, not linked to a file/.test(q('#status .file-state')!.textContent || '') && activeEx() === '2' && saveBtn.disabled && !md().dirty,
      app.fileState().text,
    );
  }
}
