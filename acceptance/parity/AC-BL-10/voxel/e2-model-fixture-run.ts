import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

const stage = resolve(process.argv[2]!);
const work = resolve('test-results/E2/surface-model');
const out = resolve('acceptance/parity/AC-BL-10/voxel');
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
const digest = async (path: string) => createHash('sha256').update(await readFile(join(stage, path))).digest('hex');
assert.equal(candidate.gameSha, process.argv[3]);
assert.equal(candidate.trackedClean, true);
for (const path of ['serve.mjs', '.server/model-plan.mjs']) assert.equal(await digest(path), candidate.serverDigests[path]);
for (const path of ['index', 'protocol', 'client', 'surface-candidate']) {
  const file = `src/command/planner/${path}.js`;
  assert.equal(await digest(file), candidate.jsDigests['/' + file]);
}
const scratch = await mkdtemp(join(tmpdir(), 'ew-e2-bl10-browser-'));
const binary = join(scratch, 'codex-material-fixture.mjs');
await writeFile(binary, '#!' + process.execPath + '\n' + `
  import assert from 'node:assert/strict';
  import {appendFileSync} from 'node:fs';
  import {createInterface} from 'node:readline';
  import {join} from 'node:path';
  const model='fixture-material-low';
  const send=value=>process.stdout.write(JSON.stringify(value)+'\\n');
  for await(const line of createInterface({input:process.stdin})){
    const {id,method,params}=JSON.parse(line);
    const reply=result=>send({id,result});
    if(method==='initialize')reply({userAgent:'bl10-material-protocol-fixture'});
    if(method==='account/read'){
      assert.equal(params.refreshToken,false);
      assert.equal(process.env.OPENAI_API_KEY,undefined);
      reply({account:{type:'chatgpt'}});
    }
    if(method==='thread/start'){
      assert.equal(params.model,model);
      assert.equal(params.allowProviderModelFallback,false);
      assert.equal(params.sandbox,'read-only');
      reply({model,modelProvider:'openai',serviceTier:'default',cwd:params.cwd,approvalPolicy:'never',
        sandbox:{type:'readOnly',networkAccess:false},thread:{id:'bl10-fixture-thread',ephemeral:true}});
    }
    if(method==='turn/start'){
      let input;
      try{input=JSON.parse(params.input[0].text);}catch{input=params.input[0].text;}
      const requestId=params.clientUserMessageId;
      const turnId=requestId+'-turn';
      const schema=params.outputSchema;
      let raw;
      if(typeof input==='string'){
        assert.equal(input,'把门涂成黄色');
        assert.deepEqual(schema.required,['action','color','message']);
        raw={action:'paint-door',color:'#cb9129',message:null};
      }else{
        assert.deepEqual(Object.keys(input),['playerRequest','surfaceContext']);
        assert.ok(!params.input[0].text.includes('.82')&&!params.input[0].text.includes('金属度'));
        const {pairs}=input.surfaceContext;
        assert.deepEqual(schema.required,['action','color','message','structure','edit','query','surface']);
        assert.deepEqual(schema.properties.action.enum,pairs.length?['surface','clarify']:['clarify']);
        const base={color:null,structure:null,edit:null,query:null};
        if(!pairs.length)raw={...base,action:'clarify',message:'你想用哪个已登记的预设？',surface:null};
        else{
          const edits=pairs.map(({targetRef,presetRef})=>({targetRef,presetRef}));
          if(input.playerRequest.includes('西墙'))edits.reverse();
          if(input.playerRequest.includes('南墙'))edits[0].position=[0,0,0];
          raw={...base,action:'surface',message:null,surface:{edits}};
        }
      }
      const rawOutput='  '+JSON.stringify(raw,null,2)+'\\n';
      appendFileSync(join(process.env.CODEX_HOME,'fixture-turns.jsonl'),JSON.stringify({requestId,turnId,model,input,outputSchema:schema,rawOutput})+'\\n');
      reply({turn:{id:turnId}});
      send({method:'item/completed',params:{threadId:'bl10-fixture-thread',turnId:'older-turn',item:
        {type:'agentMessage',phase:'final_answer',text:'{}'}}});
      send({method:'item/completed',params:{threadId:'bl10-fixture-thread',turnId,item:
        {type:'agentMessage',phase:'final_answer',text:rawOutput}}});
      send({method:'turn/completed',params:{threadId:'bl10-fixture-thread',turn:{id:turnId,status:'completed'}}});
    }
  }`, { mode: 0o700 });
