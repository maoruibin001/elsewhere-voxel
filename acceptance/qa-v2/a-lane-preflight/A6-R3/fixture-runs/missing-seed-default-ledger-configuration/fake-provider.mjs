#!/Users/maoruibin/.nvm/versions/node/v24.14.1/bin/node
import {appendFileSync,readFileSync} from "node:fs";
import {createInterface} from "node:readline";
import {setTimeout as wait} from "node:timers/promises";
const {mode,journal,ledgerPath}={"mode":"ordinary","journal":"/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/a-lane-preflight/A6-R3/fixture-runs/missing-seed-default-ledger-configuration/provider-events.jsonl","ledgerPath":"/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/a-lane-preflight/A6-R3/fixture-runs/missing-seed-default-ledger-configuration/.elsewhere-voxel/ledger-2ca917774abb2d77.jsonl"};
const log=event=>appendFileSync(journal,JSON.stringify({pid:process.pid,...event})+"\n");
log({event:process.argv.includes("--version")?"version-probe":"app-server-start"});
if(process.argv.includes("--version")){console.log("codex-cli 0.173.0");process.exit(0);}
const send=packet=>process.stdout.write(JSON.stringify(packet)+"\n");
function state(){try{return readFileSync(ledgerPath,"utf8").trim().split("\n").filter(Boolean).map(x=>JSON.parse(x)).map(({kind,requestId,entryId})=>({kind,requestId,entryId}));}catch{return [];}}
for await(const line of createInterface({input:process.stdin})){
const {id,method,params}=JSON.parse(line);
log({event:"rpc",method,requestId:params?.clientUserMessageId??null,ledgerAtRead:state()});
if(method==="initialize"){send({id,result:{userAgent:"codex-cli/0.173.0",codexHome:"/tmp",platformFamily:"unix",platformOs:"macos"}});}
if(method==="account/read"){send({id,result:{account:{type:"chatgpt"}}});}
if(method==="thread/start"){
if(mode==="pause-before-dispatch")continue;
if(mode==="thread-denied"){send({id,result:{model:"fixture-denied"}});continue;}
send({id,result:{model:params.model,modelProvider:"openai",cwd:params.cwd,serviceTier:params.serviceTier,approvalPolicy:"never",sandbox:{type:"readOnly",networkAccess:false},thread:{id:"qa-synthetic-thread",ephemeral:true}}});
}
if(method==="turn/start"){
if(mode==="pause-after-dispatch")continue;
send({id,result:{turn:{id:"qa-synthetic-turn"}}});
await wait(150);
const text=JSON.stringify({action:"paint-door",color:"#315ebf",message:null});
if(mode!=="failed-turn")send({method:"item/completed",params:{threadId:params.threadId,turnId:"qa-synthetic-turn",item:{type:"agentMessage",phase:"final_answer",text}}});
send({method:"turn/completed",params:{threadId:params.threadId,turn:{id:"qa-synthetic-turn",status:mode==="failed-turn"?"failed":"completed"}}});
}
}
