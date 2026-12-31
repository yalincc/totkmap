# TOTKmap 更新日志

> 本项目版本号语义 = **主.板块.迭代**（2026-10-17 定，见 `开发手册.md` §3.2）。详细技术备忘与踩坑见 Obsidian 知识库《TOTKmap-技术踩坑与实现方案》与《TOTKnavi-定位基本逻辑与技术手册》。
>
> **滚动归档说明（给接手 Agent）**：本文件实行滚动瘦身（上限 **≤350 行**，见 `开发手册.md` §3.6），仅保留近 3~4 周活跃版本，**切分后行数变短属正常现象，请勿误判为内容缺失**。更早历史版本完整归档在 `docs/changelog/`（见文末链接）；`gen_manifest.py` 仅从本文件提取当前版本摘要块。
>
> **摘要块 = 发布正文**：每个版本开头那段「摘要」就是 GitHub Release 正文的内容源，发布时直接复制，
> 不另起炉灶改写。规范见 [docs/RELEASE-NOTES.md](docs/RELEASE-NOTES.md)（V2.7.0 起生效，旧版本不回填）。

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

## TOTKMAP V3.1.2 — 全站左侧栏分类 ROMFS 三维校准、清理矿场/怪物营地与魔像独立图标（2026-12-16）

> **摘要（Release 正文用这几条 · TOTKmap V3.1.2）**
> - 移除误导性的「矿场」与「怪物营地」残留分类，补全魔像独立图标
> - 按游戏原版数据校准残旧的地图、贤者的遗志、设计图石板与深穴等百余处三维坐标
> - 补齐全部 8 处怪物商店与 3 处伯库林位置，修正布料错字与完成标记隐藏漏判

- **Debug #51 脏分类清理与图标收口（`232687eb`，`markers.js` / `catalogs.js` / `i18n/*` / `app.js` / `assets/icons/zonai_construct.png`）**：物理移除游民遗留脏分类「矿场」（33 条）与「怪物营地」（19 条）并自动清理老用户残留勾选；「魔像」（58 条）启用独立 96×96 暖金色扁平图标 `zonai_construct.png`（全站 57 个非空分类图标 0 撞车）；修复 `app.js` 完成标记隐藏对「魔人像」独立分类与「马泷之泉」的漏判。
- **全站三批官方 ROMFS 三维坐标校准（`markers.js` / `catalogs.js` / `i18n/markers_en.js`）**：第 1 批校准残旧的地图(31)、贤者的遗志(20)、设计图石板(46：34 依盖队宝箱 + 12 蓝图石板)、滑翔帆的布料(2 宝箱 + 6 处官中改名)；第 2 批校准深穴(36)、大妖精之泉(4)、神殿(4)、古代研究所(2)、樱花树(8)、特殊NPC(9) 并补齐遗漏的 6 处柯尔天怪物商店与 1 处克洛格森林伯库林（地上特殊NPC `8 → 15`）；第 3 批严格同类同名校准 14 条静态地上武器/弓/盾 3D 坐标（含黄昏弓高度修正 `+89.5m`、近卫盾 `-13.5m`）。
- **缓存与清单**：`SW_VER = v1.9.4-193`；`changelog.js?v=23`；`app/update/manifest.json` map 段刷新至 V3.1.2。

---

## TOTKMAP V3.1.1 — 地底残影武器官中改名与金色图标及存档蓝图补齐（2026-12-16）

> **摘要（Release 正文用这几条 · TOTKmap V3.1.1）**
> - 地底 8 类残影武器统一为官方中文并补全英文名，搜旧名仍可命中
> - 地底 8 个残影武器图标重绘为统一暖金色扁平风格
> - 存档修改器补齐官方物品与蓝图零件中文名，支持蓝图清空与单槽删除

