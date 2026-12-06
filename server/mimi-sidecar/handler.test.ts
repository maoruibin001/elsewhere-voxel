import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { chmod, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { runCodexPlan } from './codex.ts';
import { readCodexConfig } from './config.ts';
import { createModelPlanHandler } from './handler.ts';
import { getModelCatalog, requestModelPlan } from '../../src/command/planner/client.ts';

const gatewayBounds = { min: [-4, 0, -1], max: [4, 4, 1] };
const structure = {
  plan: { planId: 'gateway', bounds: gatewayBounds, modules: [{ moduleId: 'gateway', bounds: gatewayBounds, dependsOn: [] }] },
  modules: [{
    moduleId: 'gateway', revision: 1, description: {
      kind: 'grid-box-v1', materialId: 'stone', cutout: { min: [-2, 0, -1], max: [2, 3, 1] },
    },
  }],
};
const editContext = {
  objects: [{ ref: 'object-lintel', label: '石架' }],
  anchors: [{ ref: 'anchor-entry', label: '入口' }],
};
const relativeEdit = {
  operation: 'pose', objectRef: 'object-lintel', quarterTurns: -1,
  destination: { kind: 'view-relative', anchorRef: 'anchor-entry', side: 'right', offsetMeters: 2 },
};
const queryPayload = { filters: { name: null, role: 'wall', area: 'courtyard', source: null }, order: 'distance', limit: 2 };
const queryResult = { kind: 'query', query: { filters: { role: 'wall', area: 'courtyard' }, order: 'distance', limit: 2 } };
const waterSources = { sources: [{ ref: 'w1', label: '近处木桥旁的水源' }, { ref: 'w2', label: '远处矮墙旁的水源' }] };
const teleportTarget = { targets: [{ ref: 't1', label: '靠近入口的喷泉边' }] };
const teleportAirTarget = { targets: [{ ref: 't1', label: '喷泉上空' }] };
const teleportCandidates = { targets: [...teleportTarget.targets, { ref: 't2', label: '中央的喷泉边' }] };
const teleportInput = '现在把我送到喷泉边';
const teleportAirInput = '把我传送到喷泉上空，让我从那里落下';
const surfaceInput = '把柱身改成青铜，粗糙度 .82，地面用石灰石，金属度 0';
const surfaceContext = { pairs: [
  { targetRef: 's1', targetLabel: '柱身', presetRef: 'p1', presetLabel: '青铜' },
  { targetRef: 's2', targetLabel: '庭院 · 地面', presetRef: 'p2', presetLabel: '石灰石' },
] };
const surfaceProposal = { edits: surfaceContext.pairs.map(({ targetRef, presetRef }) => ({ targetRef, presetRef })) };
const defaultFixtureModel = 'approved-fixture-model';
const alternateFixtureModel = 'alternate-low-fixture-model';
const fixturePngs = [
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4ICIJAAMVAR7BHnUbAAAAAElFTkSuQmCC',
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQOVEBAAJIAVUvAXatAAAAAElFTkSuQmCC',
];
const referenceBlobs = () => fixturePngs.map(image => new Blob([Buffer.from(image, 'base64')], { type: 'image/png' }));

async function fakeCodex(t: TestContext, variant: string) {
  const identityDirectory = await realpath(await mkdtemp(join(tmpdir(), 'elsewhere-mimi-test-')));
  t.after(() => rm(identityDirectory, { recursive: true, force: true }));
  const binary = join(identityDirectory, 'codex-fixture.mjs');
  await writeFile(binary, '#!' + process.execPath + '\n' + `
    import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    import { createInterface } from 'node:readline';
    import { setTimeout } from 'node:timers/promises';
    import assert from 'node:assert/strict';
    const variant = ${JSON.stringify(variant)};
    const identity = ${JSON.stringify(identityDirectory)};
    const modelSelection = variant === 'model-selection';
    const defaultModel = ${JSON.stringify(defaultFixtureModel)};
    const alternateModel = ${JSON.stringify(alternateFixtureModel)};
    const structure = ${JSON.stringify(structure)};
    const relativeEdit = ${JSON.stringify(relativeEdit)};
    const editContext = ${JSON.stringify(editContext)};
    const teleport = variant.startsWith('teleport-');
    const teleportCombined = variant==='teleport-combined';
    const teleportTarget = ${JSON.stringify(teleportTarget)};
    const teleportAirTarget = ${JSON.stringify(teleportAirTarget)};
    const teleportCandidates = ${JSON.stringify(teleportCandidates)};
    const teleportInput = ${JSON.stringify(teleportInput)};
    const teleportAirInput = ${JSON.stringify(teleportAirInput)};
    const teleportAmbiguous = variant==='teleport-multi' || variant==='teleport-alternative-write';
    const surface = variant.startsWith('surface-');
    const surfaceCombined = variant === 'surface-combined';
    const surfaceEmpty = variant === 'surface-empty' || variant === 'surface-empty-write' || variant === 'surface-conditional';
    const surfaceScope = ${JSON.stringify(surfaceContext)};
    const surfaceProposal = ${JSON.stringify(surfaceProposal)};
    const water = variant.startsWith('water-') || teleportCombined;
    const waterCombined = variant === 'water-combined';
    const waterSources = ${JSON.stringify(waterSources)};
    const edits = variant.startsWith('edit-') || variant === 'query-allow-edit' || waterCombined || teleportCombined;
    const query = variant.startsWith('query-') || waterCombined || teleportCombined;
    const queryOnly = variant.startsWith('query-') && !variant.startsWith('query-allow');
    const queryPayload = ${JSON.stringify(queryPayload)};
    const images = variant.startsWith('image-');
    const imageAuthor = variant === 'image-author';
    const controlled = variant === 'controlled' || variant === 'image-controlled';
    const optedIn = edits || imageAuthor || variant.startsWith('structured-');
    const fixturePngs = ${JSON.stringify(fixturePngs)};
    assert.equal(process.env.OPENAI_API_KEY, undefined);
    assert.equal(process.env.CODEX_HOME, identity);
    if (variant === 'stalled') setInterval(() => {}, 1_000);
    const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
    for await (const line of createInterface({ input: process.stdin })) {
      const {id, method, params} = JSON.parse(line);
      if (variant === 'stalled') continue;
      const respond = result => send({ id, result });
      if (method === 'initialize') respond({userAgent:'fixture'});
      if (method === 'account/read') {
        assert.equal(params.refreshToken, false);
        respond({ account: variant === 'not-logged-in' ? null : { type:'chatgpt', email:'hidden-for-fixture' } });
      }
      if (method === 'model/list') {
        assert.equal(params.includeHidden,false);
        assert.equal(params.modelProvider,'openai');
        if (modelSelection) {
          appendFileSync(join(identity,'catalog-rpc.log'),String(params.cursor)+'\\n');
          if (!params.cursor) respond({nextCursor:'next-page',data:[
            {model:defaultModel,displayName:'默认低成本模型',inputModalities:['text','image'],supportedReasoningEfforts:[{reasoningEffort:'low'}]},
            {model:'extra-expensive-fixture-model',inputModalities:['text','image']},
            {model:'metadata-hidden-fixture-model',hidden:true,inputModalities:['text']},
            {model:'high-effort-fixture-model',inputModalities:['text'],supportedReasoningEfforts:[{reasoningEffort:'high'}]},
          ]});
          else {
            assert.equal(params.cursor,'next-page');
            respond({nextCursor:null,data:existsSync(join(identity,'remove-alternate'))?[]:[
              {model:alternateModel,displayName:'第二个低成本模型',inputModalities:['text'],supportedReasoningEfforts:[{reasoningEffort:'low'}]},
            ]});
          }
        } else {
          assert.equal(images, true);
          respond({data:[{model:defaultModel,inputModalities:variant==='image-unsupported' ? ['text'] : ['text','image']}]});
        }
      }
      if (method === 'thread/start') {
        assert.equal(params.ephemeral, true);
        assert.equal(params.sandbox, 'read-only');
        assert.equal(params.approvalPolicy, 'never');
        assert.equal(params.allowProviderModelFallback, false);
        assert.equal(params.serviceTier, 'default');
        assert.equal(params.developerInstructions.includes('One cell is 0.25 m'), optedIn);
        assert.equal(params.developerInstructions.includes('find, list or count'), query);
        assert.equal(params.developerInstructions.includes('Never guess a water source'), water);
        assert.equal(params.developerInstructions.includes('unique confirmed target'), teleport);
        assert.equal(params.developerInstructions.includes('game-authorized pairs'), surface);
        respond({
          model: variant === 'different-model' ? 'incorrect-model' : params.model,
          modelProvider: variant === 'different-provider' ? 'unknown' : 'openai',
          cwd: params.cwd,
          approvalPolicy: 'never',
          sandbox: {type:'readOnly', networkAccess:false},
          thread: {id:modelSelection ? 'fixture-thread-'+params.model : 'fixture-thread', ephemeral:true},
        });
      }
      if (method === 'turn/start') {
        assert.notEqual(variant, 'not-logged-in');
        assert.notEqual(variant, 'different-model');
        assert.notEqual(variant, 'different-provider');
        assert.equal(params.threadId,modelSelection?'fixture-thread-'+params.model:'fixture-thread');
        assert.ok(params.clientUserMessageId);
        assert.equal(params.effort,'low');
        const required = queryOnly || (images && !imageAuthor) ? ['action','message'] : ['action','color','message'];
        if (optedIn) required.push('structure');
        if (edits) required.push('edit');
        if (query) required.push('query');
        if (water) required.push('water');
        if (teleport) required.push('teleport');
        if (surfaceCombined) required.push('structure','edit','query');
        if (surface) required.push('surface');
        assert.deepEqual(params.outputSchema.required, required);
        assert.equal(params.outputSchema.properties.action.enum.includes('structure'), optedIn);
        assert.equal(params.outputSchema.properties.action.enum.includes('edit'), edits);
        if (query) {
          const action = params.outputSchema.properties.action.enum;
          if (queryOnly) assert.deepEqual(action, ['query','clarify']);
          else assert.ok(action.includes('query') && action.includes('build'));
          const payload = params.outputSchema.properties.query.anyOf[1];
          assert.deepEqual(payload.required, ['filters','order','limit']);
          assert.deepEqual(payload.properties.filters.anyOf[1].required, ['name','role','area','source']);
          assert.equal(params.input.length, 1);
          assert.equal(params.clientUserMessageId.startsWith(teleportCombined?'teleport-':waterCombined?'water-':'query-'), true);
          if (queryOnly) assert.equal(params.input[0].text, '查找庭院两面墙，按距离排序');
        }
        if (water) {
          const input=JSON.parse(params.input[0].text);
          const places=variant==='water-place';
          assert.deepEqual(Object.keys(input),teleportCombined?['playerRequest','editContext','waterContext','teleportContext']:
            waterCombined?['playerRequest','editContext','waterContext']:['playerRequest','waterContext']);
          assert.deepEqual(input.waterContext,places?{sources:[]}:waterSources);
          assert.equal(input.playerRequest.length>0,true);
          const variants=params.outputSchema.properties.water.anyOf;
          assert.equal(variants.length,places?2:4);
          assert.deepEqual(variants[1].properties.kind.enum,['place-here']);
          if(!places){
            assert.deepEqual(variants[2].properties.sourceRef.enum,['w1','w2']);
            assert.deepEqual(variants[3].properties.sourceRef.enum,['w1','w2']);
          }
        }
        if (teleport) {
          const input=JSON.parse(params.input[0].text);
          const empty=variant==='teleport-empty';
          assert.deepEqual(input.teleportContext,empty?{targets:[]}:teleportAmbiguous?teleportCandidates:
            variant==='teleport-airborne'?teleportAirTarget:teleportTarget);
          assert.equal(input.playerRequest,variant==='teleport-airborne'?teleportAirInput:teleportInput);
          const variants=params.outputSchema.properties.teleport;
          if(empty||teleportAmbiguous){
            assert.deepEqual(variants,{type:'null'});
            assert.deepEqual(params.outputSchema.properties.action.enum,['clarify']);
          }else{
            assert.deepEqual(variants.anyOf[1].required,['targetRef']);
            assert.deepEqual(variants.anyOf[1].properties.targetRef.enum,['t1']);
          }
        }
        if (surface) {
          const input=JSON.parse(params.input[0].text);
          assert.deepEqual(Object.keys(input),['playerRequest','surfaceContext']);
          assert.deepEqual(input.surfaceContext,surfaceEmpty?{pairs:[]}:surfaceScope);
          if(variant!=='surface-conditional') assert.equal(input.playerRequest,'把柱身改成青铜，把地面改成石灰石');
          else assert.match(input.playerRequest,/需要澄清/);
          assert.ok(!params.input[0].text.includes('.82') && !params.input[0].text.includes('金属度'));
          const output=params.outputSchema.properties;
          assert.deepEqual(output.action.enum,surfaceEmpty?['clarify']:['surface','clarify']);
          if(surfaceEmpty) assert.deepEqual(output.surface,{type:'null'});
          else assert.deepEqual(output.surface.anyOf[1].properties.edits.items.anyOf.map(x=>[
            x.properties.targetRef.enum[0],x.properties.presetRef.enum[0]]),[['s1','p1'],['s2','p2']]);
          if(surfaceCombined) for(const name of ['structure','edit','query']) assert.deepEqual(output[name],{type:'null'});
        }
        if (images) {
          assert.notEqual(variant, 'image-unsupported');
          assert.equal(params.input[0].type, 'text');
          assert.equal(params.input.length, 3);
          for (const [index, part] of params.input.slice(1).entries()) {
            assert.deepEqual(part, {type:'localImage',path:join(process.cwd(),'reference-'+(index+1)+'.png'),detail:'auto'});
            assert.deepEqual(readFileSync(part.path), Buffer.from(fixturePngs[index], 'base64'));
            assert.equal(statSync(part.path).mode & 0o777, 0o600);
          }
          writeFileSync(join(identity, 'image-turn.json'), JSON.stringify({cwd:process.cwd(), filenames:params.input.slice(1).map(part=>part.path),
            input:params.input[0].text, keys:params.outputSchema.required}));
        }
        if (edits) {
          const input = JSON.parse(params.input[0].text);
          assert.ok(typeof input.playerRequest === 'string' && input.playerRequest.length > 0);
          assert.deepEqual(input.editContext, variant === 'edit-no-context' ? undefined : editContext);
        }
        const ref = {threadId:params.threadId, turnId:modelSelection?'fixture-turn-'+params.clientUserMessageId:'fixture-turn'};
        if (modelSelection) {
          assert.equal(params.serviceTierForTurn,'default');
          appendFileSync(join(identity,'selected-turns.jsonl'),JSON.stringify({id:params.clientUserMessageId,model:params.model,effort:params.effort})+'\\n');
          if(params.clientUserMessageId==='model-reroute'){
            send({method:'model/rerouted',params:{...ref,fromModel:params.model,toModel:'extra-expensive-fixture-model'}});
          }
        }
        if (controlled) {
          respond({turn:{id:ref.turnId}});
          writeFileSync(join(identity, 'turn-started.json'), JSON.stringify({pid:process.pid,cwd:process.cwd()}));
          while (!existsSync(join(identity, 'allow-result'))) await setTimeout(10);
        }
        if (variant === 'rerouted') {
          send({method:'model/rerouted',params:{...ref, fromModel:params.model, toModel:'expensive-model'}});
          send({method:'warning',params:{tail:'x'.repeat(250_000)}});
        }
        if (variant === 'structured-invalid') structure.modules[0].description.materialId = 'unsupported';
        if (variant === 'edit-unknown-anchor') relativeEdit.destination.anchorRef = 'wrong-anchor';
        const legacyPlan = images && !imageAuthor ? (variant === 'image-injection'
          ? {action:'build',color:null,message:null}
          : {action:'image-analysis',message:'画面有两处色块，实际尺寸无法确定。'})
          : edits ? variant === 'edit-ambiguous'
          ? {action:'clarify',color:null,message:'要把哪件结构移到哪里？',structure:null,edit:null}
          : {action:'edit',color:null,message:null,structure:null,edit:relativeEdit}
          : variant === 'invalid' ? {action:'undo',color:null,message:null,position:[0,0,0]}
          : variant === 'clarify' ? {action:'clarify',color:null,message:'你想修改哪个部位？'}
          : variant === 'structured-clarify' ? {action:'clarify',color:null,message:'你想把石门建在哪里？',structure:null}
          : variant === 'structured-command' ? {action:'paint-door',color:'#cb9129',message:null,structure:null}
          : optedIn || variant === 'legacy-structure' ? {action:'structure',color:null,message:null,structure}
          : {action:'paint-door',color:'#cb9129',message:null};
        const queryPlan = {action:'query',message:null,query:queryPayload};
        const waterBase={action:'water',color:null,message:null};
        const waterPlan=variant==='water-place' ? {...waterBase,water:{kind:'place-here',depthMeters:null,inletMetersPerSecond:null}}
          : variant==='water-ambiguous' ? {...waterBase,action:'clarify',message:'要删除木桥旁还是矮墙旁的水源？',water:null}
          : variant==='water-combined' ? {...waterBase,action:'query',structure:null,edit:null,query:queryPayload,water:null}
          : {...waterBase,water:{kind:'remove',sourceRef:variant==='water-wrong-ref'?'w3':'w1',
              ...(variant==='water-injection'?{worldId:'other',cellX:20}: {})}};
        const teleportBase={action:'teleport',color:null,message:null,teleport:{targetRef:'t1'}};
        const teleportPlan=teleportCombined?{...teleportBase,structure:null,edit:null,query:null,water:null}:
          variant==='teleport-alternative-write'?{...teleportBase,action:'build',teleport:null}:
          teleportAmbiguous||variant==='teleport-empty'?{...teleportBase,action:'clarify',teleport:null,message:'要传送到哪一座喷泉边？'}:
          variant==='teleport-wrong-ref'?{...teleportBase,teleport:{targetRef:'t2'}}:
          variant==='teleport-injected-flight'?{...teleportBase,teleport:{targetRef:'t1',allowAirborne:true}}:teleportBase;
        const surfaceBase={action:'surface',color:null,message:null,surface:surfaceProposal};
        const surfacePlan=surfaceCombined?{...surfaceBase,structure:null,edit:null,query:null}:
          variant==='surface-empty-write'?{...surfaceBase,action:'build',surface:null}:
          surfaceEmpty?{...surfaceBase,action:'clarify',message:'要改变哪个表面并用哪种预设？',surface:null}:
          variant==='surface-reorder'?{...surfaceBase,surface:{edits:surfaceProposal.edits.toReversed()}}:
          variant==='surface-injected'?{...surfaceBase,surface:{edits:[surfaceProposal.edits[0],{...surfaceProposal.edits[1],position:[0,0,0]}]}}:
          surfaceBase;
        const plan = surface ? surfacePlan : teleport ? teleportPlan : water ? waterPlan : variant === 'query-allow-edit' ? {...legacyPlan,query:null}
          : variant === 'query-allow' ? {...queryPlan,color:null}
          : variant === 'query-clarify' ? {action:'clarify',message:'要查哪片区域？',query:null}
          : variant === 'query-forbidden-write' ? {action:'undo',message:null,query:null}
          : variant === 'query-scope' ? {...queryPlan,query:{...queryPayload,worldId:'other-slot'}}
          : query ? queryPlan : legacyPlan;
        const prefix = variant === 'oversized' ? ' '.repeat(1_048_576)
          : variant === 'structured-oversized' ? '界'.repeat(22_000) : '  ';
        const text = prefix + JSON.stringify(plan, null, 2) + '\\n';
        if (optedIn || query || water || teleport || surface) send({method:'item/completed',params:{...ref,turnId:'wrong-turn',item:{
          type:'agentMessage',phase:'final_answer',text:variant==='query-other-turn' ? text : 'wrong-turn-placeholder',
        }}});
        if (variant !== 'query-other-turn') send({method:'item/completed',params:{...ref,item:{type:'agentMessage',phase:'final_answer',text}}});
        if (!controlled) respond({turn:{id:ref.turnId}});
        const actualModel=params.clientUserMessageId==='model-wrong-final' ? 'extra-expensive-fixture-model' : params.model;
        send({method:'turn/completed',params:{threadId:ref.threadId,turn:{id:ref.turnId,status:'completed',model:actualModel}}});
      }
    }`, 'utf8');
  await chmod(binary, 0o700);
  return {
    EW_MIMI_CODEX_HOME: identityDirectory,
    EW_MIMI_CODEX_BIN: binary,
    EW_MIMI_MODEL: 'approved-fixture-model',
    EW_MIMI_REQUEST_LIMIT: '1',
    OPENAI_API_KEY: 'do-not-inherit',
  };
}

async function startHandler(t: TestContext, config: NodeJS.ProcessEnv) {
  const handler = createModelPlanHandler(config);
  const activity = new EventEmitter();
  let receivedPosts = 0;
  let disconnected = 0;
  const server = createServer(async (req, res) => {
    if (req.method === 'POST') {
      req.once('end', () => setImmediate(() => {
        receivedPosts++;
        activity.emit('post');
      }));
      res.once('close', () => {
        if (res.writableFinished) return;
        disconnected++;
        activity.emit('disconnect');
      });
    }
    if (!await handler(req, res)) res.writeHead(404).end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;
  return {
    origin,
    status: () => fetch(origin + '/api/model-plan/status'),
    models: () => fetch(origin + '/api/model-plan/status?models=1'),
    post: (requestId: string, input: string, accepts?: string, signal?: AbortSignal, editContext?: unknown, query?: unknown,
      model?: string, water?: unknown, teleport?: unknown, surface?: unknown) => fetch(origin + '/api/model-plan', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({requestId,input,accepts,editContext,query,model,water,teleport,surface}),
      signal,
    }),
    async waitForPosts(count: number) {
      const signal = AbortSignal.timeout(3_000);
      while (receivedPosts < count) await once(activity, 'post', { signal });
    },
    async waitForDisconnected(count: number) {
      const signal = AbortSignal.timeout(3_000);
      while (disconnected < count) await once(activity, 'disconnect', { signal });
    },
  };
}

async function readStartedTurn(identity: string): Promise<{ pid: number; cwd: string }> {
  const signal = AbortSignal.timeout(3_000);
  for (;;) {
    try {
      return JSON.parse(await readFile(join(identity, 'turn-started.json'), 'utf8'));
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      await wait(10, undefined, { signal });
    }
  }
}

const queryInput = '查找庭院两面墙，按距离排序';

test('query-only browser client and loopback sidecar keep the raw answer and deduplicate only the same negotiation', async t => {
  const site = await startHandler(t, await fakeCodex(t, 'query-success'));
  const original = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (path: string, options: RequestInit) => original(new URL(path, site.origin), options));
  const requestId = 'query-case-1';
  const options = { query: 'only', accepts: 'structure-edit-v1', editContext } as const;
  const [first, duplicate] = await Promise.all([
    requestModelPlan(requestId, queryInput, options), requestModelPlan(requestId, queryInput, options),
  ]);
  assert.ok(first.ok && first.rawOutput);
  assert.deepEqual(first.result, queryResult);
  assert.equal(first.rawOutput, '  ' + JSON.stringify({ action: 'query', message: null, query: queryPayload }, null, 2) + '\n');
  assert.deepEqual(duplicate, first);
  assert.equal(first.route.turnId, 'fixture-turn');
  const changed = await requestModelPlan(requestId, queryInput, { ...options, query: 'allow' });
  assert.ok(!changed.ok);
  assert.equal(changed.code, 'MODEL_PLAN_REQUEST_CONFLICT');
});

test('query allow works beside the requested legacy format and preserves an opted-in edit', async t => {
  const query = await startHandler(t, await fakeCodex(t, 'query-allow'));
  const edit = await startHandler(t, await fakeCodex(t, 'query-allow-edit'));
  assert.deepEqual((await (await query.post('query-legacy', queryInput, undefined, undefined, undefined, 'allow')).json()).result, queryResult);
  assert.deepEqual((await (await edit.post('query-with-edit', '移到右边再转九十度', 'structure-edit-v1', undefined, editContext, 'allow')).json()).result,
    { kind: 'edit', edit: relativeEdit });
});

test('query only accepts a clarification and fails closed on writes, world scope, and final text from another turn', async t => {
  const clarify = await startHandler(t, await fakeCodex(t, 'query-clarify'));
  const post = (testSite: typeof clarify) => testSite.post('query-only', queryInput, undefined, undefined, undefined, 'only');
  assert.deepEqual((await (await post(clarify)).json()).result, { kind: 'clarification', message: '要查哪片区域？' });
  for (const [variant, code] of [['query-forbidden-write', 'MODEL_PLAN_INVALID_OUTPUT'], ['query-scope', 'MODEL_PLAN_INVALID_OUTPUT'],
    ['query-other-turn', 'MODEL_PLAN_PROVIDER_FAILED']]) {
    const site = await startHandler(t, await fakeCodex(t, variant));
    const response = await post(site);
    assert.equal(response.status, 502);
    assert.deepEqual(Object.keys(await response.clone().json()).sort(), ['code', 'message', 'ok', 'requestId']);
    assert.equal((await response.json()).code, code);
  }
});

test('malformed query negotiation and image plus query requests fail before taking the provider budget', async t => {
  const site = await startHandler(t, await fakeCodex(t, 'query-success'));
  assert.equal((await site.post('query-invalid-mode', queryInput, undefined, undefined, undefined, 'unknown')).status, 400);
  const form = new FormData();
  form.append('plan', JSON.stringify({ requestId: 'query-with-image', input: queryInput, imageMode: 'analyze', query: 'only' }));
  form.append('reference', referenceBlobs()[0]!, 'reference.png');
  assert.equal((await fetch(site.origin + '/api/model-plan', { method: 'POST', body: form })).status, 400);
  assert.equal((await site.post('query-not-charged', queryInput, undefined, undefined, undefined, 'only')).status, 200);
});

test('same-origin water placement fixture has no coordinates, persists only the proposal, and rejects any scope changes for the same ID', async t => {
  const site = await startHandler(t, await fakeCodex(t, 'water-place'));
  const original = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (path: string, options: RequestInit) => original(new URL(path, site.origin), options));
  const options = { water: { sources: [] } } as const;
  const id = 'water-here';
  const input = '这里引水';
  const [first, duplicate] = await Promise.all([requestModelPlan(id, input, options), requestModelPlan(id, input, options)]);
  assert.ok(first.ok);
  assert.deepEqual(first.result, { kind: 'water', water: { kind: 'place-here' } });
  assert.equal(first.rawOutput, '  ' + JSON.stringify({ action: 'water', color: null, message: null,
    water: { kind: 'place-here', depthMeters: null, inletMetersPerSecond: null } }, null, 2) + '\n');
  assert.deepEqual(duplicate, first);
  const changed = await requestModelPlan(id, input, { water: waterSources });
  assert.ok(!changed.ok && changed.code === 'MODEL_PLAN_REQUEST_CONFLICT');
});

