import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { readProfileJson } from '../../../../server/profile.mjs';

// One persistent socket to one explicitly assigned tab. No discovery or reconnect.
export async function openOwnedTab({ targetId, endpoint = 'http://127.0.0.1:9222', allowActions = false, checkpoint, actionHoldsFile } = {}) {
  if (!/^[a-zA-Z0-9_-]+$/.test(targetId ?? '')) throw Error('Explicit targetId required');
  const base = new URL(endpoint);
  if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) || base.username || base.password) throw Error('Use loopback HTTP CDP');
  const socket = new WebSocket(`ws://${base.host}/devtools/page/${targetId}`);
  const pending = new Map();
  let sequence = 0, closed = false, busy = false;
  const fail = () => {
    closed = true;
    for (const { reject, timer } of pending.values()) { clearTimeout(timer); reject(Error('CDP disconnected; inspect before resuming')); }
    pending.clear();
  };
  socket.addEventListener('close', fail);
  socket.addEventListener('error', fail);
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id); clearTimeout(request.timer);
    if (message.error) request.reject(Error(message.error.message));
    else request.resolve(message.result);
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.close(); reject(Error('CDP connection timed out; no retry')); }, 10000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(Error('Assigned target connection failed')); }, { once: true });
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    if (closed) return reject(Error('CDP disconnected'));
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout; outcome uncertain, inspect before retry')); }, 20000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.text + ': ' + (result.exceptionDetails.exception?.description ?? ''));
    return result.result.value;
  };
  const identity = async expectedUrl => {
    const actual = await evaluate('location.href');
    if (expectedUrl && actual !== expectedUrl) throw Error(`Owned tab URL changed: ${actual}`);
    return actual;
  };
  const receipt = async (op, status, url) => {
    if (!checkpoint) return;
    await mkdir(dirname(checkpoint), { recursive: true, mode: 0o700 });
    const temporary = checkpoint + '.partial';
    await writeFile(temporary, JSON.stringify({ targetId, op, status, url, at: new Date().toISOString() }), { mode: 0o600 });
    await rename(temporary, checkpoint);
  };
  const run = async (op, expectedUrl, action) => {
    if (busy) throw Error('Owned tab already has an operation in progress');
    busy = true;
    try {
      const url = await identity(expectedUrl);
      if (['action','click','fillText','attachFile'].includes(op)) {
        // An explicit file wins; otherwise the profile's list, falling back to the empty template.
        const policy = actionHoldsFile ? JSON.parse(await readFile(actionHoldsFile, 'utf8')) : readProfileJson('browser-action-holds.json');
        if (!Array.isArray(policy.hosts) || policy.hosts.some(entry => typeof entry.hostname !== 'string' || !/^[a-z0-9.-]+$/.test(entry.hostname))) throw Error('Invalid browser action holds');
        const host = new URL(url).hostname;
        const hold = policy.hosts.find(entry => host === entry.hostname || host.endsWith('.' + entry.hostname));
        if (hold) throw Error(`Form actions paused for ${hold.hostname}: ${hold.reason}`);
      }
      // Persist intent before a possible write. A started receipt means inspect, never blind retry.
      await receipt(op, 'started', url);
      const result = await action();
      await receipt(op, 'completed', await identity());
      return result;
    } catch (error) {
      // Keep the started receipt after uncertain failure; do not obscure it with a success claim.
      throw error;
    } finally { busy = false; }
  };
  const actionGuard = () => { if (!allowActions) throw Error('Read-only tab; actions require explicit allowActions'); };
  return {
    targetId,
    // The caller supplies a read-only DOM expression, not site APIs or hidden application state.
    read: (expression, expectedUrl) => run('read', expectedUrl, () => evaluate(expression)),
    snapshot: expectedUrl => run('snapshot', expectedUrl, () => evaluate(`JSON.stringify({url:location.href,title:document.title,text:(document.body?.innerText??'').slice(0,24000),fields:[...document.querySelectorAll('input,textarea,select,button')].filter(e=>e.getClientRects().length).slice(0,150).map(e=>({tag:e.tagName,id:e.id,type:e.type,name:e.name,label:e.getAttribute('aria-label')??'',text:(e.innerText??'').slice(0,200),value:e.type==='password'?'[redacted]':e.value,checked:e.checked,required:e.required,disabled:e.disabled}))})`)).then(JSON.parse),
    captureViewport: (file, expectedUrl) => {
      if (!expectedUrl || !isAbsolute(file ?? '') || !file.endsWith('.png')) throw Error('Absolute PNG path and expected URL required');
      return run('captureViewport', expectedUrl, async () => {
        const {cssLayoutViewport: viewport} = await call('Page.getLayoutMetrics');
        if (!viewport || viewport.clientWidth > 4096 || viewport.clientHeight > 4096 || viewport.clientWidth * viewport.clientHeight > 4096 * 4096) throw Error('Viewport exceeds bounded capture size');
        // Read only the rendered viewport. Never print or download the underlying document.
        const {data} = await call('Page.captureScreenshot', {format:'png',fromSurface:true,captureBeyondViewport:false});
        const bytes = Buffer.from(data, 'base64');
        if (bytes.length > 16 * 1024 * 1024) throw Error('Capture exceeds bounded file size');
        await identity(expectedUrl);
        await mkdir(dirname(file), {recursive:true,mode:0o700});
        await writeFile(file, bytes, {mode:0o600,flag:'wx'});
        return {file,bytes:bytes.length,width:viewport.clientWidth,height:viewport.clientHeight};
      });
    },
    navigate: (url, expectedUrl) => run('navigate', expectedUrl, async () => {
      const destination = new URL(url);
      if (destination.protocol !== 'https:' || destination.username || destination.password) throw Error('Ordinary HTTPS URL required');
      const result = await call('Page.navigate', { url: destination.href });
      if (result.errorText) throw Error(result.errorText);
      return { navigationStarted: true, url: destination.href };
    }),
    // Use only after observing the exact live form and selector. No automatic submit step.
    act: (expression, expectedUrl) => { actionGuard(); if (!expectedUrl) throw Error('Expected URL required for form actions'); return run('action', expectedUrl, () => evaluate(expression)); },
    click: (selector, expectedUrl) => {
      actionGuard();
      if (!expectedUrl || !selector) throw Error('Observed selector and expected URL required');
      return run('click', expectedUrl, async () => {
        const point = await evaluate(`(() => {
          const matches = [...document.querySelectorAll(${JSON.stringify(selector)})].filter(e => e.getClientRects().length);
          if (matches.length !== 1) throw Error('Expected exactly one visible click target');
          const element = matches[0];
          if (element.disabled || element.getAttribute('aria-disabled') === 'true') throw Error('Click target is disabled');
          element.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
          const rect = element.getBoundingClientRect();
          const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) throw Error('Click target is outside viewport');
          const hit = document.elementFromPoint(x, y);
          if (hit !== element && !element.contains(hit)) throw Error('Click target is covered');
          return {x,y};
        })()`);
        await call('Input.dispatchMouseEvent', {type:'mouseMoved',x:point.x,y:point.y});
        await call('Input.dispatchMouseEvent', {type:'mousePressed',x:point.x,y:point.y,button:'left',buttons:1,clickCount:1});
        await call('Input.dispatchMouseEvent', {type:'mouseReleased',x:point.x,y:point.y,button:'left',buttons:0,clickCount:1});
        return {clicked:true};
      });
    },
    fillText: (selector, text, expectedUrl) => {
      actionGuard();
      if (!expectedUrl || !selector || typeof text !== 'string') throw Error('Observed selector, text and expected URL required');
      return run('fillText', expectedUrl, async () => {
        await evaluate(`(() => {
          const matches = [...document.querySelectorAll(${JSON.stringify(selector)})].filter(e => e.getClientRects().length);
          if (matches.length !== 1) throw Error('Expected exactly one visible text field');
          const element = matches[0];
          if (!['INPUT','TEXTAREA'].includes(element.tagName) || ['password','file','hidden','checkbox','radio'].includes(element.type) || element.disabled || element.readOnly || element.getAttribute('aria-disabled') === 'true') throw Error('Unsupported text field');
          if (element.maxLength >= 0 && ${text.length} > element.maxLength) throw Error('Text exceeds field limit');
          element.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
          const rect = element.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
          if (hit !== element && !element.contains(hit)) throw Error('Text field is covered');
          element.focus(); element.select();
          if (document.activeElement !== element) throw Error('Text field did not receive focus');
          if (element.value.length && (element.selectionStart !== 0 || element.selectionEnd !== element.value.length)) throw Error('Existing text could not be selected safely');
          return true;
        })()`);
        await call('Input.insertText', {text});
        const matches = await evaluate(`document.querySelector(${JSON.stringify(selector)})?.value === ${JSON.stringify(text)}`);
        if (!matches) throw Error('Text field readback differs from requested value');
        return {filled:true};
      });
    },
    attachFile: (selector, file, expectedUrl) => { actionGuard(); if (!expectedUrl) throw Error('Expected URL required'); return run('attachFile', expectedUrl, async () => { const root = (await call('DOM.getDocument', {depth: 1})).root.nodeId; const {nodeId} = await call('DOM.querySelector', {nodeId: root, selector}); if (!nodeId) throw Error('Observed file input not found'); await call('DOM.setFileInputFiles', {nodeId, files: [file]}); return {attached: true}; }); },
    close: () => { socket.close(); },
  };
}