- **地底残影武器 8 类改名与 8 图标统一（`43892b63`，`catalogs.js` / `markers.js` / `i18n/*` / `app.js` / `assets/icons/shadow_*.png`）**：分类名 `格鲁德兵→格鲁德武器`、`森民戒心→森民·戒心`、`海布拉羽→利特武器`（其余 5 类保留）；更新 394 条标点（`海布拉飞燕剑→斩风羽剑`、`碎岩双手剑→碎岩巨剑` 等）及 503 条 `markers_en`（0 中文残留）；`CAT_SEARCH_ALIAS` 补全旧名搜索别名；8 个 `shadow_*.png` 重绘为 96×96 暖金色扁平描边图标，清理 3 个未引用旧图。
- **存档修改器与蓝图整改（`9da24e22` + `f324ef37`，`mat-names.js` / `blueprint.js` / `save-writer.js` / `save-edit/*` / `blueprints-preset.js`）**：按 ROMFS 官中 MSBT 补齐 `mat-names.js` 110 条至 710 条（含 `BeeHome→精力蜂的蜂蜜`）；`save-edit.js` 新增缺名可读兜底；`blueprint.js` 串联 `MAT_NAMES / FUSE_NAMES / EQUIP_NAMES` 并补齐常见拼装零件；蓝图支持单槽删除标记 `bpDeletes`、一键「清空全部」、`IsFavorite` 收藏位读写与 60 款预设蓝图。
- **缓存与清单**：`SW_VER = v1.9.4-190`；`changelog.js?v=22`；`app/update/manifest.json` map 段刷新至 V3.1.1。

---

## TOTKMAP V3.1.0 — 魔像新分类、分类名官中校准与声之记忆字幕校对（2026-12-15）

> **摘要（Release 正文用这几条 · TOTKmap V3.1.0）**
> - 新增「魔像」分类，三层 58 处按原版定位
> - 统一分类名为官方中文，搜旧名仍能找到
> - 校对声之记忆 240 条字幕，支持搜索直达
> - 清除英文界面残留中文并补全英文说明
> - 移除魂之神殿等重复区域文字标签

- **魔像新分类（`app/data/markers.js` / `catalogs.js` / `i18n/{markers_en,names_en}.js`）**：按 romfs `Npc_Zonau_Golem_Servant*` / `Npc_Zonau_RaumiGolem` 全量 58 处（地上 4 / 地底 28 / 天空 26）建立三层「魔像」分类（`cat 253/254/255`）；旧 6 条标点（`1997–2001`、`3469`）保留 id 原地改名/对齐坐标并迁类，新增 52 条（`8741–8792`）；`names_en` 补管理/木匠/料理/猎人魔像与米涅鲁。
- **官中命名校准（`catalogs.js` / `markers.js` / `save-parser.js` / `app.js` / `i18n/{zh,en,names_en}.js`）**：巨霸伽马→巨霸迦马、天空神殿→风之神殿、炼制魔像→制炼魔像；8 组 22 类俗名统一为官方中文（树根→破魔之根、地洞入口→深穴、洞穴入口→洞窟、女神雕像→女神像、滑翔伞布料→滑翔帆的布料、卡邦达立牌→松达告示牌、人马→莱尼尔、独眼巨人→西诺克斯），markers full/name、探索看板、存档同步键同步；搜索保留旧俗名别名（`CAT_SEARCH_ALIAS`）；清残留空分类，地底「特殊NPC」「杂货店」归零隐藏。
- **区域文字去重（`app/data/areas.js`）**：魂之神殿 5→1（留 854）、阿沅队本部 2→1（留 634），880→875 条；鼓隆城 705/706 经实机确认正常保留。
- **声之记忆（`app/voice-memories/vm-data.js` + 四份数据校对底表）**：高置信 OCR 21 条 + 地名 2 条（明弗拉的秘泉 / 美洛的梅花园）+ 第二批 30 处（缺字 8 + 标点/ASCII 22），四份底表同步；全局搜索支持 240 条检索（中英文标题/地名/No./id），点击直达并打开卡片。
- **英文界面与说明（`app/index.html` / `app/js/{app,hud-sync,i18n}.js` / `i18n/*.js`）**：静态按钮 8 处中文属性改 `data-i18n`；设置弹窗 Map Display / Task Names、侧栏 Save Editor / Blueprint Workshop、纯净模式 Not located + 层名双语；`desc_en` 机制上线，补齐松达告示牌 80 + 魔像 54+1 共 135 条英文说明；补 names_en 岩八爪怪/飞燕剑 3 条，修复「旅人马鞍」误伤。
- **缓存与增量**：`SW_VER = v1.9.4-187`；`app.js?v=374`、`changelog.js?v=21`；`app/update/manifest.json` 刷新 map 段至 V3.1.0（nav/tiles 不变）。

