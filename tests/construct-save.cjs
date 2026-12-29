// node tests/construct-save.cjs [progress.sav ...]  (read-only)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ctx = vm.createContext({console, TextDecoder, ArrayBuffer, DataView, Uint8Array});
ctx.window = ctx;
const read = file => fs.readFileSync(path.join(__dirname, '../app', file), 'utf8');
const scripts = ['vendor/murmurhash3js.min.js', 'data/totk_save_hashes.js',
  'data/locations_index.js', 'data/explore_save_map.js', 'data/construct_save_map.js',
  'data/markers.js', 'js/save-parser.js'];
const html = read('index.html');
let last = -1;
for (const file of scripts) {
  const pos = html.indexOf('src="' + file);
  assert.ok(pos > last, file);
  last = pos;
  vm.runInContext(read(file), ctx, {filename: file});
}

const map = ctx.TOTK_EXPLORE_SAVE_MAP;
const flags = {...map.forgeConstructs, ...map.crystalRefineries,
  ...map.stewardConstructs, ...map.otherConstructs};
const markers = [...ctx.TOTK_MARKERS].filter(m =>
  m.full.startsWith('魔像-') || m.full === '特殊NPC-电池制造机');
const ids = markers.map(m => String(m.id));
assert.equal(ids.length, 60);
assert.equal(new Set(Object.values(flags)).size, 55);
assert.deepEqual(ids.filter(id => !flags[id]).sort(), ['8741','8758','8777','8778','8779']);
const match = parsed => {
  const done = ctx.TOTKSaveParser.matchExploreDone(parsed, map);
  return ids.filter(id => done[id]);
};

// Check location flags against the map coordinates, independently of dialogue flags.
for (const m of markers.filter(m => ['制炼魔像','电池制造机'].includes(m.name))) {
  const loc = ctx.TOTK_LOCATIONS_INDEX.find(l => l.h === flags[m.id]);
  assert.deepEqual([loc.layer, loc.lat, loc.lng], [m.layer, m.x, m.y]);
}
// The operator is a separate marker even when its position matches the refinery.
for (const [id, suffix] of [['8742','BaseCamp_01'], ['8791','FirstIsland_22']]) {
  assert.equal(Number(flags[id]), ctx.hash('HaveTalked.Npc_Zonau_Golem_Servant_' + suffix));
}
for (const [id, flag] of Object.entries(flags)) {
  for (const value of [0, 1, 2]) {
    assert.deepEqual(match({ok:true, hashes:{[Number(flag)]:value}}), value === 1 ? [id] : []);
  }
}
assert.deepEqual(match({ok:true, hashes:{}}), []);
console.log('PASS: 55 independent flags, five manual markers');

for (const file of process.argv.slice(2)) {
  const b = fs.readFileSync(file);
  const parsed = ctx.TOTKSaveParser.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  assert.ok(parsed.ok);
  const expected = ids.filter(id => {
    if (!flags[id]) return false;
    const value = parsed.hashes[Number(flags[id])];
    assert.ok(value === 0 || value === 1, id);
    return value === 1;
  });
  assert.deepEqual(match(parsed), expected);
  console.log('PASS: %d/55 active', expected.length);
}