test('water targeting supports approved aliases and ambiguity, including the combined query and structure schemas', async t => {
  const remove = await startHandler(t, await fakeCodex(t, 'water-remove'));
  const clarify = await startHandler(t, await fakeCodex(t, 'water-ambiguous'));
  const combined = await startHandler(t, await fakeCodex(t, 'water-combined'));
  const removed = await remove.post('water-remove-exact', '删掉近处木桥旁的水源', undefined, undefined, undefined, undefined, undefined, waterSources);
  assert.equal(removed.status, 200);
  assert.deepEqual((await removed.json()).result, { kind: 'water', water: { kind: 'remove', sourceRef: 'w1' } });
  const asked = await clarify.post('water-remove-unclear', '水源给我删了', undefined, undefined, undefined, undefined, undefined, waterSources);
  assert.equal(asked.status, 200);
  assert.deepEqual((await asked.json()).result, { kind: 'clarification', message: '要删除木桥旁还是矮墙旁的水源？' });
  const query = await combined.post('water-query-coexist', queryInput, 'structure-edit-v1', undefined, editContext, 'allow', undefined, waterSources);
  assert.equal(query.status, 200);
  assert.deepEqual((await query.json()).result, queryResult);
});

test('out-of-scope water replies expose neither raw instructions nor a usable plan', async t => {
  for (const variant of ['water-wrong-ref', 'water-injection']) {
    const site = await startHandler(t, await fakeCodex(t, variant));
    const response = await site.post(variant, '删掉木桥旁的水源', undefined, undefined, undefined, undefined, undefined, waterSources);
    assert.equal(response.status, 502);
    const result = await response.json();
    assert.equal(result.code, 'MODEL_PLAN_INVALID_OUTPUT');
    assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok', 'requestId']);
  }
});