---

## TOTKnavi v4.1.0 — 单包发布与软件内一键安装完整离线地图（2026-12-14）

> **摘要（Release 正文用这几条 · TOTKnavi v4.1.0）**
> - 增强软件内「更新」页功能，导航版可下载完整离线地图包并解包。
> - 「连接」页新增「地图来源」切换，支持随时在优先本地与在线地图间切换
> - PC 版升级多链共识锁死与降权轮换，解决定位偶发卡死、视角反向及视野掉锁卡顿
> - 补齐 19 处滑翔伞布料永久同步（交染色坊后不掉完成态）与 5 座神殿通关进度同步

- **软件内一键安装真离线地图与单包发布（`totknavi-rc/updater.go` / `frontend/` / `tools/pack_tiles.py` / `release.ps1` / `check_manifest_sync.py`）**：将 `app/tiles_obj/` 7,530 张瓦片原样打包为 `app/update/tiles.zip`（22.14 MB）随站点分发；独立版默认零打扰（`mapReady=false`）且「更新」页提供「安装离线地图」按钮，串联下载 `tiles.zip` + `map` 文件，重启自动解压并原子替换 `tiles_obj/`（同步修复跨盘符 `os.Rename` 与 `ap.Pending` 提前清标两处隐患）；装完后后续仅走小增量。
- **汇总 `v4.0.1 ~ v4.0.4` 全部增量改进**：PC 版 L1 多链共识锁死、降权轮换与相机视野一锁终生、19 处滑翔伞布料 `IsGet` 永久判定、5 座神殿通关进度与四大神殿 38 宝箱同步、「连接」页地图来源切换及残缺本地包防黑屏兜底；新增 `.git/hooks/pre-push` 本地清单同步门禁（`check_manifest_sync.py`）。

---

## TOTKnavi v4.0.4 — 修复独立版黑屏并新增连接页地图来源切换（2026-12-13）

> **摘要（Release 正文用这几条 · TOTKnavi v4.0.4）**
> - 修复独立版误下载离线地图空文件夹bug
> - 优化更新的未安装离线地图包的更新逻辑
> - 「连接」页新增「地图来源」切换，支持本地与在线地图间切换

- **独立版防误下残缺 `app/` 与自动回退在线（`totknavi-rc/updater.go` / `overlay_types.go` / `frontend/src/views/AdvancedView.vue`）**：新增 `hasLocalMap()` 同时校验 `index.html` 与三层底图瓦片 `tiles_obj/`；独立版（无完整离线包）检查更新不再置 `mapReady = true`、`UpdateStart("map")` 后端拦截拒载、更新页显示「未安装」；`resolveMapURL()` 同步改用 `hasLocalMap()`，已误下残缺 `app/` 的用户升级后自动回退在线地图。
- **「连接」页新增「地图来源」切换（`totknavi-rc/frontend/src/views/AdvancedView.vue`）**：对齐 BOTWmap，在「连接」Tab 顶部新增「优先本地 / 在线」切换，与小窗设置共用配置。

---

## TOTKnavi v4.0.3 — PC 版 L1 多链共识锁死与滑翔伞布料永久同步（2026-12-13）

> **摘要（Release 正文用这几条 · TOTKnavi v4.0.3）**
> - PC 版升级多链共识选链与锁死单链，解决定位几分钟后偶发卡在原地的问题
> - 重新探测支持降权轮换备用链，填坐标校准优先秒锁配置单无需走动
> - 修复滑翔伞布料交给染色坊后存档同步变回未完成的问题

