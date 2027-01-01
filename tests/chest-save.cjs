/* Regression: a temple chest may use a Bool flag instead of a GUID. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ctx = vm.createContext({ ArrayBuffer, DataView, Set, BigInt });
ctx.window = ctx;
for (const name of [
  'app/vendor/murmurhash3js.min.js', 'app/data/totk_save_hashes.js',
  'app/data/explore_save_map.js', 'app/data/chests_official.js', 'app/js/save-parser.js'
]) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', name), 'utf8'), ctx);
const api = ctx.TOTKSaveParser;
const guid = '0x34d6240de75d9897';
const flag = 0xacaad605;
assert.equal(ctx.hash('IsTreasureBoxOpen.' + BigInt(guid).toString()), flag);
function sample(value, guids) {
  const buffer = new ArrayBuffer(2307656);
  const dv = new DataView(buffer);
  dv.setUint32(0, 0x01020304, true);
  dv.setUint32(4, 0x0047e0f4, true);
  dv.setUint32(8, 0x0003c088, true);
  dv.setUint32(0x28, flag, true);
  dv.setUint32(0x2c, value, true);
  dv.setUint32(0x30, 0xa3db7114, true);
  dv.setUint32(0x34, 0x40000, true);
  guids.forEach((g,i) => dv.setBigUint64(0x40000 + 8*i, BigInt(g), true));
  const parsed = api.parse(buffer);
  assert.equal(parsed.ok, true);
  return parsed;
}
for (const [value, guids, expected] of [
  [0, [], 0], [1, [], 1], [0, [guid], 1], [1, [guid], 1], [2, [], 0]
]) {
  const parsed = sample(value, guids);
  assert.equal(!!api.matchExploreDone(parsed).c_1361, !!expected);
  assert.equal(api.collect(parsed)['宝箱'].done, expected);
}
// A regular chest continues to use the 64-bit GUID.
const normal = ctx.TOTK_CHESTS_OFFICIAL.find(c => !c.dungeon && !c.alt_guids);
const parsed = sample(0, [normal.guid]);
assert.equal(api.matchExploreDone(parsed)[normal.id], true);
assert.equal(api.collect(parsed)['宝箱'].done, 1);
// Alternate GUIDs can also be represented by a flag, including object-form data.
const alt = {id:'test-alt', guid:normal.guid, alt_guids:[guid]};
assert.equal(api.matchExploreDone(sample(1, []), {}, [alt])['test-alt'], true);
assert.equal(api.matchExploreDone(sample(1, []), {}, {'test-alt':alt})['test-alt'], true);
console.log('chest-save regression passed');
