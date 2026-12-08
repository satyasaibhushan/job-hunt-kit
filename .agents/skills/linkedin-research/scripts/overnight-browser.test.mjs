import test from 'node:test';
import assert from 'node:assert/strict';
import { openOwnedTab } from './overnight-browser.mjs';
import {mkdtemp,readFile,writeFile,stat,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('native click stays on the owned target and refuses unsafe targets', async () => {
  const original = globalThis.WebSocket;
  const calls = [];
  let targetError = false;
  const url = 'https://example.com/application';
  let actualUrl = url;
  const directory = await mkdtemp(join(tmpdir(),'action-hold-check-'));
  const policy = join(directory,'holds.json');
  await writeFile(policy,JSON.stringify({hosts:[{hostname:'hirist.tech',reason:'Approval pending'}]}));
  globalThis.WebSocket = class extends EventTarget {
    constructor(endpoint) { super(); assert.equal(endpoint, 'ws://127.0.0.1:9222/devtools/page/owned'); queueMicrotask(() => this.dispatchEvent(new Event('open'))); }
    send(raw) {
      const message = JSON.parse(raw); calls.push(message);
      let result = {};
      if (message.method === 'Runtime.evaluate') {
        const identity = message.params.expression === 'location.href';
        const textField = message.params.expression.includes('element.select()') || message.params.expression.includes('?.value ===');
        result = !identity && targetError ? {exceptionDetails:{text:'Error',exception:{description:'Click target is covered'}}} : {result:{value:identity?actualUrl:textField?true:{x:20,y:30}}};
      }
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {data:JSON.stringify({id:message.id,result})})));
    }
    close() { this.dispatchEvent(new Event('close')); }
  };
  let tab, readonly;
  try {
    tab = await openOwnedTab({targetId:'owned',allowActions:true,actionHoldsFile:policy});
    assert.throws(() => tab.click('#observed'), /expected URL/);
    await assert.rejects(tab.click('#observed','https://example.com/elsewhere'), /URL changed/);
    assert.equal(calls.filter(c => c.method.startsWith('Input.')).length,0);
    await tab.click('#observed',url);
    assert.deepEqual(calls.filter(c => c.method.startsWith('Input.')).map(c => c.params.type),['mouseMoved','mousePressed','mouseReleased']);
    assert.ok(calls.filter(c => c.method.startsWith('Input.')).every(c => c.params.x===20&&c.params.y===30));
    await tab.fillText('#observed','Supported text',url);
    assert.deepEqual(calls.filter(c=>c.method==='Input.insertText').map(c=>c.params),[{text:'Supported text'}]);
    targetError=true;
    await assert.rejects(tab.click('#observed',url),/covered/);
    await assert.rejects(tab.fillText('#observed','Unsupported',url),/covered/);
    assert.equal(calls.filter(c => c.method.startsWith('Input.')).length,4);
    actualUrl='https://apply.hirist.tech/form';
    await assert.rejects(tab.click('#next',actualUrl),/Form actions paused/);
    await assert.rejects(tab.act('document.querySelector("#next").click()',actualUrl),/Form actions paused/);
    await assert.rejects(tab.fillText('#name','Name',actualUrl),/Form actions paused/);
    await assert.rejects(tab.attachFile('#resume','/tmp/resume.pdf',actualUrl),/Form actions paused/);
    assert.equal(calls.filter(c => c.method.startsWith('Input.') || c.method==='DOM.setFileInputFiles').length,4);
    actualUrl=url;
    readonly=await openOwnedTab({targetId:'owned'});
    assert.throws(()=>readonly.click('#observed',url),/Read-only/);
    assert.throws(()=>readonly.fillText('#observed','Text',url),/Read-only/);
  } finally {
    tab?.close();readonly?.close();globalThis.WebSocket=original;await rm(directory,{recursive:true,force:true});
  }
});

test('viewport capture preserves target identity, private output and existing files', async () => {
  const original=globalThis.WebSocket;
  const calls=[];
  const url='https://example.com/viewer';
  const directory=await mkdtemp(join(tmpdir(),'viewport-check-'));
  const file=join(directory,'page.png');
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aTdwAAAAASUVORK5CYII=','base64');
  let large=false;
  globalThis.WebSocket=class extends EventTarget {
    constructor() {super();queueMicrotask(()=>this.dispatchEvent(new Event('open')));}
    send(raw) {
      const message=JSON.parse(raw);calls.push(message);
      const result=message.method==='Runtime.evaluate'?{result:{value:url}}:message.method==='Page.getLayoutMetrics'?{cssLayoutViewport:{clientWidth:large?9000:800,clientHeight:600}}:{data:bytes.toString('base64')};
      queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({id:message.id,result})})));
    }
    close(){this.dispatchEvent(new Event('close'));}
  };
  let tab;
  try {
    tab=await openOwnedTab({targetId:'owned'});
    assert.throws(()=>tab.captureViewport('relative.png',url),/Absolute PNG/);
    await assert.rejects(tab.captureViewport(file,'https://example.com/wrong'),/URL changed/);
    assert.equal(calls.filter(x=>x.method==='Page.captureScreenshot').length,0);
    const result=await tab.captureViewport(file,url);
    assert.equal(result.bytes,bytes.length);
    assert.deepEqual(await readFile(file),bytes);
    assert.equal((await stat(file)).mode&0o777,0o600);
    assert.deepEqual(calls.find(x=>x.method==='Page.captureScreenshot').params,{format:'png',fromSurface:true,captureBeyondViewport:false});
    await assert.rejects(tab.captureViewport(file,url),/EEXIST/);
    assert.deepEqual(await readFile(file),bytes);
    large=true;
    const count=calls.filter(x=>x.method==='Page.captureScreenshot').length;
    await assert.rejects(tab.captureViewport(join(directory,'large.png'),url),/bounded capture/);
    assert.equal(calls.filter(x=>x.method==='Page.captureScreenshot').length,count);
  } finally {
    tab?.close();globalThis.WebSocket=original;await rm(directory,{recursive:true,force:true});
  }
});