- **PC L1 多链共识锁死（`totknavi-rc/core/l1_lock.go` / `l1_lock_test.go` / `scan_totk.go` / `tracker_pc_loop.go` / `profile_pc.go` / `app/profiles/index.json`）**：锁定时按堆对象去重多链共识投票（≤1m 同组），锁后每拍只读当前链不抢锁，读失败时自动重选；手动「重新探测」将当前链会话内降权并轮换下一组，填坐标校准走配置单快路径免走动；将 `1.4.3` 瞬态链 `0x3A4E6E0+0x50` 降至末尾；日志补齐 `[L1 · 0x... · N 票]`。
- **滑翔伞布料永久同步（`totknavi-rc/core/progress_totk2.go`）**：`Obj_SubstituteCloth_*` 判定补充 `IsGet.<cloth> == 1` 永久标记，解决交染色坊后从背包移除变未完成。

---

## TOTKMAP V3.0.10 — 女神雕像校准、新增魔人像与 12 古代石碑及布料同步修复（2026-12-13）

> **摘要（Release 正文用这几条 · TOTKmap V3.0.10）**
> - 校准全图 18 座女神雕像，补齐渔村、沙漠、忘却神殿与龙头岛
> - 新增「魔人像」独立分类（地上 1 + 地底 6）及天空 12 处「古代石碑」
> - 修复滑翔伞布料交给染色坊后重新显示为未完成的问题

- **全图标点校准与扩充（`app/data/markers.js` / `catalogs.js` / `i18n/{en,markers_en}.js` / `assets/icons/`）**：按 ROMFS `GoddesStatue` 校准全图 18 座女神雕像（删拉聂尔重复 `2752`，补齐沃托里村/格鲁德小镇/忘却神殿/龙头岛，`max_err=0m`）；新增「魔人像」分类（地上 `cat:250` 监视堡垒 1 + 地底 `cat:251` 迁入 6，`bargainer_statue.png`）及天空「古代石碑」分类（`cat:252` 12 座花形浮岛，`ancient_tablet.png`）。
- **布料同步修复（`app/js/save-parser.js`）**：同步接入 `IsGet.Obj_SubstituteCloth_* == 1` 永久判定，递增 `SW_VER = v1.9.4-180`。

---

## TOTKMAP V3.0.9 — 完成标记隐藏全量补齐、左侧分类精简与即时刷新修复（2026-12-11）

> **摘要（Release 正文用这几条 · TOTKmap V3.0.9）**
> - 显示设置「完成标记隐藏」补齐全部可存档同步的分类
> - 优化左侧分类及修复偶尔无法隐藏完成标记的bug

- **完成标记隐藏全量补齐（`app/index.html` / `app/css/style.css` / `app/js/app.js` / `app/data/i18n/{zh,en}.js`）**：`DEF_HIDE_TYPES` 与 `getMarkerHideType()` 扩充至全部 22 项存档可检测分类，设置卡片默认展示前 2 行常用 10 项，点击「更多分类 (12)」展开其余 12 项；修复手动点击卡片「标记完成 / 取消完成」时未判断 `SETTINGS.doneMode === 'hide'` 导致图标未即时显隐的 Bug。
- **左侧分类精简（`app/data/markers.js` / `app/data/catalogs.js` / `app/js/app.js`）**：物理移除烹饪点（`cat=228`，62 条）与升级素材（`cat=175/216`，18 条）并清零老用户残留勾选，地底「设计图石板」（`cat=190`，45 条）统一归入「收集」分组；递增 `SW_VER = v1.9.4-178`。

---

## TOTKnavi v4.0.2 — 存档同步新增 18 处滑翔伞布料、5 座神殿通关状态与 38 个四大神殿宝箱（2026-12-10）