test('invalid water negotiation stays local and valid maximal aliases fit alongside old structures', async t => {
  const site = await startHandler(t, await fakeCodex(t, 'water-place'));
  const invalidQuery = await site.post('water-in-query-only', '查水源', undefined, undefined, undefined, 'only', undefined, { sources: [] });
  assert.equal(invalidQuery.status, 400);
  const image = new FormData();
  image.append('plan', JSON.stringify({ requestId: 'water-image', input: '', imageMode: 'analyze', water: { sources: [] } }));
  image.append('reference', referenceBlobs()[0]!, 'reference.png');
  assert.equal((await fetch(site.origin + '/api/model-plan', { method: 'POST', body: image })).status, 400);
  const malformed = await site.post('water-durable-id', '删选中的水源', undefined, undefined, undefined, undefined, undefined,
    { sources: [{ ref: 'water-internal', label: '选中水源' }] });
  assert.equal(malformed.status, 400);
  const success = await site.post('water-first-valid', '这里引水', undefined, undefined, undefined, undefined, undefined, { sources: [] });
  assert.equal(success.status, 200);

  const unavailable = await startHandler(t, {});
  const maximum = { sources: Array.from({ length: 32 }, (_, i) => ({ ref: `w${i + 1}`, label: '屋'.repeat(80) })) };
  const limited = await unavailable.post('water-chinese-full', '这里引水', 'structure-edit-v1', undefined, editContext, 'allow', undefined, maximum);
  assert.equal(limited.status, 503);
  assert.equal((await limited.json()).code, 'MODEL_PLAN_NOT_CONFIGURED');
  assert.equal((await unavailable.post('legacy-body-limit', '屋'.repeat(4_200))).status, 413);
});

