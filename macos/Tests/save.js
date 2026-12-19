const fs=require('fs'),vm=require('vm'),ctx=vm.createContext({console,TextDecoder,ArrayBuffer,DataView,Uint8Array});
ctx.window=ctx;
for(const f of ['vendor/murmurhash3js.min.js','data/totk_save_hashes.js','js/save-parser.js'])
 vm.runInContext(fs.readFileSync('../app/'+f,'utf8'),ctx);
const b=fs.readFileSync(process.argv[2]),p=ctx.TOTKSaveParser,r=p.parse(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));
if(!r.ok)throw Error('invalid save');
console.log('parsed categories',Object.keys(p.collect(r)).length)