> **摘要（Release 正文用这几条 · TOTKnavi v4.0.2）**
> - 新增 18 处滑翔伞布料背包自动扫描同步（支持单布料及卡库达+莱尼尔双布料标点），地图打开即自动勾绿
> - 新增 5 座神殿（风/火/水/雷/魂）主线通关状态自动同步
> - 同步内置最新 `explore_save_map.js`，联动支持风/火/水/雷四大神殿 38 个内部宝箱自动同步（`1,296 → 1,334`）

- **存档解析增强（`totknavi-rc/core/progress_totk.go` / `progress_totk2.go`）**：`scanPouchItems()` 同步扫描背包区 `Obj_SubstituteCloth_*` 写入 `PouchFabrics`；`buildDoneIds()` 修复 `len(target) > 10` 误判字符串 ID 问题，新增逗号分隔双布料全齐判定与 `temples` 主线 `Complete` Hash 判定，`/progress` 同步返回 `pouchFabrics`。

---

## TOTKMAP V3.0.8 — 补全四大神殿 38 个宝箱、修复 18 处滑翔伞布料与 5 座神殿存档同步（2026-12-10）

> **摘要（Release 正文用这几条 · TOTKmap V3.0.8）**
> - 补全风、火、水、雷四大神殿共 38 个内部宝箱（并入三层「宝箱」分类，`Gc/Dc/Sc` 末尾顺延编号），附精确 3D 坐标并支持存档自动勾选
> - 宝箱卡片「位置」栏清晰标出所属神殿与楼层（如 `风之神殿 · B2F`、`火之神殿 · 3F`），重叠点候选列表同步显示楼层，上下层一目了然
> - 修复 18 处滑翔伞布料标点无法随存档同步的问题，并同步接入 5 座神殿主线通关状态自动勾绿

- **四大神殿 38 个宝箱补全（`tools/add_dungeon_chests.py` / `app/data/chests_official.js` / `app/data/catalogs.js` / `app/js/app.js` / `app/data/i18n/{zh,en}.js`）**：从 ROMFS `MainField/LargeDungeon` 与 `MinusField/LargeDungeon` 提取雷之神殿 9（`Gc-871~879`）、火之神殿 13（`Dc-301~313`）、风之神殿 10（`Sc-165~174`）、水之神殿 6（`Sc-175~180`）共 38 个宝箱合入官方宝箱库（`1,296 → 1,334`），同步三层计数（`9901=857` / `9902=313` / `9903=164`）；卡片与重叠候选列表新增中英双语神殿名与楼层展示。
- **滑翔伞布料与 5 座神殿双端存档同步（`app/data/explore_save_map.js` / `app/js/save-parser.js` / `totknavi-rc/core/progress_totk.go` / `progress_totk2.go`）**：新增 `fabrics`（18 处 `Obj_SubstituteCloth_*`，支持 `2889` 双布料全齐判定）与 `temples`（5 座神殿 `SageOf*` 通关 Hash），修复前后端 `len > 10` 误吞字符串 ID 的问题并新增后端 `pouchFabrics` 扫描；递增 `SW_VER = v1.9.4-175`；「ROMFS 神殿分层地图叠层」登记至 `docs/backlog/BACKLOG.md`。

---

## TOTKMAP V3.0.7 — 任务卡片空栏隐藏与全库任务图层校准（2026-12-10）

> **摘要（Release 正文用这几条 · TOTKmap V3.0.7）**
> - 任务卡片更紧凑：无前置条件或无后续解锁时整栏隐藏，不再显示「无」占位
> - 全库 253 任务流程点体检与图层校准：修复 `#49 超高难度的死亡之山赛道！` 误归天空层、`#17 来自太古的指引` 漏天空层起点，以及 `#39 发现古代都市鼓隆提亚！？`、`#29 消失于雪山的女王` 高海拔地表点错判天空层的问题
> - 完善 `#39 发现古代都市鼓隆提亚！？` 中英文攻略指引，补齐乘矿车至南部采矿场交付的完整步骤