test('one scoped HTTP teleport without host identities keeps the same verified turn for duplicate reads', async t => {
  const site = await startHandler(t, await fakeCodex(t, 'teleport-direct'));
  const original = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (path: string, options: RequestInit) => original(new URL(path, site.origin), options));
  const conditions = { teleport: teleportTarget };
  const id = 'teleport-direct-1';
  const [first, second] = await Promise.all([requestModelPlan(id, teleportInput, conditions), requestModelPlan(id, teleportInput, conditions)]);
  assert.ok(first.ok && first.rawOutput);
  assert.deepEqual(first.result, { kind: 'teleport', teleport: { targetRef: 't1' } });
  assert.equal(first.rawOutput, '  ' + JSON.stringify({ action: 'teleport', color: null, message: null, teleport: { targetRef: 't1' } }, null, 2) + '\n');
  assert.equal(first.route.turnId, 'fixture-turn');
  assert.deepEqual(first, second);
  const changed = await requestModelPlan(id, teleportInput, { teleport: teleportCandidates });
  assert.ok(!changed.ok && changed.code === 'MODEL_PLAN_REQUEST_CONFLICT');
});

test('combined scopes preserve all active fields, while an authorized airborne request sends no airborne flag to the model', async t => {
  const combined = await startHandler(t, await fakeCodex(t, 'teleport-combined'));
  const mix = await combined.post('teleport-composite', teleportInput, 'structure-edit-v1', undefined, editContext, 'allow', undefined,
    waterSources, teleportTarget);
  assert.equal(mix.status, 200);
  const receipt = await mix.json();
  assert.equal(JSON.parse(receipt.rawOutput).water, null);
  assert.deepEqual(receipt.result, { kind: 'teleport', teleport: { targetRef: 't1' } });
  const air = await startHandler(t, await fakeCodex(t, 'teleport-airborne'));
  const drop = await air.post('teleport-allow-drop', teleportAirInput, undefined, undefined, undefined, undefined, undefined, undefined,
    { ...teleportAirTarget, allowAirborne: true });
  assert.equal(drop.status, 200);
  const dropReply = await drop.json();
  assert.deepEqual(dropReply.result, receipt.result);
  assert.equal(dropReply.rawOutput.includes('allowAirborne'), false);
});