const server = spawn(process.execPath, ['serve.mjs'], { cwd: stage, env: { PATH: process.env.PATH, EW_PROBE_PORT: '0',
  EW_MIMI_CODEX_HOME: scratch, EW_MIMI_CODEX_BIN: binary, EW_MIMI_MODEL: 'fixture-material-low', EW_MIMI_REQUEST_LIMIT: '10' },
  stdio: ['ignore', 'pipe', 'inherit'] });
const lines = createInterface({ input: server.stdout });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  await mkdir(out, { recursive: true });
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const origin = 'http://127.0.0.1:' + Number(port);
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
  const context = await browser.newContext({ viewport: { width: 960, height: 610 }, recordVideo: { dir: work } });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const bodies: Record<string, unknown>[] = [], statuses: number[] = [], errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/model-plan') bodies.push(request.postDataJSON()); });
  page.on('response', response => { if (new URL(response.url()).pathname === '/api/model-plan') statuses.push(response.status()); });
  await page.route(origin + '/material-planning-fixture', route => route.fulfill({ contentType: 'text/html;charset=utf-8', body: `<!doctype html>
    <meta charset="utf-8"><title>BL-10 材质规划夹具</title><style>
    :root{color-scheme:dark}body{margin:38px;font:17px system-ui;background:#171e23;color:#e4edeb}input,button{font:inherit;padding:6px}
    input{width:630px}pre{background:#243438;padding:12px}</style><main><h1>材质规划回执</h1>
    <form><label>输入指令 <input required></label> <button>发令</button></form><p role="status"></p><pre></pre></main>
    <script type="module">
      import {bootstrap} from '/src/kernel/index.js';
      import {PlannerService} from '/src/contracts/services/planner.js';
      import {module} from '/src/command/planner/index.js';
      const planner=(await bootstrap([module])).read(PlannerService);
      const form=document.querySelector('form'),status=document.querySelector('[role=status]'),display=document.querySelector('pre');
      const presets=new Set(['青铜','石灰石','钢']);
      const targets=new Set(['柱身','地面','西墙','南墙']);
      const ids=new Map();
      window.events=[];
      form.addEventListener('submit',async event=>{
        event.preventDefault();
        const input=form.querySelector('input').value;
        const authority=planner.surfaceAuthorization(input);
        const ready=authority?.edits.every(({targetText,presetText})=>targets.has(targetText)&&presets.has(presetText));
        const pairs=ready?authority.edits.map(({targetText,presetText},index)=>({targetRef:'s'+(index+1),targetLabel:targetText,
          presetRef:'p'+(index+1),presetLabel:presetText})):[];
        if(!ids.has(input))ids.set(input,'surface-ui-'+(ids.size+1));
        const requestId=ids.get(input);
        const result=await planner.plan(requestId,input,authority?{accepts:'structure-edit-v1',query:'allow',...(pairs.length&&{surface:{pairs}})}:undefined);
        status.textContent=result.ok?(result.result.kind==='clarification'?result.result.message:'已取得本回合提议'):result.message;
        display.textContent=JSON.stringify(result.ok?{route:result.route,result:result.result}:{code:result.code},null,2);
        window.events.push({requestId,input,authority,result});
      });
    </script>` }));
  await page.goto(origin + '/material-planning-fixture');
  await page.waitForFunction(() => Boolean((window as any).events));
  const input = page.getByRole('textbox', { name: '输入指令' });
  const send = page.getByRole('button', { name: '发令' });
  let expected = 0;
  async function submit(text: string, suffix?: string) {
    await input.fill(text);
    await send.click();
    await page.waitForFunction(count => (window as any).events.length === count, ++expected);
    if (suffix) {
      await page.screenshot({ path: join(out, 'e2-model-fixture-' + suffix + '.png') });
      await page.waitForTimeout(850);
    }
  }
  const compound = '把柱身改成青铜，粗糙度 .82，地面用石灰石，金属度 0';
  await submit(compound, '01-authorized');
  await submit(compound);
  await submit('把东墙改成不存在的材质', '02-no-binding');
  await submit('如果合适就把柱身改成青铜', '03-conditional');
  await submit('把西墙改成青铜，地面用石灰石', '04-reordered');
  await submit('把南墙改成钢', '05-coordinates');
  await submit('把门涂成黄色', '06-legacy');
  const receipts = await page.evaluate(() => (window as any).events);
  const turns = (await readFile(join(scratch, 'fixture-turns.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(receipts[0].authority.edits.map(({ values }: any) => values), [{ roughness: .82 }, { metallic: 0 }]);
  assert.deepEqual(receipts[0].result, receipts[1].result);
  assert.deepEqual(receipts[0].result.result, { kind: 'surface', surface: { edits: [
    { targetRef: 's1', presetRef: 'p1' }, { targetRef: 's2', presetRef: 'p2' },
  ] } });
  assert.equal(receipts[0].result.rawOutput, turns[0].rawOutput);
  for (const index of [2, 3]) assert.deepEqual(receipts[index].result.result, { kind: 'clarification', message: '你想用哪个已登记的预设？' });
  for (const index of [4, 5]) {
    assert.equal(receipts[index].result.code, 'MODEL_PLAN_INVALID_OUTPUT');
    assert.equal(receipts[index].result.rawOutput, undefined);
  }
  assert.equal(receipts[6].authority, null);
  assert.deepEqual(receipts[6].result.result, { kind: 'command', command: { type: 'paint-door', color: '#cb9129' } });
  assert.deepEqual(statuses, [200, 200, 200, 200, 502, 502, 200]);
  assert.equal(turns.length, 6);
  assert.equal(Object.hasOwn(bodies[6]!, 'surface'), false);
  assert.equal((bodies[0]!.surface as any).pairs[0].values, undefined);
  assert.deepEqual(errors, []);
  const samplesMs = await page.evaluate(async ({ input, result, rawOutput, surface }) => {
    const { readModelSurfaceContext } = await import('/src/command/planner/surface-candidate.js' as string);
    const { readModelResult, isModelOutputFor } = await import('/src/command/planner/protocol.js' as string);
    const samples = [];
    for (let batch = 0; batch < 220; batch++) {
      const start = performance.now();
      for (let iteration = 0; iteration < 60; iteration++) {
        const scope = readModelSurfaceContext(surface, input);
        const proposal = readModelResult(result, {}, undefined, 'allow', undefined, undefined, scope);
        if (!proposal || !isModelOutputFor(rawOutput, proposal, {}, undefined, 'allow', undefined, undefined, scope)) throw Error('material proposal changed');
      }
      if (batch >= 20) samples.push((performance.now() - start) / 60);
    }
    return samples;
  }, { input: compound, result: receipts[0].result.result, rawOutput: receipts[0].result.rawOutput, surface: bodies[0]!.surface });
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const browserVersion = browser.version();
  await context.close();
  await page.video()?.saveAs(join(out, 'e2-model-fixture-session.webm'));
  await page.video()?.delete();
  await writeFile(join(out, 'e2-model-fixture-readback.json'), JSON.stringify({ candidate: candidate.gameSha,
    sdkSha256: candidate.sdkDigest, chrome: browserVersion, scope: 'isolated form, bundled same-origin plan service and local Codex protocol process fixture',
    realProviderCalls: 0, actualWorldWrites: 0, bodies, statuses, receipts, turns,
    parser: { batchSize: 60, samplesMs, p50Ms: sorted[99], p95Ms: sorted[189] }, errors }, null, 2) + '\n');
  console.log(JSON.stringify({ candidate: candidate.gameSha, chrome: browserVersion, http: statuses.length, localFixtureTurns: turns.length,
    realProviderCalls: 0, samples: sorted.length, p50Ms: sorted[99], p95Ms: sorted[189] }));
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
  await rm(scratch, { recursive: true, force: true });
}
