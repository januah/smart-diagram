// Run with node --import tsx tests/e2e/creation-workflow.mjs after building shared.
import {chromium} from 'playwright';
import {createServer} from 'vite';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {seedDocuments} from '@smart-diagram/shared';
import {once} from 'node:events';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'sd-flow-'));
const prompts=[];
const model=http.createServer(async (req,res)=>{
  res.setHeader('Content-Type','application/json');
  if(req.url==='/api/tags') return res.end(JSON.stringify({models:[{name:'fixture'}]}));
  let raw='';
  for await(const chunk of req)raw+=chunk;
  prompts.push(JSON.parse(raw).messages.at(-1).content);
  res.end(JSON.stringify({done:true,message:{role:'assistant',content:JSON.stringify(seedDocuments['d-order-flow'])}}));
});
const start=async server=>{
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return 'http://127.0.0.1:'+server.address().port;
};
Object.assign(process.env,{OLLAMA_URL:await start(model),OLLAMA_MODEL:'fixture',SETTINGS_FILE:path.join(temp,'settings.json'),DATA_DIR:temp});
const {bootstrapTestDb,teardownTestDb,cleanDatabase}=await import('../helpers/db.ts');
const db=await bootstrapTestDb('smart_diagram_test_creation_workflow');
let server,web,browser,p;
try {
  await cleanDatabase(db.pool);
  const {createTestApp}=await import('../helpers/app.ts');
  server=http.createServer(createTestApp());
  const target=await start(server);
  const root=path.resolve('apps/web');
  process.chdir(root);
  web=await createServer({root,server:{host:'127.0.0.1',port:5188,proxy:{'/api':target}},logLevel:'error'});
  await web.listen();
  browser=await chromium.launch();
  p=await browser.newPage({viewport:{width:1440,height:900}});
  p.setDefaultTimeout(7000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const btn=name=>p.getByRole('button',{name,exact:true});
  const source=p.getByLabel('Diagram JSON source');
  const doc=async()=>JSON.parse(await source.inputValue());
  await p.goto(web.resolvedUrls.local[0]);
  await btn('New diagram').click();
  await p.getByLabel('Project name').fill('Checkout');
  await p.getByLabel('Diagram name').fill('Orders');
  await btn('Create').click();
  await p.getByLabel('Describe the diagram').fill('Create a flowchart');
  await p.locator('input[type=file]').first().setInputFiles({name:'queue.txt',mimeType:'text/plain',buffer:Buffer.from('Apricot-4137')});
  await p.getByText('Preview queue.txt').waitFor();
  await p.getByTitle('Hide prompt panel').click();
  await p.getByTitle('Show prompt panel').click();
  await p.getByTitle('Start a generation job').click();
  await btn('Apply').click();
  await p.locator('[data-node-id="start"]').first().waitFor();
  assert(prompts.some(s=>s.includes('Apricot-4137')&&s.includes('Generate a flowchart')));
  assert.equal((await doc()).diagram.id,p.url().split('/').at(-1));
  assert.equal((await doc()).diagram.name,'Orders');
  await p.reload();
  await p.locator('[data-node-id="start"]').first().waitFor();
  assert.equal((await doc()).nodes.length,6);
  await p.getByRole('link',{name:'Dashboard'}).first().click();
  await p.getByTestId('template-use-generic-three-tier').click();
  await btn('Cancel').click();
  await p.getByTestId('template-use-generic-three-tier').click();
  await btn('Create').click();
  await p.locator('[data-node-id]').first().waitFor();
  assert.equal((await doc()).nodes.length,6);
  assert.deepEqual(errors,[]);
  console.log('PASS create, attachment context, Auto, review, Apply, identity and reopen');
} catch(e) {
  console.error(await p?.locator('body').innerText().catch(()=>''));throw e;
} finally {
  await browser?.close();
  await web?.close();
  for(const service of [server,model]){service?.close();service?.closeAllConnections();}
  await teardownTestDb(db.pool);
  fs.rmSync(temp,{force:true,recursive:true});
}