test('unresolved teleport destinations allow clarification alone, never a fallback world write', async t => {
  for (const [variant, context] of [['teleport-empty', { targets: [] }], ['teleport-multi', teleportCandidates]] as const) {
    const site = await startHandler(t, await fakeCodex(t, variant));
    const response = await site.post(variant, teleportInput, undefined, undefined, undefined, undefined, undefined, undefined, context);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).result, { kind: 'clarification', message: '要传送到哪一座喷泉边？' });
  }
  for (const [variant, context] of [['teleport-alternative-write', teleportCandidates], ['teleport-wrong-ref', teleportTarget],
    ['teleport-injected-flight', teleportTarget]] as const) {
    const site = await startHandler(t, await fakeCodex(t, variant));
    const response = await site.post(variant, teleportInput, undefined, undefined, undefined, undefined, undefined, undefined, context);
    assert.equal(response.status, 502);
    const receipt = await response.json();
    assert.equal(receipt.code, 'MODEL_PLAN_INVALID_OUTPUT');
    assert.deepEqual(Object.keys(receipt).sort(), ['code', 'message', 'ok', 'requestId']);
  }
});

test('HTTP independently denies unauthorized language, artificial air permission, images and query only before opening a turn', async t => {
  const site = await startHandler(t, await fakeCodex(t, 'teleport-direct'));
  const post = (input: string, teleport: unknown, query?: string) => site.post('teleport-gated', input, undefined, undefined, undefined,
    query, undefined, undefined, teleport);
  for (const text of ['能把我送到喷泉边吗？', '如果安全就把我送到喷泉边', '别把我送到喷泉边', '「现在把我送到喷泉边」', '把我送到那边']) {
    const denied = await post(text, teleportTarget);
    assert.equal(denied.status, 400);
    assert.equal((await denied.json()).code, 'MODEL_PLAN_TELEPORT_NOT_AUTHORIZED');
  }
  assert.equal((await post(teleportInput, { ...teleportTarget, allowAirborne: true })).status, 400);
  assert.equal((await post(teleportInput, teleportTarget, 'only')).status, 400);
  const form = new FormData();
  form.append('plan', JSON.stringify({ requestId: 'teleport-image', input: teleportInput, imageMode: 'analyze', teleport: teleportTarget }));
  form.append('reference', referenceBlobs()[0]!, 'reference.png');
  assert.equal((await fetch(site.origin + '/api/model-plan', { method: 'POST', body: form })).status, 400);
  assert.equal((await post(teleportInput, teleportTarget)).status, 200);
});

test('BL-10 reuses the same completed material turn and preserves the byte-for-byte ordered assistant result', async t => {
  const site = await startHandler(t, await fakeCodex(t, 'surface-combined'));
  const original = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (path: string, options: RequestInit) => original(new URL(path, site.origin), options));
  const options = { accepts: 'structure-edit-v1', query: 'allow', surface: surfaceContext } as const;
  const id = 'surface-two-1';
  const [first, duplicate] = await Promise.all([requestModelPlan(id, surfaceInput, options), requestModelPlan(id, surfaceInput, options)]);
  assert.ok(first.ok && first.rawOutput && first.route.turnId === 'fixture-turn');
  assert.deepEqual(first.result, { kind: 'surface', surface: surfaceProposal });
  assert.equal(first.rawOutput, '  ' + JSON.stringify({ action: 'surface', color: null, message: null, surface: surfaceProposal,
    structure: null, edit: null, query: null }, null, 2) + '\n');
  assert.deepEqual(first, duplicate);
  const changed = await requestModelPlan(id, surfaceInput, { ...options, surface: { pairs: [] } });
  assert.ok(!changed.ok && changed.code === 'MODEL_PLAN_REQUEST_CONFLICT');
});

test('BL-10 no bindings and a conditional material wish receive clarification only', async t => {
  const unbound = await startHandler(t, await fakeCodex(t, 'surface-empty'));
  const conditional = await startHandler(t, await fakeCodex(t, 'surface-conditional'));
  const alternative = await startHandler(t, await fakeCodex(t, 'surface-empty-write'));
  for (const [site, input] of [[unbound, surfaceInput], [conditional, '如果合适，' + surfaceInput]] as const) {
    const res = await site.post('surface-implicit-clarification', input);
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).result, { kind: 'clarification', message: '要改变哪个表面并用哪种预设？' });
  }
  const rejected = await alternative.post('surface-no-fallback', surfaceInput);
  assert.equal(rejected.status, 502);
  assert.equal((await rejected.json()).code, 'MODEL_PLAN_INVALID_OUTPUT');
});

test('BL-10 rejects reordered proposals and foreign fields without exposing the assistant raw output', async t => {
  for (const variant of ['surface-reorder', 'surface-injected']) {
    const site = await startHandler(t, await fakeCodex(t, variant));
    const rejected = await site.post(variant, surfaceInput, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, surfaceContext);
    assert.equal(rejected.status, 502);
    const body = await rejected.json();
    assert.equal(body.code, 'MODEL_PLAN_INVALID_OUTPUT');
    assert.deepEqual(Object.keys(body).sort(), ['code', 'message', 'ok', 'requestId']);
  }
});

test('BL-10 malformed scope, competing writes, image and query-only are refused before any available turn is taken', async t => {
  const site = await startHandler(t, await fakeCodex(t, 'surface-valid'));
  const request = (overrides: Record<string, unknown>) => fetch(site.origin + '/api/model-plan', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'surface-request-authorization', input: surfaceInput, surface: surfaceContext, ...overrides }),
  });
  for (const overrides of [
    { input: '造一间小屋' }, { input: '如果合适，' + surfaceInput }, { query: 'only' }, { water: { sources: [] } },
    { teleport: teleportTarget }, { accepts: 'structure-edit-v1', editContext }, { surface: { pairs: [surfaceContext.pairs[0]] } },
    { surface: { ...surfaceContext, values: { roughness: .82 } } },
  ]) {
    const res = await request(overrides);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).code, 'MODEL_PLAN_SURFACE_NOT_AUTHORIZED');
  }
  const form = new FormData();
  form.append('plan', JSON.stringify({ requestId: 'surface-image', input: surfaceInput, imageMode: 'analyze', surface: surfaceContext }));
  form.append('reference', referenceBlobs()[0]!, 'reference.png');
  assert.equal((await fetch(site.origin + '/api/model-plan', { method: 'POST', body: form })).status, 400);
  assert.equal((await request({})).status, 200);
});