- **任务卡片精简（`app/js/task/task-card.js` / `docs/spec/UI-MANUAL.md`）**：`reqsHtml()` 与 `unlockHtml()` 在前置条件或后续解锁为空时直接返回空串隐藏整栏（覆盖全库 151 条无前置与 201 条无后续任务）。
- **全库任务图层与流程点校准（`tools/build_task_plan.py` / `tasks/manual/*.yaml` / `app/data/task-plan.js` / `app/data/guides/quests_guide.js`）**：`classify_3d` 在 `y >= 400` 分支优先判断 `y - g_val < 250` 归地表，消除高海拔地表流程点被 200m 天空栅格误吞（`#39`/`#29`）；补录 `Goron_MiniGame_Tutorial_03` (`[18]`) 与 `SageOfSoul` (`[20, 18, 19]`) 图层覆盖，全库 528 个流程点与任务 `layers` 达成 0 偏差；同步更新 `#39` 中英文攻略并递增 `SW_VER = v1.9.4-174`。

---

## TOTKnavi v4.0.1 — 修复 PC 版误锁相机偏移与视野掉锁卡顿、精简通用 L1 配置单与下拉切换（2026-12-10）

> **摘要（Release 正文用这几条 · TOTKnavi v4.0.1）**
> - 修复 PC 版部分玩家仅转动视角时坐标反向移动、视野扇形错乱的问题（剔除 `1.2.1`/`1.4.3` 高危相机偏移，老用户升级后自动清洗旧配置免手删）
> - 重构 PC 版相机视野追踪为「一锁终生 + 瞬态保持 + 后台异步初扫」，消除仰俯视或甩镜头触发掉锁卡顿数秒的问题
> - 精简官网与内置 L1 配置单为 2 份全系通用配置（`1.2.1` / `1.4.3`），下载配置时自动清理多余旧 `cloud-*.json`
> - 「重新定位」页 L1 配置单升级为下拉选择框（支持自动识别与手动切换），右侧收口为「下载配置」「打开目录」

- **PC 定位与 L1 配置单治本（`totknavi-rc/core/profile_pc.go` / `scan_totk.go` / `deep_scan_pc.go` / `tracker_pc_loop.go` / `app/profiles/index.json`）**：剔除 `0x4697AF8+0x98`、`0x4697B00+0x118`、`0x3A4CF60+0x98`、`0x3A4CF68+0x118` 四条相机/视角关联链，`1.2.1` 置顶 5 条实机黄金链、`1.4.3` 置顶 `0x3A4E6E0+0x50`；加载外部配置自动屏蔽旧高危链与等步长相机环形队列（`+0x50/-0x38`）；未识别版本默认回退时合并尝试内置双版链；校准反推过滤 `sead::LookAtCamera` 并将走动确认净位移提至 `12.0m`；L1 锁定日志补齐配置单名与命中链偏移。
- **相机视野减法重构（`totknavi-rc/core/camera_pc.go`）**：删除 `failStreak` 与 3 处运行时 `c.reset()`，初次 `resolveCamSlot()` 改后台 goroutine 异步扫描；锁后直读 24B `mPos`/`mAt` 算罗盘角，仰俯视或过图瞬态空指针原地 `hold` 上一帧角度，仅进程切换/退出时重置。
- **L1 配置单交互与云端清理（`totknavi-rc/profiles_l1.go` / `core/server.go` / `frontend/`）**：新增 `GET/POST /profiles` 支持下拉热切配置单；`SyncCloudProfiles()` 直写 `builtin-*.json` 并自动清理不在云端清单中的冗余旧 `cloud-*.json`；UI 收口为下拉框 + 「下载配置」「打开目录」。

---

## TOTKMAP V3.0.6 — 网页端统一三维判层与神庙入口防漂移兜底（2026-12-07）

