#!/Users/maoruibin/.nvm/versions/node/v24.14.1/bin/node
import {createInterface} from "node:readline";
import {setTimeout as wait} from "node:timers/promises";
const send = value => process.stdout.write(JSON.stringify(value) + "\n");
if (process.argv.includes("--version")) {console.log("codex-cli 0.173.0");process.exit(0);}
for await (const line of createInterface({input:process.stdin})) {
const {id,method,params}=JSON.parse(line);
if(method==="initialize"){await wait(85);send({id,result:{userAgent:"codex-cli/0.173.0",codexHome:"/tmp",platformFamily:"unix",platformOs:"macos"}});}
if(method==="account/read"){await wait(25);send({id,result:{account:{type:"chatgpt"}}});}
if(method==="thread/start"){await wait(25);send({id,result:{model:params.model,modelProvider:"openai",cwd:params.cwd,serviceTier:params.serviceTier,approvalPolicy:"never",sandbox:{type:"readOnly",networkAccess:false},thread:{id:"qa-local-thread",ephemeral:true}}});}
if(method==="turn/start"){await wait(30);send({id,result:{turn:{id:"qa-local-turn"}}});
for(const [ms,packet] of [[28,{"method":"item/started","params":{"threadId":"qa-local-thread","turnId":"qa-local-turn","item":{"type":"reasoning"}}}],[38,{"method":"item/agentMessage/delta","params":{"threadId":"qa-local-thread","turnId":"qa-local-turn","delta":"{\"action\":\"paint-door\",\"color\":\"#315ebf\",\"message\":null}"}}],[45,{"method":"item/completed","params":{"threadId":"qa-local-thread","turnId":"qa-local-turn","item":{"type":"agentMessage","phase":"final_answer","text":"{\"action\":\"paint-door\",\"color\":\"#315ebf\",\"message\":null}"}}}],[24,{"method":"turn/completed","params":{"threadId":"qa-local-thread","turn":{"id":"qa-local-turn","status":"completed"}}}]]){await wait(ms);send(packet);}}
}