const approvedSelections = [defaultFixtureModel, alternateFixtureModel, 'metadata-hidden-fixture-model',
  'high-effort-fixture-model', 'removed-fixture-model'].join(',');

test('the model catalog intersects owner approval with current Codex capabilities without starting a turn', async t => {
  const config = await fakeCodex(t, 'model-selection');
  const site = await startHandler(t, { ...config, EW_MIMI_ALLOWED_MODELS: approvedSelections });
  assert.deepEqual(await (await site.status()).json(), { configured: true, model: defaultFixtureModel, provider: 'openai' });
  await assert.rejects(readFile(join(config.EW_MIMI_CODEX_HOME, 'catalog-rpc.log')), { code: 'ENOENT' });
  const original = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (path: string, options: RequestInit) => original(new URL(path, site.origin), options));
  const [first, second] = await Promise.all([getModelCatalog(), getModelCatalog()]);
  assert.deepEqual(first, { ok: true, defaultModel: defaultFixtureModel, models: [
    { model: defaultFixtureModel, label: '默认低成本模型', supportsImages: true, supportedReasoningEfforts: ['low'] },
    { model: alternateFixtureModel, label: '第二个低成本模型', supportsImages: false, supportedReasoningEfforts: ['low'] },
  ] });
  assert.deepEqual(second, first);
  assert.equal(await readFile(join(config.EW_MIMI_CODEX_HOME, 'catalog-rpc.log'), 'utf8'), 'undefined\nnext-page\n');
  await assert.rejects(readFile(join(config.EW_MIMI_CODEX_HOME, 'selected-turns.jsonl')), { code: 'ENOENT' });
});

test('each explicit next turn uses its selected model, including default-compatible reads and duplicate IDs', async t => {
  const config = await fakeCodex(t, 'model-selection');
  const site = await startHandler(t, { ...config, EW_MIMI_ALLOWED_MODELS: approvedSelections, EW_MIMI_REQUEST_LIMIT: '2' });
  const original = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (path: string, options: RequestInit) => original(new URL(path, site.origin), options));
  const text = '把门涂成黄色';
  const selected = await requestModelPlan('model-selected', text, { model: alternateFixtureModel });
  assert.ok(selected.ok);
  assert.deepEqual(selected.route, { kind: 'codex', provider: 'openai', model: alternateFixtureModel,
    threadId: `fixture-thread-${alternateFixtureModel}`, turnId: 'fixture-turn-model-selected' });
  const same = await requestModelPlan('model-selected', text, { model: alternateFixtureModel });
  assert.deepEqual(same, selected);
  const changed = await requestModelPlan('model-selected', text, { model: defaultFixtureModel });
  assert.ok(!changed.ok && changed.code === 'MODEL_PLAN_REQUEST_CONFLICT');
  const second = await requestModelPlan('model-new-turn', text);
  assert.ok(second.ok);
  assert.equal(second.route.model, defaultFixtureModel);
  assert.equal(second.route.turnId, 'fixture-turn-model-new-turn');
  const calls = (await readFile(join(config.EW_MIMI_CODEX_HOME, 'selected-turns.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(calls, [{ id: 'model-selected', model: alternateFixtureModel, effort: 'low' },
    { id: 'model-new-turn', model: defaultFixtureModel, effort: 'low' }]);
});

test('an unapproved, removed or incompatible selection never starts a fallback turn', async t => {
  const config = await fakeCodex(t, 'model-selection');
  const site = await startHandler(t, { ...config, EW_MIMI_ALLOWED_MODELS: approvedSelections, EW_MIMI_REQUEST_LIMIT: '3' });
  const denied = await site.post('model-unapproved', '把门涂成黄色', undefined, undefined, undefined, undefined, 'extra-expensive-fixture-model');
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, 'MODEL_PLAN_MODEL_NOT_APPROVED');
  const invalid = await site.post('model-malformed', '把门涂成黄色', undefined, undefined, undefined, undefined, 'model/expensive');
  assert.equal(invalid.status, 400);
  await assert.rejects(readFile(join(config.EW_MIMI_CODEX_HOME, 'catalog-rpc.log')), { code: 'ENOENT' });
  assert.equal((await site.models()).status, 200);
  await writeFile(join(config.EW_MIMI_CODEX_HOME, 'remove-alternate'), 'fixture');
  const removed = await site.post('model-disappeared', '把门涂成黄色', undefined, undefined, undefined, undefined, alternateFixtureModel);
  assert.equal(removed.status, 422);
  assert.equal((await removed.json()).code, 'MODEL_PLAN_MODEL_UNAVAILABLE');
  await rm(join(config.EW_MIMI_CODEX_HOME, 'remove-alternate'));
  const form = new FormData();
  form.append('plan', JSON.stringify({ requestId: 'model-no-images', input: '', imageMode: 'analyze', model: alternateFixtureModel }));
  form.append('reference', referenceBlobs()[0]!, 'reference.png');
  const incompatible = await fetch(site.origin + '/api/model-plan', { method: 'POST', body: form });
  assert.equal(incompatible.status, 422);
  assert.equal((await incompatible.json()).code, 'MODEL_PLAN_IMAGE_UNSUPPORTED');
  await assert.rejects(readFile(join(config.EW_MIMI_CODEX_HOME, 'selected-turns.jsonl')), { code: 'ENOENT' });
});

test('actual reroute evidence or another completed model produces no planner proposal', async t => {
  const config = await fakeCodex(t, 'model-selection');
  const site = await startHandler(t, { ...config, EW_MIMI_ALLOWED_MODELS: approvedSelections, EW_MIMI_REQUEST_LIMIT: '2' });
  for (const id of ['model-reroute', 'model-wrong-final']) {
    const response = await site.post(id, '把门涂成黄色', undefined, undefined, undefined, undefined, alternateFixtureModel);
    assert.equal(response.status, 502);
    const receipt = await response.json();
    assert.equal(receipt.code, 'MODEL_PLAN_ROUTE_UNVERIFIED');
    assert.deepEqual(Object.keys(receipt).sort(), ['code', 'message', 'ok', 'requestId']);
  }
});

test('an invalid approved-model configuration cannot enable the existing default or the model catalog', async t => {
  const config = await fakeCodex(t, 'model-selection');
  const site = await startHandler(t, { ...config, EW_MIMI_ALLOWED_MODELS: alternateFixtureModel });
  assert.deepEqual(await (await site.status()).json(), { configured: false, code: 'MODEL_PLAN_BAD_CONFIG' });
  const catalog = await site.models();
  assert.equal(catalog.status, 503);
  assert.equal((await catalog.json()).code, 'MODEL_PLAN_BAD_CONFIG');
  await assert.rejects(readFile(join(config.EW_MIMI_CODEX_HOME, 'catalog-rpc.log')), { code: 'ENOENT' });
});

test('disabled configuration is diagnosed and never falls back to local intent handling', async t => {
  const site = await startHandler(t, {});
  assert.deepEqual(await (await site.status()).json(), {configured:false, code:'MODEL_PLAN_NOT_CONFIGURED'});
  const response = await site.post('case-1', '造一间小屋');
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.code, 'MODEL_PLAN_NOT_CONFIGURED');
  assert.equal(body.rawOutput, undefined);
  assert.equal((await site.post('case-1', 'x'.repeat(4_200))).status, 413);
});

