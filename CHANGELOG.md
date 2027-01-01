# TOTKmap 更新日志

> 本项目版本号语义 = **主.板块.迭代**（2026-10-17 定，见 `开发手册.md` §3.2）。详细技术备忘与踩坑见 Obsidian 知识库《TOTKmap-技术踩坑与实现方案》与《TOTKnavi-定位基本逻辑与技术手册》。
>
> **滚动归档说明（给接手 Agent）**：本文件实行滚动瘦身（上限 **≤350 行**，见 `开发手册.md` §3.6），仅保留近 3~4 周活跃版本，**切分后行数变短属正常现象，请勿误判为内容缺失**。更早历史版本完整归档在 `docs/changelog/`（见文末链接）；`gen_manifest.py` 仅从本文件提取当前版本摘要块。
>
> **摘要块 = 发布正文**：每个版本开头那段「摘要」就是 GitHub Release 正文的内容源，发布时直接复制，
> 不另起炉灶改写。规范见 [docs/RELEASE-NOTES.md](docs/RELEASE-NOTES.md)（V2.7.0 起生效，旧版本不回填）。

## TOTKNAVI v4.2.1 — 支持 TotK NS2E (v1.4.3) 与诊断包/局域网镜像增强（2027-01-01）

> **摘要（Release 正文用这几条 · TOTKnavi v4.2.1）**
> - 新增支持 TotK NS2E（Longshot v1.4.3），内置 L1 静态指针链并自动锁定相机视角锥
> - 兼容 NS2E profile\saves\{save-work,save} 存档读取与伴生双写同步
> - 优化诊断包判断 Windows 网络类型、入站防火墙规则及局域网 IP /pos 实测结果

- **TotK NS2E（Longshot v1.4.3）匹配（`totknavi-rc/core/{platform_totkpc,keys_totkpc,l1_lock,camera_pc,profile_pc,deep_scan_pc,save_write}.go` / `app/profiles/index.json`）**：精确匹配 `longshot-game.exe`（排除启动器 `TotK-NS2E.exe`），探测 `0x100080000000` 主模块基址并自动叠加 guest 偏移 `0x100000000000`；内置并同步 `builtin-ns2e-1.4.3`（9 条实机验证 L1 静态指针链，自动避开相机高危链 `0x3BB7918+0x98` / `0x3BB7920+0x118`），自动锁定相机视角锥（`main+0x3C44490 +0xD0`）；支持 `profile\saves\{save-work,save}` 存档读取与伴生双写同步；既有 L1/L2 校准反算补齐 guest 地址换算；云端配置同步自动清理过期 `builtin-*.json` 与 `cloud-*.json`。
- **诊断包增强与 `/botw/` `gzip` 压缩（`totknavi-rc/{diag_env_windows,diag_env_other,diagnostics}.go` / `totknavi-rc/core/server.go`）**：诊断包与网络自检新增 Windows 网络配置文件类型（`Public`/`Private`/`Domain`）、`totknavi`/监听端口入站防火墙规则排查以及 `http://<lanIP>:<port>/pos` 实测（区分本机回环通但 LAN IP 被拦截）；本地离线地图 `/botw/` 对 HTML/JS/CSS/JSON/SVG 文本响应启用 `gzip` 压缩（仅 `200 OK`、无 `Range`），加快手机同 WiFi 首屏加载。

---

## TOTKMAP V3.2.4 — 城堡/神殿标点分层、全站高危与交互修复及英文/UX 完善（2026-12-31）

> **摘要（Release 正文用这几条 · TOTKmap V3.2.4）**
> - 城堡与神殿标点接入分层展示，详情卡同步显示楼层
> - 修复神殿 Boss、机关存档同步及多项地图交互问题
> - 补齐英文模式与手机快捷搜索，优化按钮与弹窗遮挡