> **摘要（Release 正文用这几条 · TOTKmap V3.0.6）**
> - 将天空/地上/地底判层权收回网页端，修复独立版导航连在线地图时在初始空岛（如 2299m 高空）仍误判为地上不自动切天空的问题
> - 修正 `calcClientLayer` 空岛多边形坐标轴序，并接入 250m 最近 3D 标点裁决与 750m 高空兜底（全图 1465 个 3D 标点回测高海拔地表/地底 0 误判、天空 99.6% 准确）
> - 新增网页端神庙入口防漂移兜底（直接复用内存 152 座神庙与 15 座鸟望台坐标），不依赖导航目录 `data/` 文件
> - 克洛格运送与挑战连线新增沿线方向箭头，清晰标示起点到终点方向

- **`app/js/live.js`**：收到有效 `(gx, gy, gz)` 时统一走前端 `calcClientLayer()` 判层，修正 `inClientSkyPoly(wz, wx)` 轴序写反的历史隐患并补齐 `250m` 3D 标点优先级与 `≥750m` 高空兜底；新增 `applyClientShrineHold()` 前端神庙入口冻结/解冻逻辑，与后端 `source === 'shrine'` 兼容互斥。
- **`app/js/totk-map-engine.js` + `app/js/korok-layer.js`**：Canvas 折线绘制新增 `arrow: true` 自适应方向箭头（按屏幕像素间距排布并避让两端图标），为双克洛格运输线与单克洛格追光/花朵/树桩挑战线统一开启方向箭头。

---

## TOTKMAP V3.0.5 — 自动切层临时查看恢复、导航自动关闭修复及宝箱卡片与收集模式收口（2026-12-07）

> **摘要（Release 正文用这几条 · TOTKmap V3.0.5）**
> - 优化自动切层：手动切换图层改为临时查看，角色在游戏内移动（≥2.5m）或跨层后自动恢复跟随切层，彻底解决手动切层后跳洞/上天不再自动切层的问题
> - 修复结束导航时的残留报错，恢复单点导航到达完成自动关闭、手动标记完成自动收卡与停止导航清线
> - 统一宝箱卡片打开/刷新入口，修复存档同步或导航操作后宝箱卡片变「未知分类」与坐标错位；补齐大世界宝箱连续收集，并将动态就近切换调整为 25m 防抖 + 30m 贴近防抢切

- **自动切层重构（`app/js/live.js`）**：取消手动切层长期硬锁定，未定位/已关自动切层/点回本层均不写锁；手动切看别层时记录当前位置，角色 3D 位移 `≥2.5m` 或跨层即刻恢复自动切层；`renderLayer()` 始终返回玩家真实所在层 `pos.layer`。
- **导航关闭与宝箱卡片收口（`app/js/live.js` / `app/js/app.js` / `app/js/explore-auto.js`）**：修复 `clearNav()` 调用已删除函数 `drawGuide()` 导致的异常中断；收口 `refreshOpenCard` / `showCard` / `showCardById` / 按钮重绘 / 语言切换统一识别 `TOTK_CHESTS_OFFICIAL` 走 `openChestDetail`；`explore-auto.js` 接入三层大世界宝箱候选池，`SWITCH_HYST` 提至 `25m` 并新增 `NEAR_LOCK = 30m`。

---

## TOTKnavi v4.0.0 — 全平台三线合一、原生无边框小地图浮窗、文件级增量更新与网络体验加固（2026-12-07）

> **摘要（Release 正文用这几条 · TOTKnavi v4.0.0）**
> - 全平台三线合一：自动识别 TotK-PC（内置 1.2.1/1.4.3 配置）、Ryujinx 与 Eden，全新双模式界面支持 4 套主题与界面缩放
> - 新增游戏内原生无边框小地图浮窗（方/圆切换、热键显隐、鼠标穿透、不透明度）与主浏览器显示分类实时同步
> - 新增文件级在线增量更新引擎与 MOD 存档结构自适配，定位与打开地图统一支持「优先本地 / 在线」地图源
> - 修复 `/pos` 死锁并优化手机镜像：自动过滤 Clash TUN / 虚拟网卡、切热点自动刷新地址、修复更新弹窗溢出

