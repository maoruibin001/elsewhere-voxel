import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const root = resolve(process.argv[2]);
const stage = resolve(process.argv[3]);
const authenticCli = resolve(process.argv[4]);
const proof = join(root, 'proof');
const candidate = join(root, 'candidate');
const url = path => pathToFileURL(path);
const schemaSha = '0c5e174a9d858e3dedbe2de3ae337e148ee213038e4de3c209d4544c2d592675';
const basename = 'codex-app-server-0.173.0-schema.tar.gz';
const installIdentity = join(stage, 'identity');
await mkdir(installIdentity, { mode: 0o755 });
const archive = join(installIdentity, basename);
await copyFile(join(proof,basename), archive);
await chmod(archive, 0o400);
const manifest = join(installIdentity,'env-manifest.json');
await writeFile(manifest,JSON.stringify({codexCliVersion:'0.173.0',codexSchemaArchive:basename,codexSchemaSha256:schemaSha}),{mode:0o400});
const digest = async path => createHash('sha256').update(await readFile(path)).digest('hex');
assert.equal(await digest(archive),schemaSha);
const home = join(proof,'strict-empty-home');
await mkdir(home);
const env = {
  PATH: '/opt/homebrew/bin:/usr/bin:/bin',
  HOME: home,
  CODEX_HOME: home,
  TMPDIR: join(proof,'test-tmp'),
  EW_MIMI_CODEX_HOME: home,
  EW_MIMI_ENV_MANIFEST: manifest,
  EW_MIMI_CODEX_BIN: authenticCli,
  EW_MIMI_MODEL: 'gpt-6.2-sol',
};
const guard = await import(url(join(candidate,'server/mimi-sidecar/version-guard.ts')));
const {readCodexConfig} = await import(url(join(candidate,'server/mimi-sidecar/config.ts')));
const conf = readCodexConfig(env);
const authenticVersion = await guard.assertCodexCliVersion(conf.pinnedCodexVersion,conf.binary,env);
assert.equal(authenticVersion, '0.173.0');
const script = join(proof,'qa-isolated-codex-stage.mjs');
const transcript = join(proof,'qa-stage-cli-methods.jsonl');
await writeFile(script, '#!'+process.execPath+'\n'+`
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const log = value => appendFileSync(${JSON.stringify(transcript)},JSON.stringify(value)+'\\n');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
if (process.argv.includes('--version')) { log({option:'--version'}); process.stdout.write('codex-cli 0.173.0\\n'); process.exit(0); }
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  log({method});
  if (method === 'initialize') send({id, result:{userAgent:'codex-cli/0.173.0'}});
  if (method === 'account/read') send({id, result:{account:{type:'chatgpt'}}});
  if (method === 'thread/start') send({id, result:{model:params.model, modelProvider:'openai', cwd:params.cwd, serviceTier:params.serviceTier, approvalPolicy:'never', sandbox:{type:'readOnly',networkAccess:false}, thread:{id:'qa-a2-stage-thread',ephemeral:true}}});
  if (method === 'turn/start') {
    send({id,result:{turn:{id:'qa-a2-stage-turn'}}});
    const text = JSON.stringify({action:'paint-door',color:'#cb9129',message:null});
    send({method:'item/completed',params:{threadId:params.threadId,turnId:'qa-a2-stage-turn',item:{type:'agentMessage',phase:'final_answer',text}}});
    send({method:'turn/completed',params:{threadId:params.threadId,turn:{id:'qa-a2-stage-turn',status:'completed',model:params.model}}});
  }
}
`,{mode:0o700});
Object.assign(process.env, env, { EW_MIMI_CODEX_BIN: script });
const {createStageServer} = await import(url(join(stage,'serve.mjs')));
const server = await createStageServer(stage);
const makeJson = async relative => JSON.parse(await readFile(join(stage,relative),'utf8'));
const build = await makeJson('candidate-manifest.json');
const sidecar = await digest(join(stage,'.server/model-plan.mjs'));
assert.equal(sidecar,build.serverDigests['.server/model-plan.mjs']);
const readback = {
  exactStage: stage, gameSha: build.gameSha, trackedClean: build.trackedClean, sidecar,
  sdk: build.sdkDigest, config: { cliVersion: conf.pinnedCodexVersion, schemaSha: conf.pinnedSchemaSha256 },
  archive: { sha: await digest(archive), permission: (await stat(archive)).mode & 0o777, manifestPermission: (await stat(manifest)).mode & 0o777 },
  authenticVersion, authenticCli, authenticCliBinarySha: await digest(authenticCli),
};
try {
  await new Promise(done => server.listen(0,'127.0.0.1',done));
  const origin = 'http://127.0.0.1:'+server.address().port;
  const status = await fetch(origin+'/api/model-plan/status',{signal:AbortSignal.timeout(4000)});
  readback.readiness = { status:status.status, body:await status.json() };
  const response = await fetch(origin+'/api/model-plan',{
    method:'POST',headers:{origin,'sec-fetch-site':'same-origin','content-type':'application/json'},
    signal:AbortSignal.timeout(4000),body:JSON.stringify({requestId:'qa-a2-r3-stage',input:'把门涂成黄色'}),
  });
  readback.normalSidecar = {status:response.status,body:await response.json()};
  readback.fakeMethods = (await readFile(transcript,'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(readback.normalSidecar.status,200);
  assert.equal(readback.normalSidecar.body.ok,true);
  assert.equal(readback.fakeMethods.filter(row=>row.method==='turn/start').length,1);
} finally {
  server.closeAllConnections();
  await new Promise(done=>server.close(done));
  await writeFile(join(proof,'qa-install-stage.json'),JSON.stringify(readback,null,2)+'\n');
}
console.log(JSON.stringify(readback,null,2));