- **城堡/神殿标点分层与强敌图标（`app/js/dungeon-layer.js` / `app/js/totk-map-engine.js` / `app/js/app.js`）**：城堡强敌统一为橙红双剑精英徽章（`22px / 16px`），与主 Boss 幻影加侬区分；`getChestRenderState` 升级为 `getMarkerRenderState`，浮空海拉鲁城堡（21 标点 + 2 漏标浮空宝箱 `c_427`/`c_428`）精确分层，地表遗迹（14 标点 + 11 地表宝箱）与四大神殿下方无关点位自动淡显/隐藏；详情卡与重叠列表显示所属楼层（`海拉鲁城堡 · 1F` / `Hyrule Castle · 1F`），`zh.js` 补齐 `chest.dungeon.castle`。
- **A/B 级安全、存档与交互修复（`3b9650de`）**：全站 Toast `innerHTML → textContent` 根治 URL `?label=` / `?actor=` XSS；神殿 Boss 与 12 缺失机关改按 ROMFS `BoolArray`（风 `0xafa587fb` / 火 `0xd75e52e7`）与主线 `Step_*` 阶段同步；恢复引擎矢量层点击/悬停提示；修复重叠候选坐标换算、神殿/自定义卡片刷新退化、`buildAreaOverlays` 同步笔误、80ms 楼层栏闪烁、6 处裸 `localStorage`、切层关探索卡、自动收集同步手机与探索度、自动存档失败重试、区域轮廓保护用户预勾分类、搜索直达神殿/城堡分层及 `MAP-README.txt` 版本号；补齐 `index.html` / `editor.html` / `settings.html` 全站 `?v=` 参数（缺参归零）。
- **英文模式、UX 与高显性 UI 修复**：补齐 66 条掉落英文名及数量/`残旧的地图` 拆分（1,334 宝箱英文 0 残留）；补齐 `app.subtitle`/全站 Toast 双语、材料页双语搜索与切语言保留材料卡 `#detail` 状态；支持 `navigator.language` 自动选语言与底栏 `EN/中` 快捷切换、首次访问不强弹公告、全局 `Esc` 逐层关闭与 `×` 按钮 `aria-label`、长 Toast 自动换行、`641–720px` 剩余 2 处断点统一、手机端 `30px` 分类行 / `40px` 缩放键 / 收起后 `🔍` 快捷搜索；修复 `.btn.act` 按钮样式与桌面端 `#settingsModal`/`#taskCard`/模态弹窗 `z-index` 层级；清理无入口自定义标点与 `#countLabel` 并同步更新 `README.md` / `README.en.md` / `docs/FEATURES.md`。

---

## TOTKMAP V3.2.3 — 海拉鲁城堡 4 层蓝图叠层上线（2026-12-31）

> **摘要（Release 正文用这几条 · TOTKmap V3.2.3）**
> - 新增浮空海拉鲁城堡 1F / B1F / B2F / B3F 四层内部蓝图与轮廓底图
> - 支持基于 40 个官方三维盒（X / Z / 高度）的精确自动切层与防误触发
> - 补齐 7 处主线检查点、23 个浮空宝箱、12 处火盆/爬梯/强敌机关及「幻影加侬」Boss 攻略卡

- **海拉鲁城堡 4 层蓝图与资源（`app/assets/dungeons/LargeDungeonHyruleCastle_*.webp` / `app/data/dungeons.js`）**：从 ROMFS 提取浮空海拉鲁城堡 `1F / B1F / B2F / B3F` 四层内部蓝图与轮廓图（`1050×1050 RGBA WebP`），校准对齐参数（`cx=-212, cz=-1020, sizeM=400, rotDeg=0`），补齐 `label` 与 `东坑道` 等室内地名分层。
- **精确三维盒触发与边界防抖（`app/js/dungeon-layer.js`）**：接入 40 个官方 `LargeDungeonFloorArea` 旋转三维盒（`X / Z / 高度`），支持「当前楼层优先 + ±1.5m 防抖」，彻底杜绝城堡外同高度或地面护城河/船坞误触发；走出三维盒自动复位楼层栏并关闭旧点位卡片。
- **图标点、宝箱联动与双语/窄屏完善（`app/data/chests_official.js` / `app/data/i18n/names_en.js` / `app/css/style.css`）**：补齐 7 处黑塞尔达伏击/主殿终战检查点、23 个浮空宝箱（地表遗迹 23 个不混入）、6 座极简橙点大火盆、4 处专属爬梯图标、2 处 Boss 徽章强敌与「幻影加侬」攻略卡；移除死胡同路障与王座雕像重叠点；无损还原 `chests_official.js` 全部 1,324 条 64 位 `act_hash`；补齐 4 类卢比/木箭英文翻译；修复 `641–720px` 窄屏与矮视口下楼层栏遮挡/塌陷。

---

## TOTKMAP V3.2.2 — 四大神殿分层地图叠层、蓝图校准与坐标统一（2026-12-31）