test('one routed turn serves duplicate request IDs and uses the existing palette', async t => {
  const site = await startHandler(t, await fakeCodex(t, 'success'));
  const status = await (await site.status()).json();
  assert.deepEqual(status, {configured:true, provider:'openai', model:'approved-fixture-model'});
  const duplicate = await Promise.all([
    site.post('case-2', '帮我把门换成黄色'),
    site.post('case-2', '帮我把门换成黄色'),
  ]);
  assert.equal(duplicate[0].status, 200);
  const [first, second] = await Promise.all(duplicate.map(response => response.json()));
  assert.deepEqual(first, {
    ok: true,
    requestId: 'case-2',
    route: {kind:'codex', provider:'openai', model:'approved-fixture-model', threadId:'fixture-thread', turnId:'fixture-turn'},
    result: {kind:'command',command:{type:'paint-door',color:'#cb9129'}},
    rawOutput: '  {\n  "action": "paint-door",\n  "color": "#cb9129",\n  "message": null\n}\n',
  });
  assert.deepEqual(second, first);
  assert.equal((await site.post('case-2', '撤销')).status, 409);
  assert.equal((await site.post('case-3', '撤销')).status, 429);
});

test('a disconnected duplicate leaves the other reader on the same private turn', async t => {
  const env = await fakeCodex(t, 'controlled');
  const site = await startHandler(t, env);
  const cancel = new AbortController();
  const interrupted = assert.rejects(site.post('shared-turn', '把门换成黄色', undefined, cancel.signal), { name: 'AbortError' });
  await readStartedTurn(env.EW_MIMI_CODEX_HOME);
  const remaining = site.post('shared-turn', '把门换成黄色');
  await site.waitForPosts(2);
  cancel.abort();
  await interrupted;
  await site.waitForDisconnected(1);
  await writeFile(join(env.EW_MIMI_CODEX_HOME, 'allow-result'), '');
  const response = await remaining;
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.result, { kind: 'command', command: { type: 'paint-door', color: '#cb9129' } });
  assert.deepEqual(await (await site.post('shared-turn', '把门换成黄色')).json(), result);
});

test('the last disconnected reader cancels the process and retains a terminal receipt for reconnect', async t => {
  const env = await fakeCodex(t, 'controlled');
  const site = await startHandler(t, env);
  const cancel = new AbortController();
  const lost = assert.rejects(site.post('cancelled-turn', '把门换成黄色', undefined, cancel.signal), { name: 'AbortError' });
  const { pid, cwd } = await readStartedTurn(env.EW_MIMI_CODEX_HOME);
  cancel.abort();
  await lost;
  await site.waitForDisconnected(1);
  const response = await site.post('cancelled-turn', '把门换成黄色');
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    ok: false, requestId: 'cancelled-turn', code: 'MODEL_PLAN_CANCELLED', message: '已取消本次模型规划。',
  });
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  await assert.rejects(stat(cwd), { code: 'ENOENT' });
  assert.equal((await (await site.post('cancelled-turn', '撤销')).json()).code, 'MODEL_PLAN_REQUEST_CONFLICT');
  assert.equal((await (await site.post('different-turn', '撤销')).json()).code, 'MODEL_PLAN_BUDGET_EXHAUSTED');
});

for (const [variant, code, status] of [
  ['not-logged-in', 'MODEL_PLAN_LOGIN_REQUIRED', 503],
  ['different-model', 'MODEL_PLAN_ROUTE_UNVERIFIED', 502],
  ['different-provider', 'MODEL_PLAN_ROUTE_UNVERIFIED', 502],
  ['rerouted', 'MODEL_PLAN_ROUTE_UNVERIFIED', 502],
  ['invalid', 'MODEL_PLAN_INVALID_OUTPUT', 502],
  ['oversized', 'MODEL_PLAN_PROVIDER_FAILED', 502],
] as const) {
  test(`rejects ${variant} without a command result`, async t => {
    const site = await startHandler(t, await fakeCodex(t, variant));
    const response = await site.post('case-4', '造个小屋');
    assert.equal(response.status, status);
    const data = await response.json();
    assert.equal(data.ok, false);
    assert.equal(data.code, code);
    assert.equal(data.requestId, 'case-4');
    assert.equal(data.route, undefined);
    assert.equal(data.result, undefined);
    assert.equal(data.rawOutput, undefined);
    assert.equal(JSON.stringify(data).includes('hidden-for-fixture'), false);
  });
}

test('ambiguous language yields a structured clarification without a command', async t => {
  const site = await startHandler(t, await fakeCodex(t, 'clarify'));
  const response = await site.post('case-5', '把那个变一变');
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(data.result, {kind:'clarification', message:'你想修改哪个部位？'});
  assert.equal(data.rawOutput, '  {\n  "action": "clarify",\n  "color": null,\n  "message": "你想修改哪个部位？"\n}\n');
});

test('private Codex fixture receipt retains verbatim final text and binds it to the validated turn', async t => {
  const env = await fakeCodex(t, 'clarify');
  const receipt = await runCodexPlan(readCodexConfig(env), 'receipt-1', '把那个变一变', env);
  assert.deepEqual(receipt.route, {
    kind: 'codex', provider: 'openai', model: 'approved-fixture-model', threadId: 'fixture-thread', turnId: 'fixture-turn',
  });
  assert.deepEqual(receipt.result, {kind:'clarification', message:'你想修改哪个部位？'});
  assert.equal(receipt.rawOutput, '  {\n  "action": "clarify",\n  "color": null,\n  "message": "你想修改哪个部位？"\n}\n');
});

test('deadline aborts an app-server that is stuck before login', async t => {
  const env = await fakeCodex(t, 'stalled');
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', () => timeout(100));
  await assert.rejects(runCodexPlan(readCodexConfig(env), 'timeout-1', '造一间小屋', env),
    { code:'MODEL_PLAN_TIMEOUT', status:504 });
});

test('loopback browser client receives a structured suggestion once from the same fixture turn', async t => {
  const site = await startHandler(t, await fakeCodex(t, 'structured-success'));
  const fetchHttp = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url: string | URL, options: RequestInit) =>
    fetchHttp(new URL(url, site.origin), options));
  const requestId = 'structure-1';
  const input = '在面前造一座有洞的石门';
  const options = { accepts: 'structure-v1' } as const;
  const [first, second] = await Promise.all([
    requestModelPlan(requestId, input, options),
    requestModelPlan(requestId, input, options),
  ]);
  assert.deepEqual(first, {
    ok: true, requestId,
    route: { kind: 'codex', provider: 'openai', model: 'approved-fixture-model', threadId: 'fixture-thread', turnId: 'fixture-turn' },
    result: { kind: 'structure', ...structure },
    rawOutput: '  ' + JSON.stringify({ action: 'structure', color: null, message: null, structure }, null, 2) + '\n',
  });
  assert.deepEqual(second, first);
  const legacy = await site.post(requestId, input);
  assert.equal(legacy.status, 409);
  assert.equal((await legacy.json()).result, undefined);
  assert.equal((await site.post('another-request', input, options.accepts)).status, 429);
});

for (const [variant, accepts] of [
  ['legacy-structure', undefined], ['structured-invalid', 'structure-v1'], ['structured-oversized', 'structure-v1'],
] as const) {
  test('rejects ' + variant + ' without returning a structure or raw output', async t => {
    const site = await startHandler(t, await fakeCodex(t, variant));
    const response = await site.post('structure-rejected', '造一座石门', accepts);
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), {
      ok: false, requestId: 'structure-rejected', code: 'MODEL_PLAN_INVALID_OUTPUT', message: 'Codex 返回的规划无法通过游戏校验。',
    });
  });
}

test('negotiated schema accepts existing commands and clarification without geometry', async t => {
  const command = await startHandler(t, await fakeCodex(t, 'structured-command'));
  const clarification = await startHandler(t, await fakeCodex(t, 'structured-clarify'));
  const option = 'structure-v1';
  const invalidOption = await command.post('invalid-option', '把门刷成黄色', 'unknown');
  assert.equal(invalidOption.status, 400);
  const [commandReply, clarificationReply] = await Promise.all([
    command.post('command', '把门刷成黄色', option),
    clarification.post('clarification', '造在那里', option),
  ]);
  assert.equal(commandReply.status, 200);
  assert.equal(clarificationReply.status, 200);
  assert.deepEqual((await commandReply.json()).result, { kind: 'command', command: { type: 'paint-door', color: '#cb9129' } });
  assert.deepEqual((await clarificationReply.json()).result, { kind: 'clarification', message: '你想把石门建在哪里？' });
});

