/*
 * TOTK 存档解析器 —— 纯前端读取《王国之泪》progress.sav，同步收集完成进度
 * 存档格式逆向参考：marcrobledo/savegame-editors (MIT)
 * https://github.com/marcrobledo/savegame-editors
 * 依赖：vendor/murmurhash3js.min.js + data/totk_save_hashes.js（全局 hash() 与 CompletismHashes）
 */
var TOTKSaveParser = (function () {
  'use strict';

  var GAME_VERSIONS = [
    { v: 'v1.0',       fileSize: 2307552, header: 0x0046c3c8, metaDataStart: 0x0003c050 },
    { v: 'v1.1.x/v1.2.x', fileSize: 2307656, header: 0x0047e0f4, metaDataStart: 0x0003c088 },
    { v: 'v1.4.x',     fileSize: 2307856, header: 0x0049e946, metaDataStart: 0x0003c138 }
  ];
  var HASH_TABLE_END = 0x03c800;

  /* 30处左纳乌制造机 (Device Dispensers) 的 IsVisit 变量哈希 */
  var DEVICE_DISPENSERS = [
    0x9b6a5c7d, 0x33bed6b9, 0xa4a0c1e1, 0x80ad67ca, 0xcb37cba6, 0xaf95d7f2,
    0x9ea4dc51, 0x6e27e851, 0x7fe19c4e, 0x20c6ab34, 0x8196cef8, 0xba01ae92,
    0x9dcd1483, 0xb17658ee, 0xe16fe679, 0xa747e6d8, 0x10f54076, 0x96297877,
    0x816d62ee, 0x82ca53e2, 0x885441e9, 0x90c2c180, 0x5b2c65ec, 0x63ae4b5c,
    0x6612d7b4, 0xd93c006a, 0xbbe67181, 0xd40cb282, 0xec359b9e, 0x698c7010
  ];

  /* 辅助：从 DataView 读取 64 字节 ASCII 字符串 */
  function readAscii64(dv, offset) {
    var str = '';
    for (var i = 0; i < 64; i++) {
      var b = dv.getUint8(offset + i);
      if (b === 0) break;
      if (b >= 32 && b <= 126) str += String.fromCharCode(b);
      else return null;
    }
    return str;
  }

  /* 规范化 GUID 为统一的 0x + 16位小写十六进制 */
  function normalizeGuid(g) {
    if (!g) return '';
    var s = String(g).trim().toLowerCase();
    if (!/^0x/i.test(s)) {
      try {
        s = '0x' + BigInt(s).toString(16).toLowerCase();
      } catch (e) {
        s = '0x' + s;
      }
    }
    var hex = s.replace(/^0x/i, '');
    return '0x' + ('0000000000000000' + hex).slice(-16);
  }

  /* 辅助：统一获取探索映射表（双读兼容 TOTK_EXPLORE_SAVE_MAP 与 TOTK_EXPLORE_MAP，兼容 window 与 global） */
  function getExploreMap(explicitMap) {
    if (explicitMap && typeof explicitMap === 'object' && Object.keys(explicitMap).length > 0) return explicitMap;
    if (typeof window !== 'undefined') {
      if (window.TOTK_EXPLORE_SAVE_MAP) return window.TOTK_EXPLORE_SAVE_MAP;
      if (window.TOTK_EXPLORE_MAP) return window.TOTK_EXPLORE_MAP;
    }
    if (typeof global !== 'undefined') {
      if (global.TOTK_EXPLORE_SAVE_MAP) return global.TOTK_EXPLORE_SAVE_MAP;
      if (global.TOTK_EXPLORE_MAP) return global.TOTK_EXPLORE_MAP;
    }
    return {};
  }

  /* 解析 progress.sav 为纯数据驱动的集合对象 */
  function parse(buffer) {
    if (!buffer || !(buffer instanceof ArrayBuffer)) return { ok: false, error: '请选择有效的 progress.sav 文件' };
    var dv = new DataView(buffer);
    var fileSize = buffer.byteLength;

    if (dv.getUint32(0, true) !== 0x01020304) return { ok: false, error: '文件头校验失败，不是《王国之泪》存档' };
    if (fileSize < 1048576 || fileSize > 16777216) return { ok: false, error: '存档大小异常（不是 progress.sav？）' };

    var header = dv.getUint32(4, true);
    var metaDataStart = dv.getUint32(8, true);
    var version = null;
    var isModded = false;
    for (var i = 0; i < GAME_VERSIONS.length; i++) {
      if (fileSize === GAME_VERSIONS[i].fileSize && header === GAME_VERSIONS[i].header && metaDataStart === GAME_VERSIONS[i].metaDataStart) {
        version = GAME_VERSIONS[i].v;
        break;
      }
    }
    if (!version) {
      /* MOD 存档结构自适配兜底（仅用于只读进度同步；改档器仍严禁 MOD 写回） */
      if (metaDataStart < 0x1000 || metaDataStart >= fileSize) {
        return { ok: false, error: '暂不支持该存档版本（文件头结构异常）' };
      }
      isModded = true;
      version = 'MOD (自适配)';
    }

    /* 1. 扫描 32位 Murmur3 GameData hash 表：0x28 起每 8 字节 [hash][value]，直到 guidsArray 哨兵 0xA3DB7114 */
    var valueByHash = {};
    var hashes = {};
    var guidsOffset = null;
    var hashScanStop = HASH_TABLE_END;
    var end = isModded
      ? Math.min(fileSize - 7, Math.max(HASH_TABLE_END, metaDataStart + 0x40000))
      : Math.min(HASH_TABLE_END, fileSize - 7);
    for (var j = 0x28; j < end; j += 8) {
      var h = dv.getUint32(j, true);
      var val = dv.getUint32(j + 4, true);
      if (h === 0xa3db7114) { guidsOffset = val; hashScanStop = j + 8; break; }
      valueByHash[h] = j + 4;
      hashes[h] = val;
    }
    if (guidsOffset === null || guidsOffset <= 0 || guidsOffset >= fileSize) return { ok: false, error: '存档数据表解析失败' };
    if (isModded) {
      /* 健全性指纹校验：至少命中 3 个原版固定 GameData 哈希，防止误识别损坏或非 TOTK 文件 */
      var SANITY_HASHES = [0x3c07217a, 0xec38c3be, 0x6ee7a9b4, 0xc1b1272e, 0x3eb899d5, 0xaba78c20, 0x71f66c0a, 0x188708f8];
      var sanityHits = 0;
      for (var si = 0; si < SANITY_HASHES.length; si++) {
        if (valueByHash[SANITY_HASHES[si]] !== undefined) sanityHits++;
      }
      if (sanityHits < 3) return { ok: false, error: '暂不支持该存档版本（未通过结构校验）' };
    }

    /* 2. 扫描 64位 GUID 稀疏数组：从 guidsOffset 每 8 字节一个 uint64，直到全 0 */
    var guids = [];
    var guidSet = new Set();
    for (var k = guidsOffset; k < fileSize - 8; k += 8) {
      var lo = dv.getUint32(k, true);
      var up = dv.getUint32(k + 4, true);
      if (lo === 0 && up === 0) break;
      var loHex = ('00000000' + lo.toString(16)).slice(-8);
      var upHex = ('00000000' + up.toString(16)).slice(-8);
      var gStr = '0x' + (upHex + loHex).toLowerCase();
      guids.push(gStr);
      guidSet.add(gStr);
    }
    guids.has = function (g) { return guidSet.has(normalizeGuid(g)); };

    /* 3. 扫描背包物品 PouchItem（从数据区指针数组提取道具 Actor 键名） */
    var pouches = [];
    var pouchSet = new Set();
    var scannedOffsets = {};
    var dataRegionStart = isModded ? Math.max(hashScanStop, metaDataStart) : HASH_TABLE_END;
    for (var hKey in hashes) {
      var offVal = hashes[hKey];
      if (offVal >= dataRegionStart && offVal < fileSize - 4 && !scannedOffsets[offVal]) {
        scannedOffsets[offVal] = true;
        var itmCount = dv.getUint32(offVal, true);
        if (itmCount >= 1 && itmCount <= 1000) {
          var first = readAscii64(dv, offVal + 4);
          if (first && (first.indexOf('_') >= 0 || first.indexOf('Medal') >= 0 || /^[A-Za-z0-9_]{3,48}$/.test(first))) {
            for (var ki = 0; ki < itmCount; ki++) {
              var itemPos = offVal + 4 + ki * 64;
              if (itemPos + 64 <= fileSize) {
                var itmName = readAscii64(dv, itemPos);
                if (itmName && !pouchSet.has(itmName)) {
                  pouchSet.add(itmName);
                  pouches.push(itmName);
                }
              }
            }
          }
        }
      }
    }
    pouches.has = function (name) { return pouchSet.has(name); };

    /* 4. 组装统计与元数据 */
    var stats = {
      version: version,
      fileSize: fileSize,
      guidsCount: guids.length,
      hashesCount: Object.keys(hashes).length,
      pouchesCount: pouches.length
    };

    return {
      ok: true,
      version: version,
      dv: dv,
      valueByHash: valueByHash,
      hashes: hashes,
      guids: guids,
      guidSet: guidSet,
      pouches: pouches,
      pouchSet: pouchSet,
      stats: stats
    };
  }

  /* 计数：值为 valueTrue 的 hash 个数（缺省 1；字符串先 hash） */
  function count(dv, valueByHash, hashList, valueTrue) {
    if (typeof valueTrue === 'string') valueTrue = hash(valueTrue);
    else if (typeof valueTrue !== 'number') valueTrue = 1;
    var n = 0;
    for (var i = 0; i < hashList.length; i++) {
      var off = valueByHash[hashList[i]];
      if (off !== undefined && dv.getUint32(off, true) === valueTrue) n++;
    }
    return n;
  }

  /* 计数：GUID 表存在个数（使用 Set O(1) 优化） */
  function countGuids(guidsArray, guidList) {
    var set = (guidsArray && guidsArray.has && guidsArray._set) || null;
    if (!set) {
      set = new Set();
      for (var j = 0; j < guidsArray.length; j++) {
        set.add(normalizeGuid(guidsArray[j]));
      }
      if (guidsArray) guidsArray._set = set;
    }
    var n = 0;
    for (var i = 0; i < guidList.length; i++) {
      if (set.has(normalizeGuid(guidList[i]))) n++;
    }
    return n;
  }

  /* 计算全部可同步类别的完成数，返回 {分类名: {done, total}} */
  function collect(parsed) {
    var dv = parsed.dv, vb = parsed.valueByHash, gs = parsed.guids;
    var C = (typeof CompletismHashes !== 'undefined') ? CompletismHashes : ((typeof window !== 'undefined' && window.CompletismHashes) || (typeof global !== 'undefined' && global.CompletismHashes) || {});
    var out = {};

    function c(name, list, val) { out[name] = { done: count(dv, vb, list, val), total: list.length }; }
    function cg(name, list) { out[name] = { done: countGuids(gs, list), total: list.length }; }

    /* 龙之泪：IsVisitLocation.DragonTears01-12 */
    var DRAGON_TEARS = [
      0x95eaf7f7, 0xd8f6148f, 0xea112a5c, 0x0ba4de99, 0x5a630ce5, 0x2146bc12,
      0x9061714b, 0x7cc0375a, 0xa14c6ed1, 0x587df5b0, 0x5279d33f, 0xc595c991
    ];

    // 基础探索
    c('鸟望台', C.TOWERS_FOUND);
    c('龙之泪', DRAGON_TEARS);
    c('神庙', C.SHRINES_STATUS, 'Clear');
    c('破魔之根', C.LIGHTROOTS_STATUS, 'Open');
    c('深穴', C.LOCATION_CHASMS_VISITED);
    c('洞窟', C.LOCATION_CAVES_VISITED);
    c('井', C.LOCATION_WELLS_VISITED);
    var locRes = collectLocationsVisited(parsed);
    out['地名发现'] = { done: locRes.done, total: locRes.total };

    // 收集要素
    c('克洛格', C.KOROKS_HIDDEN);
    c('双倍克洛格', C.KOROKS_CARRY, 'Clear');
    cg('魔犹伊遗失物', C.BUBBULS_GUIDS);
    cg('贤者的遗志', C.SAGE_WILLS_FOUND);
    cg('松达告示牌', C.ADDISON_COMPLETED);
    c('残旧的地图', C.TREASURE_MAPS_FOUND);
    c('设计图石板', C.SCHEMATICS_STONE_FOUND.concat(C.SCHEMATICS_YIGA_FOUND));
    c('左纳乌制造机', DEVICE_DISPENSERS);

    // 宝箱 (1,324 官方宝箱 GUID，支持 alt_guids 互斥双版本匹配)
    var chestDone = 0;
    var chestTotal = 0;
    var official = (typeof window !== 'undefined' && (window.TOTK_CHESTS_OFFICIAL || window.CHESTS_OFFICIAL)) ||
                   (typeof global !== 'undefined' && (global.TOTK_CHESTS_OFFICIAL || global.CHESTS_OFFICIAL)) || null;
    if (official) {
      var gsSet = new Set();
      for (var gsi = 0; gsi < gs.length; gsi++) gsSet.add(normalizeGuid(gs[gsi]));
      if (Array.isArray(official)) {
        chestTotal = official.length;
        for (var ci = 0; ci < official.length; ci++) {
          var item = official[ci];
          if (!item) continue;
          var og = item.guid || item.hash || item.save_guid;
          var hit = !!(og && gsSet.has(normalizeGuid(og)));
          if (!hit && Array.isArray(item.alt_guids)) {
            for (var ai = 0; ai < item.alt_guids.length; ai++) {
              if (item.alt_guids[ai] && gsSet.has(normalizeGuid(item.alt_guids[ai]))) { hit = true; break; }
            }
          }
          if (hit) chestDone++;
        }
      } else if (typeof official === 'object') {
        for (var ok in official) {
          chestTotal++;
          var ov = official[ok];
          var og2 = typeof ov === 'string' ? ov : (ov && (ov.guid || ov.hash || ov.save_guid));
          var hit2 = !!(og2 && gsSet.has(normalizeGuid(og2)));
          if (!hit2 && ov && Array.isArray(ov.alt_guids)) {
            for (var ai2 = 0; ai2 < ov.alt_guids.length; ai2++) {
              if (ov.alt_guids[ai2] && gsSet.has(normalizeGuid(ov.alt_guids[ai2]))) { hit2 = true; break; }
            }
          }
          if (hit2) chestDone++;
        }
      }
    }
    if (!chestTotal) {
      var chestGuids = [];
      var expMap = getExploreMap();
      if (expMap && expMap.chests) {
        for (var chid in expMap.chests) {
          chestGuids.push(expMap.chests[chid]);
        }
      }
      if (chestGuids.length) {
        chestDone = countGuids(gs, chestGuids);
        chestTotal = Math.max(1334, chestGuids.length);
      } else {
        chestDone = 0;
        chestTotal = 1334;
      }
    }
    out['宝箱'] = { done: chestDone, total: chestTotal };

    // 战斗讨伐
    c('西诺克斯', C.BOSSES_HINOXES_DEFEATED);
    c('岩石巨人', C.BOSSES_TALUSES_DEFEATED);
    c('巨霸迦马', C.BOSSES_FROXS_DEFEATED);
    c('方块魔像', C.BOSSES_FLUX_CONSTRUCT_DEFEATED);
    c('古栗欧克', C.BOSSES_GLEEOKS_DEFEATED);
    c('莫尔德拉吉克', C.BOSSES_MOLDUGAS_DEFEATED);

    /* 图鉴（2026-10-27 接线）：COMPENDIUM_STATUS = 509 个 PictureBookData.{Actor}.State
     * ★ 状态不是布尔值，是字符串枚举的哈希（原版 completism.js 也按名取）：
     *   Unopened 未登记 / TakePhoto 已拍照 / Buy 用点数买过 —— 后两者都算"已登记"。
     * ★ 509 就是游戏内图鉴条目总数，所以 done/509 与游戏图鉴界面同口径。
     * ★ 注意口径：图鉴是「拍照登记」，不是「采集/击杀」—— 没拍过的怪哪怕打过也不亮。 */
    if (C.COMPENDIUM_STATUS && C.COMPENDIUM_STATUS.length) {
      out['图鉴'] = {
        done: count(dv, vb, C.COMPENDIUM_STATUS, 'TakePhoto') + count(dv, vb, C.COMPENDIUM_STATUS, 'Buy'),
        total: C.COMPENDIUM_STATUS.length
      };
    }

    return out;
  }

  /* 纯数据驱动遍历 exploreMap 和 chestsOfficial，返回完成状态字典 { [id]: true } */
  function matchExploreDone(parsed, exploreMap, chestsOfficial) {
    var out = {};
    if (!parsed || !parsed.ok) return out;

    var dv = parsed.dv;
    var vb = parsed.valueByHash || {};
    var hashes = parsed.hashes || {};
    var guidSet = parsed.guidSet;
    var guidsArr = parsed.guids || [];
    var pouchSet = parsed.pouchSet;

    function hasGuid(g) {
      if (!g) return false;
      var norm = normalizeGuid(g);
      if (guidSet) {
        if (guidSet.has(norm) || guidSet.has(String(g).toLowerCase())) return true;
      }
      return guidsArr.indexOf(norm) >= 0 || guidsArr.indexOf(String(g).toLowerCase()) >= 0;
    }

    function hval(hashKey) {
      if (hashKey == null) return null;
      var hNum;
      if (typeof hashKey === 'number') {
        hNum = hashKey >>> 0;
      } else {
        var str = String(hashKey).trim();
        hNum = parseInt(str, 16) >>> 0;
      }
      if (hashes && hashes[hNum] !== undefined) {
        return hashes[hNum];
      }
      var off = vb[hNum];
      if (off !== undefined && dv) {
        return dv.getUint32(off, true);
      }
      return null;
    }

    var map = getExploreMap(exploreMap);

    // 1. 鸟望台 (32位 Hash，值为 1 表示已发现)
    if (map.towers) {
      for (var tid in map.towers) {
        if (hval(map.towers[tid]) === 1) out[tid] = true;
      }
    }

    // 2. 龙之泪 (32位 Hash，值为 1 表示已访问)
    if (map.tears) {
      for (var trid in map.tears) {
        if (hval(map.tears[trid]) === 1) out[trid] = true;
      }
    }

    // 3. 魔犹伊遗失物 (64位 GUID，已击败魔犹伊进入 GUID 稀疏表)
    if (map.bubbuls) {
      for (var bid in map.bubbuls) {
        if (hasGuid(map.bubbuls[bid])) out[bid] = true;
      }
    }

    // 4. exploreMap 宝箱 (64位 GUID，已开启进入 GUID 稀疏表)
    if (map.chests) {
      for (var chid in map.chests) {
        if (hasGuid(map.chests[chid])) out[chid] = true;
      }
    }

    var CLEAR_HASH = (typeof hash === 'function' ? (hash('Clear') >>> 0) : 0x62965740);
    var OPEN_HASH = (typeof hash === 'function' ? (hash('Open') >>> 0) : 0x1818ec02);
    var COMPLETE_HASH = (typeof hash === 'function' ? (hash('Complete') >>> 0) : 0x4c0a63f4);

    // 5. 遍历 exploreMap 的其他任意映射分支
    for (var catKey in map) {
      if (catKey === 'towers' || catKey === 'tears' || catKey === 'bubbuls' || catKey === 'chests') continue;
      var group = map[catKey];
      if (!group || typeof group !== 'object') continue;
      for (var gid in group) {
        var target = group[gid];
        if (typeof target === 'string') {
          if (/^0x[0-9a-fA-F]{9,16}$/i.test(target)) {
            if (hasGuid(target)) out[gid] = true;
          } else if (/^0x[0-9a-fA-F]{1,8}$/i.test(target) || /^[0-9a-fA-F]{8}$/i.test(target)) {
            var val = hval(target);
            if (catKey === 'shrines') {
              if (val === CLEAR_HASH || val === 1) out[gid] = true;
            } else if (catKey === 'lightroots') {
              if (val === OPEN_HASH || val === 1) out[gid] = true;
            } else if (catKey === 'koroks_carry') {
              if (val === CLEAR_HASH || val === 1) out[gid] = true;
            } else if (catKey === 'quests' || catKey === 'temples') {
              if (val === COMPLETE_HASH || val === 1) out[gid] = true;
            } else {
              if (val === 1) out[gid] = true;
            }
          } else if (target.indexOf('Obj_SubstituteCloth_') === 0) {
            /* 滑翔伞布料：交给染色坊后会从背包移除，需同时判永久标记 IsGet.<cloth> == 1 */
            var fParts = target.split(',');
            var allGot = fParts.length > 0;
            for (var fi = 0; fi < fParts.length; fi++) {
              var fp = fParts[fi].trim();
              var inPouch = !!(pouchSet && pouchSet.has(fp));
              var isGet = (typeof hash === 'function') && (hval(hash('IsGet.' + fp) >>> 0) === 1);
              if (!inPouch && !isGet) { allGot = false; break; }
            }
            if (allGot) out[gid] = true;
          } else if (pouchSet) {
            if (target.indexOf(',') >= 0) {
              var parts = target.split(',');
              var allIn = parts.length > 0;
              for (var pi = 0; pi < parts.length; pi++) {
                if (!pouchSet.has(parts[pi].trim())) { allIn = false; break; }
              }
              if (allIn) out[gid] = true;
            } else if (pouchSet.has(target)) {
              out[gid] = true;
            }
          }
        }
      }
    }

    // 6. 官方独立大世界宝箱 (chestsOfficial: 数组或对象均支持)
    var cOff = chestsOfficial || (typeof window !== 'undefined' && (window.TOTK_CHESTS_OFFICIAL || window.CHESTS_OFFICIAL)) || (typeof global !== 'undefined' && (global.TOTK_CHESTS_OFFICIAL || global.CHESTS_OFFICIAL)) || null;
    if (cOff) {
      if (Array.isArray(cOff)) {
        for (var i = 0; i < cOff.length; i++) {
          var item = cOff[i];
          if (!item) continue;
          var chestId = item.id != null ? item.id : (item.markerId != null ? item.markerId : i);
          var cGuid = item.guid || item.hash || item.save_guid || item.saveGuid || item.instanceId;
          var matched = !!(cGuid && hasGuid(cGuid));
          if (!matched && Array.isArray(item.alt_guids)) {
            for (var ai3 = 0; ai3 < item.alt_guids.length; ai3++) {
              if (item.alt_guids[ai3] && hasGuid(item.alt_guids[ai3])) { matched = true; break; }
            }
          }
          if (matched) {
            out[chestId] = true;
          }
        }
      } else if (typeof cOff === 'object') {
        for (var cid2 in cOff) {
          var val = cOff[cid2];
          var cGuid2 = typeof val === 'string' ? val : (val && (val.guid || val.hash || val.save_guid || val.saveGuid));
          if (cGuid2 && hasGuid(cGuid2)) {
            out[cid2] = true;
          }
        }
      }
    }

    // 7. 背包物品 PouchItem 联动识别（用于商店/小游戏/救人兑换防具标点自动识别，支持 0~4 星强化与套装）
    if (pouchSet && pouchSet.size > 0) {
      var armorIds = matchArmorMarkers(pouchSet);
      for (var ai4 = 0; ai4 < armorIds.length; ai4++) {
        out[armorIds[ai4]] = true;
      }
    }

    // 8. 双呀哈哈运送营地联动：起点运送完成，终点营地自动联动完成
    if (typeof window !== 'undefined' && Array.isArray(window.TOTK_MARKERS)) {
      var allM = window.TOTK_MARKERS;
      for (var mi = 0; mi < allM.length; mi++) {
        var mItem = allM[mi];
        if (mItem && mItem.korokStartId && out[mItem.korokStartId]) {
          out[mItem.id] = true;
        }
      }
    }

    return out;
  }

  /* 根据背包物品集合（Set 或数组）匹配全部防具标点 ID（支持 0~4 星强化变体与整套别名） */
  function matchArmorMarkers(pouchInput) {
    var ids = [];
    if (!pouchInput || typeof window === 'undefined') return ids;
    var armors = window.TOTK_ARMORS;
    var markers = window.TOTK_MARKERS;
    if (!Array.isArray(armors) || !Array.isArray(markers)) return ids;

    var pSet = (pouchInput instanceof Set) ? pouchInput : new Set(Array.isArray(pouchInput) ? pouchInput : []);
    if (pSet.size === 0) return ids;

    var upg = window.TOTK_ARMOR_UPGRADE || null;
    // 1. 构建每件防具 0~4 星全部 key 并判定已拥有单件名
    var ownedNames = {};
    var aliasMap = {}; // alias -> { pieceName: true }
    for (var a = 0; a < armors.length; a++) {
      var arm = armors[a];
      if (!arm || !arm.key || !arm.name) continue;
      var nm = String(arm.name).trim();
      var owned = pSet.has(arm.key);
      if (!owned && arm.next && pSet.has(arm.next)) owned = true;
      if (!owned && upg && upg[arm.key] && Array.isArray(upg[arm.key].steps)) {
        var steps = upg[arm.key].steps;
        for (var si = 0; si < steps.length; si++) {
          if (steps[si] && steps[si].id && pSet.has(steps[si].id)) {
            owned = true;
            break;
          }
        }
      }
      if (owned) ownedNames[nm] = true;
      if (Array.isArray(arm.alias)) {
        for (var li = 0; li < arm.alias.length; li++) {
          var al = String(arm.alias[li]).trim();
          if (!al) continue;
          if (!aliasMap[al]) aliasMap[al] = {};
          aliasMap[al][nm] = true;
        }
      }
    }

    // 2. 匹配所有防具标点（先单件，再整套 alias 全齐判定）
    for (var m = 0; m < markers.length; m++) {
      var mk = markers[m];
      if (!mk || (mk.cat !== 176 && mk.cat !== 201 && mk.cat !== 215)) continue;
      var mName = String(mk.name || '').trim();
      if (!mName) continue;
      var baseName = mName.replace(/（[^）]*）|\([^)]*\)/g, '').trim();
      if (ownedNames[mName] || (baseName && ownedNames[baseName])) {
        ids.push(mk.id);
        continue;
      }
      var reqPieces = aliasMap[mName];
      if (reqPieces) {
        var keys = Object.keys(reqPieces);
        var allOwned = keys.length > 0;
        for (var ki = 0; ki < keys.length; ki++) {
          if (!ownedNames[keys[ki]]) { allOwned = false; break; }
        }
        if (allOwned) ids.push(mk.id);
      }
    }
    return ids;
  }

  /* 逐点完成判定（向后兼容接口，内部转调 matchExploreDone） */
  function pointDone(parsed, map) {
    return matchExploreDone(parsed, map, null);
  }

  /* 任务完成判定（配合 data/task-save.js） */
  var QUEST_DONE_HASH = null;
  function questDoneHash() {
    if (QUEST_DONE_HASH === null) {
      QUEST_DONE_HASH = (typeof hash === 'function') ? (hash('Complete') >>> 0) : 0x4c0a63f4;
    }
    return QUEST_DONE_HASH;
  }

  function questDone(parsed, saveMap) {
    var out = {};
    if (!parsed || !parsed.ok) return out;
    var map = saveMap || (typeof window !== 'undefined' ? window.TOTK_TASK_SAVE : null);
    if (!map) return out;
    var DONE = questDoneHash();

    for (var key in map) {
      if (!Object.prototype.hasOwnProperty.call(map, key)) continue;
      var entry = map[key];
      var h = parseInt(entry.hash, 16) >>> 0;
      var val = null;
      if (parsed.hashes && parsed.hashes[h] !== undefined) {
        val = parsed.hashes[h];
      } else {
        var off = parsed.valueByHash ? parsed.valueByHash[h] : undefined;
        if (off === undefined) continue;
        val = parsed.dv.getUint32(off, true);
      }
      var stages = entry.stages || [];
      var stage = '';
      for (var i = 0; i < stages.length; i++) {
        if ((hash(stages[i]) >>> 0) === val) { stage = stages[i]; break; }
      }
      out[key] = {
        done: val === DONE,
        stage: stage,
        idx: stage ? stages.indexOf(stage) : -1,
        total: stages.length
      };
    }
    return out;
  }

  /* 计算世界等级隐藏经验（保底击杀基础 XP + 可升阶莱尼尔当前阶位） */
  function calcWorldXP(parsed) {
    var data = (typeof window !== 'undefined' && window.TOTK_WORLD_XP_DATA) ||
               (typeof global !== 'undefined' && global.TOTK_WORLD_XP_DATA) || null;
    if (!parsed || !parsed.ok || !data || !Array.isArray(data.hashes)) return null;
    var dv = parsed.dv, vb = parsed.valueByHash || {};
    var totalXp = 0;
    for (var i = 0; i < data.hashes.length; i++) {
      var row = data.hashes[i]; // [hash_u32, xp_per_kill, kill_cap]
      var off = vb[row[0]];
      if (off === undefined) continue;
      var kills = dv.getUint32(off, true);
      if (kills > 0 && kills < 100000) {
        totalXp += Math.min(kills, row[2]) * row[1];
      }
    }
    var th = data.lynelThresholds || [3901, 5601, 8101];
    var tier = 0;
    if (totalXp >= th[2]) tier = 3;
    else if (totalXp >= th[1]) tier = 2;
    else if (totalXp >= th[0]) tier = 1;
    var nextTh = tier < 3 ? th[tier] : null;
    return { xp: totalXp, lynelTier: tier, nextThreshold: nextTh };
  }

  /* 统计 336 处纯地名发现（IsVisitLocation.*，已剔除 30 台左纳乌制造机） */
  function collectLocationsVisited(parsed) {
    var list = (typeof window !== 'undefined' && window.TOTK_LOCATIONS_INDEX) ||
               (typeof global !== 'undefined' && global.TOTK_LOCATIONS_INDEX) || null;
    if (!parsed || !parsed.ok || !Array.isArray(list) || !list.length) {
      return { done: 0, total: Array.isArray(list) ? list.length : 336, visitedHashes: [] };
    }
    var dv = parsed.dv, vb = parsed.valueByHash || {};
    var visited = [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var h = parseInt(item.h, 16) >>> 0;
      var off = vb[h];
      if (off === undefined) continue;
      if (dv.getUint32(off, true) === 1) {
        visited.push(item.h);
      }
    }
    return { done: visited.length, total: list.length, visitedHashes: visited };
  }

  var exp = {
    parse: parse,
    collect: collect,
    collectLocationsVisited: collectLocationsVisited,
    calcWorldXP: calcWorldXP,
    pointDone: pointDone,
    matchExploreDone: matchExploreDone,
    matchArmorMarkers: matchArmorMarkers,
    questDone: questDone,
    questDoneHash: questDoneHash,
    count: count,
    countGuids: countGuids
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exp;
  }
  return exp;
})();