> **摘要（Release 正文用这几条 · TOTKmap V3.2.2）**
> - 新增四大神殿分层地图叠层，支持楼层切换与「分层/标点/淡显」控制
> - 校准四大神殿蓝图对齐与雷之神殿房间分层，新增出入口、机关与 Boss 攻略
> - 修复火之神殿跨层轨道指示与 6 处神殿空白宝箱，补齐 Boss 存档同步

- **四大神殿分层地图叠层与控制（`app/js/dungeon-layer.js` / `app/assets/dungeons/`）**：接入风/火/水/雷四大神殿分层蓝图叠层（`minZoom: 6.5` / `focusZoom: 7.0`），右侧楼层栏整合「分层」「标点」「淡显 / 仅本层」开关，外层神殿卡片提供「进入分层地图」文字链接；进入内部视图自动隐藏外层神殿大图标，悬停仅显示名称与楼层。
- **蓝图对齐校准与雷之神殿房间分层（`app/data/dungeons.js` / `app/js/totk-map-engine.js`）**：按 `z=6` 底图像素与 ROMFS 坐标重新校准风/火/水/雷四座神殿中心、尺寸与旋转角（水神殿旋转角修正 `-12°`、火神殿 `sizeM: 496`）；雷之神殿 7 间房按实际蓝图贴图归位 `B1F`–`7F` 且地名自动避让神殿图标；补齐四大神殿出入口与 Boss 攻略卡片（复用全站 `#exploreCard` 与 `.tk-pick` 重叠列表，支持 `‹ ›` 切换与导航）。
- **跨层轨道、机关、空白宝箱修复与 Boss 存档同步**：提取并绘制火之神殿 8 条跨层 `Trolley` 轨道（完整折线 + 本层跳转胶囊）及 10 处道岔转盘/拨杆/矿车升降台（转盘开关改圆形标点）；补齐雷之神殿 7 处机关门/光闸与 `1F↔7F` 电梯胶囊；修复 6 处缺失前导 `0` 的神殿空白宝箱 GUID（38/38 齐全）；接入四大神殿 `SageOf*` Boss 完成态存档同步，全站坐标统一为纯数字三元组。

---

## TOTKnavi v4.2.0 — 备份上限、存档轮询门禁与瓦片校验按需化（2026-12-30）

> **摘要（Release 正文用这几条 · TOTKnavi v4.2.0）**
> - 限制更新备份仅留最新 1 份，启动自动清理历史残留
> - 限制存档写回备份仅留最近 3 份，避免占用磁盘空间
> - 未开启定位时停止后台轮询存档，空闲状态写入降频
> - 启动检查跳过全量扫描瓦片，更新页新增「校验完整性」按钮
> - 汇总支持 Unbound 1.4.3、整合包路径自动识别与存档安全热写回

- **更新备份上限与启动清理（`totknavi-rc/updater.go`）**：`applyPending` 成功后与 `applyPendingExe` 启动时调用 `pruneUpdateBackups(a, 1)`，按 `nav` / `map` / `tiles` 各仅留最新 1 份 `.update/backup-*` 目录；补 `TestPruneUpdateBackups`。
- **存档写回备份上限（`totknavi-rc/core/save_write.go`）**：`backupSaveFiles` 写入后调用 `pruneSaveBackups(parent, prefix, 3)`，仅保留最近 3 份备份目录；补 `TestPruneSaveBackups`。
- **存档轮询定位门禁（`totknavi-rc/core/progress_totk2.go`）**：`progressWatcher.loop()` 增加 `if !locateEnabled.Load() { continue }`，对齐 `BOTWmap/xnavi-rc/core/progress.go:324`。
- **空闲状态写盘降频与过时脚本归档（`totknavi-rc/core/monitor.go`）**：`statusLoop()` 改为定位中 `400ms`、未定位 `2s`；未入库的过时 `tools/verify/verify-sw-cache.js` 移入 `归档/弃用/`。
- **瓦片完整性校验按需化（5A 方案，`totknavi-rc/updater.go` + `frontend/`）**：`updApplied` 新增 `tilesCount`；`UpdateCheck()` 在 `tiles_obj/` 三层存在且 `state.json` 版本与数量匹配时跳过全盘扫描（`<1ms`）；新增 `VerifyTiles()` 与更新页「校验完整性」按钮；补 `TestVerifyTilesRecordsCount`。

