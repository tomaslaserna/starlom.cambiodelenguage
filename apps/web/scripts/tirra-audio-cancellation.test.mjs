import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

function fixture(){
 const effects=[];const waiters=[];let starts=0;let stops=0;
 const react={useRef:v=>({current:v}),useState:v=>[v,()=>{}],useCallback:fn=>fn,useEffect:fn=>{effects.push(fn());}};
 const media={getUserMedia:()=>new Promise(resolve=>waiters.push(resolve))};
 class Recorder { static isTypeSupported(){return true;} state='inactive';mimeType='audio/webm';start(){starts++;this.state='recording';}stop(){this.state='inactive';this.onstop?.();} }
 const oldNav=Object.getOwnPropertyDescriptor(globalThis,'navigator');const oldWindow=globalThis.window,oldRecorder=globalThis.MediaRecorder;
 Object.defineProperty(globalThis,'navigator',{value:{mediaDevices:media},configurable:true});globalThis.window={setInterval:()=>1,clearInterval:()=>{}};globalThis.MediaRecorder=Recorder;
 const js=ts.transpileModule(readFileSync(new URL('../src/components/tirra/use-audio-recorder.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const m={exports:{}};Function('require','module','exports',js)(()=>react,m,m.exports);
 const hook=m.exports.useAudioRecorder();
 return {hook,resolve(i){waiters[i]({getTracks:()=>[{stop:()=>stops++}]});},get starts(){return starts;},get stops(){return stops;},unmount(){effects.forEach(x=>x?.());},close(){effects.forEach(x=>x?.());if(oldNav)Object.defineProperty(globalThis,'navigator',oldNav);else delete globalThis.navigator;globalThis.window=oldWindow;globalThis.MediaRecorder=oldRecorder;}};
}
test('cancelar o reiniciar durante permiso pendiente nunca empieza a grabar después',async()=>{
 for(const method of ['cancel','reset']){const f=fixture();try{const pending=f.hook.start();f.hook[method]();f.resolve(0);await pending;assert.equal(f.starts,0,method);assert.equal(f.stops,1,method);}finally{f.close();}}
});
test('un permiso viejo no inicia ni pisa una segunda grabación',async()=>{
 const f=fixture();try{const first=f.hook.start();f.hook.cancel();const second=f.hook.start();f.resolve(0);await first;assert.equal(f.starts,0);assert.equal(f.stops,1);f.resolve(1);await second;assert.equal(f.starts,1);f.hook.cancel();assert.ok(f.stops>=2);}finally{f.close();}
});
test('desmontar durante permiso pendiente cierra el stream tardío',async()=>{
 const f=fixture();try{const pending=f.hook.start();f.unmount();f.resolve(0);await pending;assert.equal(f.starts,0);assert.equal(f.stops,1);}finally{f.close();}
});