test('edit negotiation matches the frozen list and preserves the one-turn reply across duplicate readers', async t => {
  const site = await startHandler(t, await fakeCodex(t, 'edit-relative'));
  const fetchHttp = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url: string | URL, options: RequestInit) =>
    fetchHttp(new URL(url, site.origin), options));
  const id = 'edit-relative';
  const input = '把石架移到入口右边两米，再顺时针转九十度';
  const options = { accepts: 'structure-edit-v1', editContext } as const;
  const [first, duplicate] = await Promise.all([
    requestModelPlan(id, input, options), requestModelPlan(id, input, options),
  ]);
  assert.deepEqual(first, {
    ok: true, requestId: id,
    route: { kind: 'codex', provider: 'openai', model: 'approved-fixture-model', threadId: 'fixture-thread', turnId: 'fixture-turn' },
    result: { kind: 'edit', edit: relativeEdit },
    rawOutput: '  ' + JSON.stringify({ action: 'edit', color: null, message: null, structure: null, edit: relativeEdit }, null, 2) + '\n',
  });
  assert.deepEqual(duplicate, first);
  const wrong = await site.post(id, input, options.accepts, undefined, { ...editContext, anchors: [] });
  assert.equal(wrong.status, 409);
  assert.equal((await wrong.json()).code, 'MODEL_PLAN_REQUEST_CONFLICT');
});

test('the edit schema returns an ambiguous request as clarification only', async t => {
  const site = await startHandler(t, await fakeCodex(t, 'edit-ambiguous'));
  const response = await site.post('edit-ambiguous', '把它挪到那边', 'structure-edit-v1', undefined, editContext);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).result, { kind: 'clarification', message: '要把哪件结构移到哪里？' });
});

for (const [variant, context] of [['edit-unknown-anchor', editContext], ['edit-no-context', undefined]] as const) {
  test(`the sidecar rejects ${variant} without an executable proposal`, async t => {
    const site = await startHandler(t, await fakeCodex(t, variant));
    const response = await site.post(variant, '把石架移到右边两米', 'structure-edit-v1', undefined, context);
    assert.equal(response.status, 502);
    const body = await response.json();
    assert.equal(body.code, 'MODEL_PLAN_INVALID_OUTPUT');
    assert.equal(body.result, undefined);
    assert.equal(body.rawOutput, undefined);
  });
}

test('actual multipart sends only normalized private localImage files, with a read-only image-only prompt', async t => {
  const env = await fakeCodex(t, 'image-analysis');
  const site = await startHandler(t, env);
  const fetchHttp = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url: string | URL, options: RequestInit) =>
    fetchHttp(new URL(url, site.origin), options));
  const id = 'reference-analysis';
  const references = referenceBlobs();
  const imageInput = { mode: 'analyze', references } as const;
  const result = await requestModelPlan(id, '', { imageInput });
  assert.ok(result.ok);
  assert.deepEqual(result.result, { kind: 'image-analysis', message: '画面有两处色块，实际尺寸无法确定。' });
  const observed = JSON.parse(await readFile(join(env.EW_MIMI_CODEX_HOME, 'image-turn.json'), 'utf8'));
  assert.match(observed.input, /^仅分析这些参考图/);
  assert.deepEqual(observed.keys, ['action', 'message']);
  await assert.rejects(stat(observed.cwd), { code: 'ENOENT' });
  for (const path of observed.filenames) {
    await assert.rejects(stat(path), { code: 'ENOENT' });
    assert.equal(JSON.stringify(result).includes(path), false);
  }
  assert.deepEqual(await requestModelPlan(id, '', { imageInput }), result);
  const reordered = await requestModelPlan(id, '', { imageInput: { ...imageInput, references: references.slice().reverse() } });
  assert.equal(reordered.ok ? undefined : reordered.code, 'MODEL_PLAN_REQUEST_CONFLICT');
});

test('an explicit image authoring turn yields one structured proposal, from the same private image fixture', async t => {
  const env = await fakeCodex(t, 'image-author');
  const site = await startHandler(t, env);
  const fetchHttp = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url: string | URL, options: RequestInit) =>
    fetchHttp(new URL(url, site.origin), options));
  const result = await requestModelPlan('reference-author', '按参考图做一个入口', {
    accepts: 'structure-v1', imageInput: { mode: 'author', references: referenceBlobs() },
  });
  assert.ok(result.ok);
  assert.deepEqual(result.result, { kind: 'structure', ...structure });
  const observed = JSON.parse(await readFile(join(env.EW_MIMI_CODEX_HOME, 'image-turn.json'), 'utf8'));
  assert.equal(observed.input, '按参考图做一个入口');
  await assert.rejects(stat(observed.cwd), { code: 'ENOENT' });
});

for (const [variant, code] of [['image-injection', 'MODEL_PLAN_INVALID_OUTPUT'], ['image-unsupported', 'MODEL_PLAN_IMAGE_UNSUPPORTED']] as const) {
  test(`image failure ${variant} exposes no executable proposal or raw output`, async t => {
    const site = await startHandler(t, await fakeCodex(t, variant));
    const fetchHttp = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', (url: string | URL, options: RequestInit) =>
      fetchHttp(new URL(url, site.origin), options));
    const result = await requestModelPlan(variant, '分析参考图', { imageInput: { mode: 'analyze', references: referenceBlobs() } });
    assert.equal(result.ok, false);
    assert.equal(result.ok ? undefined : result.code, code);
    assert.equal(Object.hasOwn(result, 'result'), false);
    assert.equal(Object.hasOwn(result, 'rawOutput'), false);
  });
}

test('sidecar rejects a mislabeled image before a model process is launched', async t => {
  const env = await fakeCodex(t, 'image-analysis');
  const site = await startHandler(t, env);
  const page = new FormData();
  page.append('plan', JSON.stringify({ requestId: 'invalid-reference', input: '', imageMode: 'analyze' }));
  page.append('reference', new Blob(['<svg />'], { type: 'image/png' }), 'untrusted.png');
  const response = await fetch(site.origin + '/api/model-plan', { method: 'POST', body: page });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, 'MODEL_PLAN_INVALID_IMAGE');
  await assert.rejects(stat(join(env.EW_MIMI_CODEX_HOME, 'image-turn.json')), { code: 'ENOENT' });
});

test('cancelling the only image caller terminates its child and removes both attachments', async t => {
  const env = await fakeCodex(t, 'image-controlled');
  const site = await startHandler(t, env);
  const fetchHttp = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url: string | URL, options: RequestInit) =>
    fetchHttp(new URL(url, site.origin), options));
  const controller = new AbortController();
  const id = 'cancel-reference';
  const imageInput = { mode: 'analyze', references: referenceBlobs() } as const;
  const pending = requestModelPlan(id, '', { imageInput, signal: controller.signal });
  const { cwd, pid } = await readStartedTurn(env.EW_MIMI_CODEX_HOME);
  assert.equal((await stat(join(cwd, 'reference-1.png'))).isFile(), true);
  assert.equal((await stat(join(cwd, 'reference-2.png'))).isFile(), true);
  controller.abort();
  const cancelled = await pending;
  assert.equal(cancelled.ok ? undefined : cancelled.code, 'MODEL_PLAN_CANCELLED');
  await site.waitForDisconnected(1);
  const rejoined = await requestModelPlan(id, '', { imageInput });
  assert.deepEqual(rejoined, cancelled);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  await assert.rejects(stat(cwd), { code: 'ENOENT' });
});
