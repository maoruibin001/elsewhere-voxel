import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [candidate, frozenRun, out] = process.argv.slice(2);
const stage = join(candidate, '.runtime-cache/sdk-stage-PmyYDA');
const head = execFileSync('git', ['-C', candidate, 'rev-parse', 'HEAD'], {encoding:'utf8'}).trim();
assert.equal(head,'d85256827169d3d94e91296aeed10276f79b841f');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const raw = readFileSync(join(stage,'candidate-manifest.json'));
const manifest = JSON.parse(raw);
assert.equal(manifest.gameSha,head);
assert.equal(manifest.trackedClean,true);
assert.equal(manifest.sdkDigest,'070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b');
const gameDigest = sha(readFileSync(join(stage, 'game.mjs')));
assert.equal(gameDigest,manifest.jsDigests['/game.mjs']);

const lib = async path => import(pathToFileURL(join(candidate,path)).href);
const {createRobocraftService} = await lib('src/robocraft/internal/robocraft-runtime.ts');
const {readModelWaterIntent} = await lib('src/command/planner/water-candidate.ts');
const {openWorld} = await lib('src/store/internal/world-store.ts');
const {createBehaviorRuntime} = await lib('src/behavior/internal/runtime.ts');
const {requestModelPlan} = await lib('src/command/planner/client.ts');
const {structureEditCapability} = await lib('src/command/planner/protocol.ts');
const {installInMemoryWorldStorage} = await import(pathToFileURL(join(frozenRun,'.runtime-cache/b3/harness/fake-idb.ts')).href);

const rc=createRobocraftService();
const base=[
  {partId:'cockpit',prefabId:'cockpit-rover-mk1',minCell:[0,0,0],yawQuarter:0},
  {partId:'wheel',prefabId:'wheel-scout-light',minCell:[-1,0,0],yawQuarter:0},
];
function blueprint(size) {
  const parts=[...base];
  let left=size-12;
  for(let x=2;left>=4;x+=2,left-=4) parts.push({partId:'p'+x,prefabId:'chassis-plate-2x2',minCell:[x,0,0],yawQuarter:0});
  for(let i=0;i<left;i++) parts.push({partId:'end'+i,prefabId:'chassis-cube-1x1',
    minCell:[2+Math.floor((size-12)/4)*2+i,0,0],yawQuarter:0});
  return parts;
}
const blueprintLimits=[8192,8193,16384,16385].map(n=>({n,...rc.validateBlueprint(blueprint(n))}));
const duplicateIds=rc.validateBlueprint([...base,
  {partId:'dup',prefabId:'chassis-cube-1x1',minCell:[2,0,0],yawQuarter:0},
  {partId:'dup',prefabId:'chassis-cube-1x1',minCell:[3,0,0],yawQuarter:0},
]);
const water={depth:[.049,.05,2,2.001,3,15,15.1].map(depthMeters=>({depthMeters,
  accepted:Boolean(readModelWaterIntent({kind:'place-here',depthMeters},{sources:[]}))})),
radius:[1,25,100].map(radiusMeters=>({radiusMeters,
  accepted:Boolean(readModelWaterIntent({kind:'place-here',depthMeters:1,radiusMeters},{sources:[]}))}))};
const rt=createBehaviorRuntime();
rt.service.setActorPose('source-js-actor',[0,0,0]);
// From U:kernel/tests/ue-behavior.test.mjs:15, read-only source; run exclusively on V16.
const source='return { offset: [1, 2, 3], rotation: [0, 45, 0] };';
rt.service.upsertBehavior({id:'source-js',kind:'script-rule',entityId:'source-js-actor',source});
rt.step(1);
const behavior={source,rule:rt.service.listBehaviors()[0],pose:rt.service.readActorPose('source-js-actor')};

const names=[];
const release = installInMemoryWorldStorage();
const store = await openWorld({slot:'b3-independent-name-readback',initialState:{schemaVersion:1,revision:0,nextHouseNumber:1,lastHouseId:null,houses:[],undo:[]},seed:0,
  validateState: s=>({ok:true,value:s})});
try {
  for(const name of ['测试 档','bad--name','trailing-','UpperStart','a'.repeat(40),'b'.repeat(41),'c'.repeat(128)]) {
    const result=await store.saveCheckpoint(name);
    names.push({name,length:name.length,ok:result.ok,reason:result.ok?null:result.reason});
  }
} finally { await store.close(); release(); }

const referencePng = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4ICIJAAMVAR7BHnUbAAAAAElFTkSuQmCC','base64')],{type:'image/png'});
const reqId='b3-readback-ai03';
const opts={accepts:structureEditCapability,imageInput:{mode:'analyze',references:[referencePng]}};
let fixtureRequests=0;
const nativeFetch=globalThis.fetch;
async function analyze(response) {
  globalThis.fetch=async()=> {
    fixtureRequests++;
    return Response.json({ok:true,requestId:reqId,
      route:{kind:'codex',provider:'openai',model:'mock-offline-model',threadId:'b3',turnId:'fixture'},...response});
  };
  try {return await requestModelPlan(reqId,'只分析参考图',opts);}
  finally {globalThis.fetch=nativeFetch;}
}
const analyzeGood=await analyze({result:{kind:'image-analysis',message:'参考图是红墙。'},
  rawOutput:JSON.stringify({action:'image-analysis',message:'参考图是红墙。'})});
const analyzeWrite=await analyze({result:{kind:'command',command:{type:'build'}},
  rawOutput:JSON.stringify({action:'build',color:null,message:null,structure:null})});
const result={identity:{head,stage,manifestSha256:sha(raw),gameDigest,sdkDigest:manifest.sdkDigest},
  blueprintLimits,duplicateIds,water,behavior,names,referenceImage:{fixtureRequests,analyzeGood,analyzeWrite},genuineModelCalls:0};
writeFileSync(out,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