---

## TOTKMAP V3.2.1 — 魔像/炼制机存档同步与 Service Worker 彻底退役（2026-12-30）

> **摘要（Release 正文用这几条 · TOTKmap V3.2.1）**
> - 新增 53 处魔像与 2 处电池制造机存档进度同步
> - 优化地图缓存机制，彻底清理冗余旧缓存文件
> - 清理历史无效文件，提升整体稳定性

- **魔像与电池制造机存档同步（`app/data/construct_save_map.js`，PR #16）**：接入 53 处魔像与 2 处电池制造机独立存档旗标（共 55 个旗标，通过 `tests/construct-save.cjs`）。
- **彻底退役 Service Worker 对齐 `BOTWmap`（`app/sw.js` / `app/index.html` / `app/js/app.js`）**：`app/sw.js` 改写为 22 行无 `fetch` 自注销壳（清 `totk-*` 并 `unregister()`），`app/index.html` 在线与本地 `/botw/` 统一执行卸载与清旧桶，移除已失效的 `sw-updated` 死监听；`totknavi-rc/core/server.go` 为 `/botw/` 补 `Cache-Control`（随下次导航编译带出）。
- **静态目录清理**：无损归档 `app/data/` 5 个 `*.bak*` 与废弃的 `app/vendor/leaflet.*`、`app/js/totk-canvas-layer.js`（净删 1,898 行）。

---

## TOTKMAP V3.2.0 — 修复本地小窗缓存膨胀导致黑屏（2026-12-29）

> **摘要（Release 正文用这几条 · TOTKmap V3.2.0）**
> - 修复本地小窗缓存无限膨胀导致黑屏的问题
> - 优化本地地图访问策略，不再缓存实时定位数据

- **Service Worker 白名单与本地免 SW（`app/sw.js` `SW_VER=v1.9.4-221` / `app/index.html`）**：Debug #77 实锤本地同源 `/botw/` 下旧 `sw.js` 兜底 `cacheFirst` 将每 600ms 的 `/pos?t=...` 无限写入 `CacheStorage`（用户 `.overlay-webview2` 膨胀至 7.19 GB / 102 万文件）；改为静态目录严格白名单并跳过 `?t=` 与 `no-store` 响应，`/botw/` 本地模式不注册 SW 并主动卸载旧 SW 与清理 `totk-*` 缓存桶。

---

## TOTKnavi v4.1.6 — 自动识别整合包 `--profile` 存档路径（2026-12-29）

> **摘要（Release 正文用这几条 · TOTKnavi v4.1.6）**
> - 支持自动识别整合包启动器的 --profile 存档路径

- **整合包 `--profile` 存档兼容与优先级修复（`totknavi-rc/core/platform_totkpc.go` / `keys_totkpc.go` / `platform_totkpc_test.go`）**：通过 `NtQueryInformationProcess` 读取运行中 `totk.exe` 命令行，支持解析 `--profile <dir>` / `--profile=<dir>`（含中文与空格路径），命中时仅使用该 profile 下的 `save-tx\work` 与 `save`（不再混入 `exe` 同目录旧默认档）；恢复手动覆盖（`save_dirs.json` / `TOTK_PC_SAVE_DIR`）为第一优先，与 Eden / Ryujinx 一致；`totkpcPlatform.SaveRoots()` 同步复用以保证锚点读取一致；补齐单测并全部通过。

---

## TOTKMAP V3.1.8 & TOTKnavi v4.1.5 — 存档修改图鉴切换官方图、安全写回存档与存档页修复（2026-12-28）

> **摘要（Release 正文用这几条 · TOTKmap V3.1.8）**
> - 存档修改新增图鉴切换官方图与一键全解锁功能
> - 存档修改支持直连导航自动读档与安全写回游戏存档

> **摘要（Release 正文用这几条 · TOTKnavi v4.1.5）**
> - 修复运行中旧自定义目录覆盖新游戏存档的问题
> - 新增安全写回存档接口、游玩时长读取与上次存档记忆

