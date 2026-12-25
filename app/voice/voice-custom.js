/*!
 * 独立自定义语音包管理模块 (voice/voice-custom.js)
 * ----------------------------------------------------
 * 纯前端零依赖：使用浏览器原生 DecompressionStream('deflate-raw') 解析 .zip，
 * 将音频切片（.mp3/.wav/.webm/.ogg）持久化至 IndexedDB，支持离线复用与删除。
 * 兼容根目录直放切片及单层/多层子目录（自动提取文件名 stem 作为 clipId）。
 */
(function (global) {
  'use strict';

  var DB_NAME = 'VoiceNavCustomPacks_v1';
  var DB_VER = 1;
  var STORE_PACKS = 'packs';
  var STORE_CLIPS = 'clips';
  var AUDIO_EXT_RE = /\.(mp3|wav|webm|ogg)$/i;
  var MIME_MAP = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    webm: 'audio/webm',
    ogg: 'audio/ogg'
  };

  var urlCache = Object.create(null); // packId -> { clipId -> objectUrl }
  var dbPromise = null;

  function isSupported() {
    return typeof indexedDB !== 'undefined' && typeof DecompressionStream !== 'undefined';
  }

  function openDB() {
    if (!isSupported()) {
      return Promise.reject(new Error('当前浏览器不支持 IndexedDB 或原生解压（请使用新版 Chrome / Edge / Safari）'));
    }
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_PACKS)) {
          db.createObjectStore(STORE_PACKS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_CLIPS)) {
          var cs = db.createObjectStore(STORE_CLIPS, { keyPath: 'key' });
          cs.createIndex('packId', 'packId', { unique: false });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () {
        dbPromise = null;
        reject(req.error || new Error('无法打开 IndexedDB'));
      };
    });
    return dbPromise;
  }

  /* ---------------- 零依赖 ZIP 解析器（STORE=0 / DEFLATE=8） ---------------- */
  function readU16(v, off) { return v.getUint16(off, true); }
  function readU32(v, off) { return v.getUint32(off, true); }

  function decodeEntryName(bytes, isUtf8) {
    try {
      return new TextDecoder(isUtf8 ? 'utf-8' : 'gbk', { fatal: false }).decode(bytes);
    } catch (e) {
      try { return new TextDecoder('utf-8', { fatal: false }).decode(bytes); } catch (e2) {
        var s = '';
        for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
        return s;
      }
    }
  }

  async function inflateRaw(compressedBytes) {
    var ds = new DecompressionStream('deflate-raw');
    var stream = new Blob([compressedBytes]).stream().pipeThrough(ds);
    var ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }

  async function parseZipEntries(arrayBuffer) {
    var bytes = new Uint8Array(arrayBuffer);
    var view = new DataView(arrayBuffer);
    // 从末尾寻找 EOCD 签名 0x06054b50
    var minOff = Math.max(0, bytes.length - 65557);
    var eocd = -1;
    for (var i = bytes.length - 22; i >= minOff; i--) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('无效的 ZIP 文件（未找到目录头）');

    var cdSize = readU32(view, eocd + 12);
    var cdOffset = readU32(view, eocd + 16);
    var ptr = cdOffset;
    var cdEnd = Math.min(bytes.length, cdOffset + cdSize);
    var entries = [];

    while (ptr + 46 <= cdEnd) {
      if (readU32(view, ptr) !== 0x02014b50) break;
      var flags = readU16(view, ptr + 8);
      var method = readU16(view, ptr + 10);
      var compSize = readU32(view, ptr + 20);
      var nameLen = readU16(view, ptr + 28);
      var extraLen = readU16(view, ptr + 30);
      var commentLen = readU16(view, ptr + 32);
      var localOff = readU32(view, ptr + 42);
      var rawName = bytes.subarray(ptr + 46, ptr + 46 + nameLen);
      var fullName = decodeEntryName(rawName, !!(flags & 0x0800));
      ptr += 46 + nameLen + extraLen + commentLen;

      if (fullName.endsWith('/') || fullName.indexOf('__MACOSX/') === 0) continue;
      if (!AUDIO_EXT_RE.test(fullName)) continue;
      if (method !== 0 && method !== 8) continue;

      if (localOff + 30 > bytes.length || readU32(view, localOff) !== 0x04034b50) continue;
      var lNameLen = readU16(view, localOff + 26);
      var lExtraLen = readU16(view, localOff + 28);
      var dataStart = localOff + 30 + lNameLen + lExtraLen;
      var dataEnd = dataStart + compSize;
      if (dataEnd > bytes.length) continue;

      var compSlice = bytes.subarray(dataStart, dataEnd);
      var rawData = method === 0 ? compSlice.slice() : await inflateRaw(compSlice);
      var baseName = fullName.split('/').pop();
      var extMatch = baseName.match(AUDIO_EXT_RE);
      var ext = extMatch ? extMatch[1].toLowerCase() : 'mp3';
      var clipId = baseName.replace(AUDIO_EXT_RE, '').trim();
      if (!clipId) continue;

      entries.push({
        clipId: clipId,
        ext: ext,
        mime: MIME_MAP[ext] || 'audio/mpeg',
        blob: new Blob([rawData], { type: MIME_MAP[ext] || 'audio/mpeg' }),
        size: rawData.byteLength
      });
    }
    return entries;
  }

  /* ---------------- Pack CRUD ---------------- */
  function revokePackUrls(packId) {
    var map = urlCache[packId];
    if (!map) return;
    Object.keys(map).forEach(function (cid) {
      try { URL.revokeObjectURL(map[cid]); } catch (e) {}
    });
    delete urlCache[packId];
  }

  async function listPacks() {
    if (!isSupported()) return [];
    var db = await openDB();
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(STORE_PACKS, 'readonly');
      var req = tx.objectStore(STORE_PACKS).getAll();
      req.onsuccess = function () {
        var list = req.result || [];
        list.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
        resolve(list);
      };
      req.onerror = function () { reject(req.error); };
    });
  }

  function cleanPackNameFromFile(fileName) {
    var base = String(fileName || '自定义语音').replace(/\.zip$/i, '');
    base = base.replace(/(_mp3|_voice_pack|_pack|语音包)$/i, '').replace(/[_-]+/g, ' ').trim();
    return base || '自定义语音';
  }

  async function importZip(file, displayName) {
    if (!file) throw new Error('未选择文件');
    var ab = await file.arrayBuffer();
    var entries = await parseZipEntries(ab);
    if (!entries.length) {
      throw new Error('ZIP 中未找到音频文件（支持 .mp3 / .wav / .webm / .ogg）');
    }

    // 去重（优先保留 mp3，其次同名覆盖）
    var byId = Object.create(null);
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (!byId[e.clipId] || e.ext === 'mp3') {
        byId[e.clipId] = e;
      }
    }
    var deduped = Object.keys(byId).map(function (k) { return byId[k]; });
    var totalBytes = deduped.reduce(function (s, x) { return s + x.size; }, 0);
    var packId = 'custom_' + Date.now().toString(36);
    var packMeta = {
      id: packId,
      name: (displayName && String(displayName).trim()) || cleanPackNameFromFile(file.name),
      count: deduped.length,
      totalBytes: totalBytes,
      createdAt: Date.now()
    };

    var db = await openDB();
    await new Promise(function (resolve, reject) {
      var tx = db.transaction([STORE_PACKS, STORE_CLIPS], 'readwrite');
      tx.objectStore(STORE_PACKS).put(packMeta);
      var cs = tx.objectStore(STORE_CLIPS);
      for (var j = 0; j < deduped.length; j++) {
        var it = deduped[j];
        cs.put({
          key: packId + '::' + it.clipId,
          packId: packId,
          clipId: it.clipId,
          blob: it.blob
        });
      }
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || new Error('保存语音包失败')); };
    });

    return packMeta;
  }

  async function deletePack(packId) {
    if (!packId) return;
    revokePackUrls(packId);
    var db = await openDB();
    await new Promise(function (resolve, reject) {
      var tx = db.transaction([STORE_PACKS, STORE_CLIPS], 'readwrite');
      tx.objectStore(STORE_PACKS).delete(packId);
      var idx = tx.objectStore(STORE_CLIPS).index('packId');
      var req = idx.openKeyCursor(IDBKeyRange.only(packId));
      req.onsuccess = function (e) {
        var cur = e.target.result;
        if (cur) {
          tx.objectStore(STORE_CLIPS).delete(cur.primaryKey);
          cur.continue();
        }
      };
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || new Error('删除语音包失败')); };
    });
  }

  async function getClipUrl(packId, clipId) {
    if (!packId || !clipId || !isSupported()) return null;
    if (!urlCache[packId]) urlCache[packId] = Object.create(null);
    if (urlCache[packId][clipId]) return urlCache[packId][clipId];
    try {
      var db = await openDB();
      var rec = await new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_CLIPS, 'readonly');
        var req = tx.objectStore(STORE_CLIPS).get(packId + '::' + clipId);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
      if (!rec || !rec.blob) return null;
      var u = URL.createObjectURL(rec.blob);
      urlCache[packId][clipId] = u;
      return u;
    } catch (e) {
      return null;
    }
  }

  function isCustomPackId(id) {
    return typeof id === 'string' && id.indexOf('custom_') === 0;
  }

  global.VoiceCustom = {
    isSupported: isSupported,
    isCustomPackId: isCustomPackId,
    listPacks: listPacks,
    importZip: importZip,
    deletePack: deletePack,
    getClipUrl: getClipUrl,
    revokePackUrls: revokePackUrls
  };
})(typeof window !== 'undefined' ? window : globalThis);