- **全平台统一架构**：合并 PC 重编译版与 Ryujinx / Eden 模拟器版为单一安装包，启动零动作按需拉起定位与存档；PC 版按 `progress.sav` 自动匹配内置 1.2.1 / 1.4.3 配置单，支持 MOD 存档只读结构自适配与背包防具同步。
- **游戏内原生无边框小地图浮窗**：复用原生 `WS_POPUP` + WebView2 零白边窗口，支持方形/圆形切换、客户区原地锁定、全局热键（F8/F9/Alt+M）不抢焦点显隐、鼠标穿透与不透明度调节；新增 `/ui-prefs` 接口实时同步主浏览器探索分类、任务、材料与隐藏开关。
- **网络、诊断与界面加固**：`core/main.go` 与 `diagnostics.go` 跳过 Clash TUN（`198.18.0.0/15`）、CGNAT（`100.64.0.0/10`）及常见虚拟网卡并优先选取真实 WLAN/以太网 IPv4，`/pos` 内每 20s 懒刷新 `lanURL`；回环自检显式绕过系统代理、上报补齐 `game/edition/emulator` 顶层字段；更新公告弹窗 `.ver-ul` 补齐内部滚动防溢出，反馈按钮新增 15s 冷却提示；同步更新包内 `README.txt` 与 `TROUBLESHOOTING.md`。

---

## TOTKMAP V3.0.4 — 大世界宝箱分类与解法提示、卡片规范重构及宝箱↔装备双向联动（2026-12-06）

> **摘要（Release 正文用这几条 · TOTKmap V3.0.4）**
> - 从官方 ROMFS 提取 412 个特殊宝箱的获取类型与解法提示（含狗狗宝箱、任务/主线触发、战斗解锁、埋地/冰封/藤蔓/淤泥/沙堆障碍及 3 处易错过提醒）
> - 规范重构宝箱详情卡片：去除重复描述与 GUID 噪音，位置行清晰区分「露天可见」与「洞窟 / 水井内」
> - 清理 5 条误绑/孤儿映射并将 193 个宝箱装备标点坐标对齐至官方宝箱位置，支持宝箱 ↔ 装备卡片双向跳转与完成态双向同步

- 新增可复现提取脚本 `tools/build_chest_trigger.py` 与前端轻量查表 `app/data/chest_trigger.js`（22.1 KB），按四类规范（狗狗 6 / 任务剧情 32 / 战斗解锁 180 / 埋藏障碍 194）覆盖 412 个特殊宝箱并全量接入中英文 i18n。
- 清理 `explore_save_map.js` 中 1 条孤儿及 4 条海拉鲁城堡红月地面刷新腐朽武器误绑，将剩余 193 对宝箱装备标点坐标对齐至 ROMFS 精确 3D 坐标（`maxDist = 0m`）；`app.js` 新增双向完成态联动与极简双向跳转（`防具/装备 ↗` ↔ `宝箱 ↗`）。

---

> 更早版本记录已按日期无损归档至 [docs/changelog/CHANGELOG-2026-11-26至12-06.md](docs/changelog/CHANGELOG-2026-11-26至12-06.md)（`V2.9.2` ~ `V3.0.3` / `TOTKnavi v4.0.0-rc1` ~ `v4.0.0-rc3`）、[docs/changelog/CHANGELOG-2026-11-20至24.md](docs/changelog/CHANGELOG-2026-11-20至24.md)（`V2.8.7` ~ `V2.9.1` / `TOTKNavi v3.3.3` ~ `v3.3.4`）、[docs/changelog/CHANGELOG-2026-11-19.md](docs/changelog/CHANGELOG-2026-11-19.md)（`V2.8.5` ~ `V2.8.6`）与 [docs/changelog/CHANGELOG-2026-09至11-11.md](docs/changelog/CHANGELOG-2026-09至11-11.md)（`V1.7.0` ~ `V2.8.3` / `TOTKNavi v1.0.0` ~ `v3.1.2`）。