- **存档修改器图鉴切换官方图（`app/js/save-writer.js` / `app/save-edit/{editor.html,save-edit.js,save-edit.css}`）**：基于 `CompletismHashes.COMPENDIUM_STATUS`（509 条表内 4 字节标量枚举）新增「已解锁换官方」（仅 `TakePhoto → Buy`，保留收集进度）与「全解锁官方」（全部设为 `Buy`）；接入撤销栈、修改记录单项撤销、重置与预览汇总；补齐 `murmurhash3js.min.js` 与 `totk_save_hashes.js` 依赖加载。
- **直连导航自动读档与安全写回（`totknavi-rc/core/save_write.go` / `server.go` / `app/save-edit/*`）**：新增本机限定 `POST /save/write`（校验魔数/表尾/长度、自动备份原档到 `save-backup/totknavi-YYYYMMDD-HHMMSS/`、`.tmp` 原子替换、PC 版自动双同步 `save-tx\work\` 与 `save\<账号>\`；游戏运行中不硬拦并明确提示先读档勿先保存）；`?from=navi` 自动读取最新存档，预览弹层新增「写回游戏存档」。
- **存档目录优先级修复与 UI 整洁对齐（`totknavi-rc/core/keys_totkpc.go` / `app.go` / `AdvancedView.vue`）**：运行中进程目录永远第一优先于旧自定义目录并忽略不存在目录；核心上线自动重拉 `/save-dirs`；新增 `last_save.json` 上次存档记忆与 PC 版 `profile\playtime.txt` 游玩时长读取（无时长自动隐藏占位符）；「打开存档修改器」收紧为「存档修改」；三行手动目录常驻「清除」按钮严格对齐。
- **缓存与清单**：`SW_VER = v1.9.4-220`；同步 `MAP-README.txt`、`app/index.html`、`app/data/changelog.js` 至 `V3.1.8`。

---

## TOTKnavi v4.1.4 — 兼容 TOTK Unbound 1.4.3 编译版（2026-12-28）

> **摘要（Release 正文用这几条 · TOTKnavi v4.1.4）**
> - 新增 TOTK Unbound 1.4.3 编译版自动识别与兼容支持

- **TOTK Unbound 1.4.3 兼容（`totknavi-rc/core/platform_totkpc.go` / `platform_totkpc_test.go`）**：`MainBase()` 新增第 3 级可读非零兜底（解决 Unbound `1.4.3` 在 `0x7000000000` 不含 `MOD0` 且 `totk.log` 为空时返回 `0` 的问题）；`detectGameVersions()` 支持优先读取 `totk-install.json` 并结合上层 `recomplauncher.json` 识别 `TOTK Unbound` 与游戏版本；未运行盘符兜底追加 `TOTKUnbound\game\profile\{save-tx\work,save}` 存档路径；UI 文案保持不变，已通过 `go test` 与实机 `builtin-1.4.3`（10/10 静态链）验证。

---

## TOTKMAP V3.1.7 & TOTKnavi v4.1.3 — 全三层区域探索度、地名发现统计与离线瓦片自检（2026-12-26）

> **摘要（Release 正文用这几条 · TOTKmap V3.1.7）**
> - 新增三层 24 大区探索度显示，支持地图高亮未发现地名
> - 补全全站标点英文说明，优化 iPad 适配与小窗同步

> **摘要（Release 正文用这几条 · TOTKnavi v4.1.3）**
> - 更新页新增地图瓦片残缺标红提示，支持一键重下修复

- **全三层区域探索度与地名发现（`app/data/region_explore_index.js` / `locations_index.js` / `areas.js` / `explore_save_map.js`）**：按 ROMFS `Ecosystem/FieldMapArea` 将区域探索度扩展至地上/地底/天空 24 大区共 1,847 项（补齐地底 8 大区标签）；新增 334 处唯一地名发现统计、弹窗筛选定位与未发现地名亮金虚线高亮；按 ROMFS 重校 4 座大妖精、7 尊魔人像与 3 条管家魔像，B 站原片尾帧同步 4 条声之记忆，静态 1:1 绑定 `areas.js` `locHash` 并消除地底 10 座废矿 `z=5` 重影。
- **全站 `desc_en` 清零与 iPad/浮窗体验优化（`app/data/markers.js` / `app/js/live.js` / `app/js/app.js` / `app/css/style.css`）**：补齐全部 1,909 条缺失 `desc_en`（全站 3,490 条标点 0 中文残留）；适配 iPadOS `100dvh` 与安全区边距，精简 `?mini=1` 浮窗，升级对等双向同步与 `ACTIVE_CATS` 白名单防旧缓存复活。
- **离线瓦片残缺自检与重下修复（`totknavi-rc/updater.go` / `AdvancedView.vue` / `useCore.js`）**：`UpdateStart("map")` 接入 `tilesIncomplete` 触发重下瓦片并补齐单测；更新页修复路由笔误并接入标红状态胶囊/文案与「重新下载」按钮。
- **缓存与清单**：`SW_VER = v1.9.4-219`；`changelog.js?v=28`、`app.js?v=386`、`sw.js?v=11`；同步刷新 `MAP-README.txt` 至 `V3.1.7`。

---

## TOTKMAP V3.1.6 — 导入自定义语音包与 MP3 格式统一（2026-12-25）

> **摘要（Release 正文用这几条 · TOTKmap V3.1.6）**
> - 新增导入自定义语音包（.zip），支持本地离线保存与删除
> - 支持自由切换任意角色语音包，缺失词条自动回退内置语音

- **自定义语音包导入（`app/voice/voice-custom.js` / `voice-nav.js`）**：纯前端零依赖，使用浏览器原生 `DecompressionStream('deflate-raw')` 解析 `.zip` 并持久化至 `IndexedDB`，支持根目录或子目录音频切片、随时删除及缺失词条自动回退内置语音。
- **内置语音格式统一为 48k MP3（`app/voice/{zelda,yujie,en}/` / `tools/build_voice_packs.py`）**：将 105 个旧 `.webm`（16k libopus VOIP）统一替换为 48kbps 24kHz 单声道 `.mp3`（共 1,159.2 KB），提升高频音质与全平台兼容性。
- **缓存与清单**：`SW_VER = v1.9.4-209`；`voice-custom.js?v=1`、`voice-nav.js?v=14`、`changelog.js?v=27`、`sw.js?v=10`。

---

## TOTKMAP V3.1.5 — 坐标 HUD 顺序统一、HTML 残留清理与任务奖励精确化（2026-12-21）

> **摘要（Release 正文用这几条 · TOTKmap V3.1.5）**
> - 统一全站坐标展示为游戏内顺序：X 东西、Y 南北、高度
> - 修复材料卡片与实时定位面板的南北方向显示偏差
> - 清理标点与任务说明中的 HTML 标签残留，补充多条实用提示
> - 补全 36 项任务的精确卢比奖励数值

- **坐标口径统一（`app/js/app.js` / `live.js` / `dragon-layer.js`）**：保持底层 `markers.js` 数据不变，将探索卡片、材料卡片、龙卡片与实时定位面板统一为游戏内右下角小地图顺序（`X` 东西、`Y` 南北、`高度 / Alt`），并修正材料卡片与实时定位面板的南北符号取反；同步更新 `docs/spec/TOTKmap-3D三维坐标体系与任务多层交互技术规范.md`。
- **HTML 残留清理与任务校对（`markers.js` / `armors.js` / `shrines_guide.*` / `task-plan.js` / `tasks.js`）**：`showExploreCard` 增加 `stripHtml()` 防御；清理 6 个数据文件中的 `<p>` / `<div>` / `<br>` / `&nbsp;` 残留；补全 #127 / #128 冰火武器降温/御寒提示与 #11 地点，去掉 #103「效果如图」，并批量精确化 36 项任务的卢比奖励数值。
- **TOTKnavi v4.1.2 同号原位重编与 PE 图标硬门禁（`totknavi-rc/tools/release.ps1`）**：不升版本号，使用标准 `wails build` 重编恢复完整 `.rsrc` 图标资源（`build=8fca4826`）并刷新 `app/update/`；脚本内置 PE `RT_ICON` / `RT_GROUP_ICON` / `RT_VERSION` / `RT_MANIFEST` 硬性校验，彻底杜绝无图标包流出。
- **缓存与清单**：`SW_VER = v1.9.4-208`；`markers.js?v=302`、`armors.js?v=237`、`task-plan.js?v=286`、`changelog.js?v=26`、`app.js?v=378`、`live.js?v=313`、`dragon-layer.js?v=265`、`sw.js?v=9`。

---

## TOTKMAP V3.1.4 — 四条龙实时追踪、龙信息卡片与下载反馈优化（2026-12-21）

> **摘要（Release 正文用这几条 · TOTKmap V3.1.4）**
> - 新增四条龙实时位置追踪，支持地表、地底与天空层状态区分
> - 新增龙信息卡片，支持拖动、快速切龙、定位跳转、材料与提示查看

- **四条龙实时追踪（`app/js/dragon-layer.js`）**：连接 `totknavi` 时每秒拉取 `/dragons`，用 1 个实时头像替换静态头像，跨层半透明弱化；离线/老版导航无感退回静态轨迹模式，完全向后兼容。
- **龙信息卡片（`app/js/dragon-layer.js`）**：零依赖浮动卡片（不依赖 Leaflet `bindPopup`），统一对齐全站 `.detail-card` 视觉与 300px 宽度；支持标题栏拖动、顶部 `‹` `›` 快速切龙、单行坐标与克洛格同款 `.ec-locate` 定位图标、5 种材料与环境/精力提示；无实时定位时坐标显示 `X - · Z - · 高度 -`。
- **下载与反馈弹窗精简（`app/index.html` / `app/css/style.css` / `app/data/i18n/zh.js`）**：标题精简为「导航下载」与 `疋林@bilibili`，说明精简为「支持PC移植版、模拟器Eden、Ryujinx」，三按钮（百度网盘 / 夸克网盘 / GitHub仓库）等宽等高，移除独立 GitHub 一栏并更新底部反馈提示。
- **缓存与清单**：`SW_VER = v1.9.4-207`；`dragon-layer.js?v=264`、`style.css?v=262`、`zh.js?v=2`、`changelog.js?v=25`、`sw.js?v=8`。

---

## TOTKnavi v4.1.2 — PC 重编译版四条龙实时坐标接口（2026-12-21）

> **摘要（Release 正文用这几条 · TOTKnavi v4.1.2）**
> - 新增 PC 重编译版四条龙实时坐标读取接口，支持网页地图实时同步

- **四条龙 GameData 只读直读（`totknavi-rc/core/dragons_pc.go` / `server.go` / `tracker_totkpc.go`）**：新增 `GET /dragons` 接口（仅 `TotK-PC` 平台读取），默认直读 GameData 哈希锚点 `0x184e495d8`（重启唯一指纹 `hits=1` 兜底），500ms 短缓存微秒级读取，不影响玩家 `/pos` 定位与老版地图兼容性。

---

## TOTKMAP V3.1.3 — 任务卡片与全站 253 项任务深度校对、下载反馈改版及防具套装修复（2026-12-20）

> **摘要（Release 正文用这几条 · TOTKmap V3.1.3）**
> - 优化任务卡片，补齐龙之泪、驿站画作及NPC等任务关键流程点
> - 校对全站 253 项任务文案与三列分工，修正多处错字错标
> - 新增侧栏「下载与反馈」，修复手机端弹窗被遮挡
> - 修复防具套装卡片点击失配，同步 82 件宝箱防具坐标

- **任务板块重构与单源收口（`3978f7f2`）**：中文任务数据统一收口至 `tasks/manual/*.yaml` → `app/data/task-plan.js`（`quests_guide.js` 仅留英文），统一高度偏置 `106 → 105.0`，修复 Debug #61（`task-panel.js` `TASK_CSS` 定义顺序）、`flowPtsOnly` 自去重与 `task-data.js` `type` 透传；卡片升级为 2 列 6 类着色徽章，同坐标重合点合并为 `①·③` 徽标，新增单点胶囊 `.fp:only-child` 满宽展示。
- **全站 253 项任务流程点与文案深度校对（A+B+C+D：`0d89925c` / `2afd8904` / `706f5faa`）**：总流程点扩充至 **644 个**（单点任务降至 36 条），补齐 `#21 龙之泪`（13 点）、15 条驿站画作闭环、`#22 利特的吊桥`、`#125 格鲁德峡谷的遇险者`（5 点）、`#82`、`#94`、`#104`、`#112`、`#7`、`#44~#47`、`#1` 斑点马、`#78` 米法雕像、`#95` 屏风等关键点；清理泛化标签与 `start=='无'`，精炼三列文案分工并修正 `斯塔尔里台地`、`康珀`、`毅力胡萝卜` 等多处错字错标。
- **侧栏「下载与反馈」与移动端弹窗修复（`706f5faa` / `ff1b8b2d`）**：侧栏「反馈」升级为「下载反馈」，新增 TOTKnavi 下载卡片（蓝色 `疋林@Bilibili` 主页角标、等宽同色夸克/百度网盘按钮）、GitHub Releases/Issues 同栏双链与 QQ 群上下排版卡片；修复 `.help-box` 移动端 `position: fixed; z-index: 1250` 遮挡问题。
- **防具套装与瓦片校验（`68922cfb` / `674a2632`）**：修复 Debug #59 防具套装卡片不可点击与能源套装定位失配，同步 82 件宝箱防具坐标；补齐离线瓦片完整性校验与诊断摘要。
- **缓存与清单**：`SW_VER = v1.9.4-206`；`changelog.js?v=24`、`app.js?v=377`；`app/update/manifest.json` map 段刷新至 V3.1.3。

---

## TOTKnavi v4.1.1 — 浮窗置顶优化、权限不足诊断与 Eden 存档兼容（2026-12-18）

> **摘要（Release 正文用这几条 · TOTKnavi v4.1.1）**
> - 优化游戏内小地图浮窗置顶稳定性，防抢焦点且不掉帧
> - 新增权限不足（错误 5）排查提示，优化进程列表与停止复位
> - 增强 Eden 自定义存档目录自动识别与手工目录兼容

- **游戏内小地图浮窗置顶优化（`overlay_windows.go` / `docs/TROUBLESHOOTING.md`）**：锁定态补充 `WS_EX_NOACTIVATE`（防误触抢游戏焦点）；新增 500ms 轻量 Z-order 置顶保活 `ensureTopmostIfCovered()`，跳过同为 `WS_EX_TOPMOST` 的系统辅助窗及与浮窗不相交的窗口，兼顾无边框全屏/伪全屏防压挡与避免 1% Low 帧抖动；`TROUBLESHOOTING.md` 补充 N 卡 Vulkan 无边框全屏置顶指南与错误 5 权限排查说明。
- **权限不足（错误 5）统一诊断与进程列表校验（`core/{winapi,key,keys_totkpc,watch,control}.go` / `AdvancedView.vue`）**：透传 `OpenProcess` Win32 错误码，跳过无权限候选并在等待日志中明确引导管理员权限一致；`/control: locate stop` 复位 `setForcedKey("", 0)` 防误选卡死；`/processes` 补扫运行中模拟器并标记 `denied`，前端下拉框显示 `无权限(请管理员运行TOTKnavi)` 且禁用点选。
- **Eden 自定义存档目录增强（`core/{platform_eden,locator_eden}.go`）**：`edenSaveRoots()` 补充解析 Eden/Yuzu `qt-config.ini` 的自定义 `nand_directory`；GUI 手工指定 Eden 存档目录时放宽 `0100F2C0115B6000` 标题 ID 过滤。
- **反馈弹窗与单测补齐（`diagnostics.go` / `FeedbackModal.vue` / `useCore.js` / `app.css` / `*_test.go`）**：反馈弹窗支持选填联系邮箱（对接现有 `/api/diag` 自动设 `replyTo`）；补齐 `TestParseEdenNandDir`、`TestEdenFindTotkSaveFilesOverride`、`TestUploadDiagnosticsIncludesContact` 及 `TestControlStartStop` 复位断言。

---

> 更早版本记录已按日期无损归档至 [docs/changelog/CHANGELOG-2026-12-06至16.md](docs/changelog/CHANGELOG-2026-12-06至16.md)（`V3.0.4` ~ `V3.1.2` / `TOTKnavi v4.0.0` ~ `v4.1.0`）、[docs/changelog/CHANGELOG-2026-11-26至12-06.md](docs/changelog/CHANGELOG-2026-11-26至12-06.md)（`V2.9.2` ~ `V3.0.3` / `TOTKnavi v4.0.0-rc1` ~ `v4.0.0-rc3`）、[docs/changelog/CHANGELOG-2026-11-20至24.md](docs/changelog/CHANGELOG-2026-11-20至24.md)（`V2.8.7` ~ `V2.9.1` / `TOTKNavi v3.3.3` ~ `v3.3.4`）、[docs/changelog/CHANGELOG-2026-11-19.md](docs/changelog/CHANGELOG-2026-11-19.md)（`V2.8.5` ~ `V2.8.6`）与 [docs/changelog/CHANGELOG-2026-09至11-11.md](docs/changelog/CHANGELOG-2026-09至11-11.md)（`V1.7.0` ~ `V2.8.3` / `TOTKNavi v1.0.0` ~ `v3.1.2`）。
