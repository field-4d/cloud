import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import https from 'node:https';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(import.meta.url);
// A real Firebase Auth emulator, with all outbound Node HTTP requests refused.
for (const protocol of [http,https]) {
  const original=protocol.request;
  protocol.request=function(...args) {
    const input=args[0];
    const host=typeof input==='string'?new URL(input).hostname:input instanceof URL?input.hostname:input.hostname||input.host||'localhost';
    if (!['localhost','127.0.0.1','::1'].includes(String(host).split(':')[0])) throw new Error('Auth emulator outbound request blocked');
    return original.apply(this,args);
  };
}
const {AuthEmulator,SingleProjectMode}=require(path.join(root,'.tooling/firebase/node_modules/firebase-tools/lib/emulator/auth/index.js'));
const emulator=new AuthEmulator({projectId:'demo-reggie-acceptance',host:'127.0.0.1',port:9099,singleProjectMode:SingleProjectMode.ERROR});
await emulator.start();
process.stdout.write('Synthetic demo-reggie-acceptance Auth emulator ready on 127.0.0.1:9099; external HTTP blocked. PID '+process.pid+'\n');
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,async()=>{await emulator.stop();process.exit(0);});
