// platform_totkpc.go — TotK-Recomp（PC 静态重编译版）平台驱动。
//
// 与模拟器版的根本差异（2026-10-31 实机确认）：
//   - 没有模拟器进程，游戏本体 = totk.exe 自己（PID 直接就是游戏）
//   - 主模块（Switch 的 main NSO）被 **静态翻译** 成 x86-64 并加载在
//     **固定地址 0x7000000000**（Recomp 硬编码，不走 ASLR），日志原文：
//     `loaded main at 0x7000000000 size 0x472b000: 510904 relocations, 675 imports`
//   - 段布局**被重排**（原版主模块约 100MB → 实测只映射 71MB），所以
//     Switch 侧的模块内偏移（0x53C9534 / 0x46704C8 …）**全部作废**，
//     必须靠结构特征重新扫描，不能平移。
//   - totk.exe 自身的 .data 段（虚拟 46MB）是活跃全局区，受 ASLR 影响，
//     基址每次启动都变 → 任何绝对地址都不能持久化，只能存"相对模块基址的偏移"。
//
// 因此本驱动提供两件事：
//   1. 进程/内存块枚举（Platform 接口）
//   2. 主模块基址定位 + 锚点校验（MainBase），供"地址持久化"换算用
//
// 存档：`<游戏目录>\profile\save\<账号hash>\slot_XX\progress.sav`，
// 格式与 Switch 版 v1.2.x **完全一致**（magic 0x01020304），可复用老解析器。

package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

// ---- 固定常量（Recomp 侧）----

const (
	// totkPCMainBase 主模块（guest main NSO）宿主加载基址。Recomp 硬编码，
	// 不随 ASLR 变化——这是 PC 版相对模拟器最大的优势：一次定位，永久有效。
	totkPCMainBase = uintptr(0x7000000000)

	// totkNS2EGuestBase / totkNS2EMainBase Longshot（TotK NS2E）虚拟地址空间与 main 镜像基址。
	// Longshot 将 guest 地址空间整体映射到 0x100000000000，main NSO 镜像位于 +0x80000000（无 MOD0 头）。
	totkNS2EGuestBase = uintptr(0x100000000000)
	totkNS2EMainBase  = uintptr(0x100080000000)

	// totkPCProcName 游戏进程名（全小写比较）。totk_xlate.exe 是构建期工具，
	// 运行时不存在；仍要显式排除，避免构建时误连。
	totkPCProcName = "totk.exe"

	// totkNS2EProcName Longshot（TotK Switch 2 Edition PC 版）游戏本体进程名。
	totkNS2EProcName = "longshot-game.exe"
)

// isTotkNS2EMainBase 判断 mainBase 是否位于 Longshot / NS2E guest 地址空间内。
func isTotkNS2EMainBase(mainBase uintptr) bool {
	return mainBase >= totkNS2EGuestBase && mainBase < totkNS2EGuestBase+0x8000000000
}

// totkPCMainOffsetForBase 返回 guest 指针转宿主 VA 时需叠加的基址偏移：
// TotK-Recomp / TOTK Unbound 为 0；TotK-NS2E（Longshot）为 0x100000000000。
func totkPCMainOffsetForBase(mainBase uintptr) uintptr {
	if isTotkNS2EMainBase(mainBase) {
		return totkNS2EGuestBase
	}
	return 0
}

// mainAnchor 主模块镜像开头的 12 字节（NSO module header 前段，含 "MOD0" 魔数）。
// 用于确认 0x7000000000 处确实是主模块而不是别的映射（换 Recomp 版本时要靠它兜底）。
var mainAnchor = [12]byte{0x00, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 'M', 'O', 'D', '0'}

type totkpcPlatform struct {
	h   uintptr
	pid uint32

	mu          sync.Mutex
	mainBase    uintptr // 校验通过的主模块基址（0 = 未确认）
	mainChecked bool    // 是否已完成过自适应探测（防止未命中时重复全盘扫描）
	exeBase     uintptr // totk.exe 加载基址（ASLR，每次启动变）
	exeSize     uintptr
	deniedPid   uint32  // 已提示过权限不足的 PID，避免刷屏
}

// 注：totkpc 不再走 registerPlatform（那是模拟器 probeList）；改由 keys_totkpc.go 作为第三把钥匙注册。

func (p *totkpcPlatform) Name() string       { return "TotK-PC" }
func (p *totkpcPlatform) Handle() uintptr    { return p.h }
func (p *totkpcPlatform) PID() uint32        { return p.pid }
func (p *totkpcPlatform) LittleEndian() bool { return true }
func (p *totkpcPlatform) IsAlive() bool      { return p.h != 0 && isProcessAlive(p.h) }

// Attach 附加到游戏进程。进程退出后句柄失效时自动重开。
func (p *totkpcPlatform) Attach() bool {
	pid, procName := totkPCFindTarget()
	if pid == 0 {
		if p.h != 0 {
			closeHandle(p.h)
		}
		p.h, p.pid = 0, 0
		return false
	}
	if pid == p.pid && p.h != 0 && hLive(p.h) {
		return true
	}
	if p.h != 0 {
		closeHandle(p.h)
	}
	h, err := openProcess(pid)
	if err != nil || h == 0 {
		if p.deniedPid != pid {
			p.deniedPid = pid
			logEvent("  [ERR] 检测到进程 %s (pid=%d) 但无权读取内存 —— 请右键以【管理员身份】重新运行本程序。", procName, pid)
		}
		p.h, p.pid = 0, 0
		return false
	}
	p.deniedPid = 0
	p.h, p.pid = h, pid

	// 附加后立即解析模块基址（一次，后面复用）
	p.mu.Lock()
	p.mainBase = 0
	p.mainChecked = false
	p.exeBase, p.exeSize = totkPCExeModule(pid)
	exeSz := p.exeSize
	p.mu.Unlock()
	if rv, gv := detectGameVersions(pid, h); rv != "" || gv != "" {
		setDetectedVersions(rv, gv)
	}
	selectActiveProfile(exeSz)
	return true
}

// MainBase 返回已校验的主模块基址；未确认返回 0。
// 采用三级自适应探测机制（单次执行带强缓存，绝对不重复枚举）：
//   1. 优先校验默认基址 0x7000000000（宽松校验：头 64 字节含 MOD0 魔数）；
//   2. 动态扫描分配区 AllocationBase（0.01s，按块首地址找 MOD0，不限单段大小）；
//   3. 从游戏目录 logs/totk.log 辅助匹配 "loaded main at 0x..."。
func (p *totkpcPlatform) MainBase() uintptr {
	p.mu.Lock()
	if p.mainChecked && p.mainBase != 0 {
		res := p.mainBase
		p.mu.Unlock()
		return res
	}
	p.mu.Unlock()

	if p.h == 0 {
		return 0
	}

	var foundBase uintptr

	// 1. 优先校验默认基址 0x7000000000（校验头 64 字节含 MOD0 魔数，避免误判后跳过 totk.log 自适应）
	if buf := readMem(p.h, totkPCMainBase, 64); len(buf) >= 16 && bytes.Contains(buf, []byte("MOD0")) {
		foundBase = totkPCMainBase
	}

	// 2. 备选：从游戏目录 logs/totk.log 容错匹配 "loaded main at 0x..."
	if foundBase == 0 {
		if exePath := totkPCProcessPath(p.h); exePath != "" {
			for _, logName := range []string{"totk.log", "totk.1.log"} {
				logPath := filepath.Join(filepath.Dir(exePath), "logs", logName)
				if data, err := os.ReadFile(logPath); err == nil {
					re := regexp.MustCompile(`loaded\s+main\s+at\s+(0x[0-9a-fA-F]+)`)
					if m := re.FindSubmatch(data); len(m) > 1 {
						if parsed, err := strconv.ParseUint(string(m[1]), 0, 64); err == nil && parsed != 0 {
							base := uintptr(parsed)
							if buf := readMem(p.h, base, 16); len(buf) >= 8 {
								foundBase = base
								break
							}
						}
					}
				}
			}
		}
	}

	// 3. Longshot / TotK NS2E：guest 空间在 0x100000000000，main 镜像位于 0x100080000000（无 MOD0 头）。
	if foundBase == 0 {
		if buf := readMem(p.h, totkNS2EMainBase, 64); len(buf) >= 12 {
			for _, b := range buf {
				if b != 0 {
					foundBase = totkNS2EMainBase
					break
				}
			}
		}
	}

	// 4. 兜底：TOTK Unbound / 1.4.3 等构建在 0x7000000000 开头不含 MOD0，且 totk.log 可能为空。
	//    与 keys_totkpc.go Probe() 口径对齐：默认基址可读且非全零即认定为主模块基址。
	if foundBase == 0 {
		if buf := readMem(p.h, totkPCMainBase, 64); len(buf) >= 12 {
			for _, b := range buf {
				if b != 0 {
					foundBase = totkPCMainBase
					break
				}
			}
		}
	}

	p.mu.Lock()
	p.mainBase = foundBase
	if foundBase != 0 {
		p.mainChecked = true
	}
	p.mu.Unlock()

	return foundBase
}

// ExeBase 返回 totk.exe 加载基址与镜像大小（ASLR 后实际值）。
func (p *totkpcPlatform) ExeBase() (uintptr, uintptr) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.exeBase, p.exeSize
}

// ---- 进程识别 ----

// totkPCFindTarget 按优先级查找目标游戏进程：
//  1. 环境变量 TOTK_PC_PROCESS（支持精确 exe 名或数字 PID）
//  2. 精确匹配 totk.exe
//  3. 模糊匹配含 totk / tears / zelda 的进程（排除 totknavi* / totk_xlate* / xnavi*）
func totkPCFindTarget() (uint32, string) {
	snap, _, _ := procCreateToolhelp32Snapshot.Call(th32csSnapprocess, 0)
	if snap == 0 || snap == uintptr(^uintptr(0)) {
		return 0, ""
	}
	defer closeHandle(snap)

	custom := strings.TrimSpace(strings.ToLower(os.Getenv("TOTK_PC_PROCESS")))
	var customPid uint32
	if custom != "" {
		if v, err := strconv.ParseUint(custom, 10, 32); err == nil && v > 0 {
			customPid = uint32(v)
		}
	}

	selfPid := uint32(os.Getpid())
	var exactPid, fuzzyPid uint32
	var exactName, fuzzyName string

	var e ProcessEntry32W
	e.Size = uint32(unsafe.Sizeof(e))
	r, _, _ := procProcess32FirstW.Call(snap, uintptr(unsafe.Pointer(&e)))
	for r != 0 {
		if e.ProcessID != selfPid && e.ProcessID != 0 {
			rawName := utf16ToString(e.ExeFile[:])
			name := strings.ToLower(rawName)
			if custom != "" {
				if (customPid != 0 && e.ProcessID == customPid) || (customPid == 0 && name == custom) {
					return e.ProcessID, rawName
				}
			} else {
				if name == totkPCProcName || name == totkNS2EProcName {
					exactPid, exactName = e.ProcessID, rawName
					break
				}
				if fuzzyPid == 0 &&
					!strings.Contains(name, "navi") &&
					!strings.Contains(name, "xlate") &&
					!strings.Contains(name, "ns2e") &&
					(strings.Contains(name, "totk") || strings.Contains(name, "tears") || strings.Contains(name, "zelda")) {
					fuzzyPid, fuzzyName = e.ProcessID, rawName
				}
			}
		}
		r, _, _ = procProcess32NextW.Call(snap, uintptr(unsafe.Pointer(&e)))
	}
	if custom != "" {
		return 0, ""
	}
	if exactPid != 0 {
		return exactPid, exactName
	}
	return fuzzyPid, fuzzyName
}

// totkPCFindPid 兼容旧调用，返回目标进程 PID。
func totkPCFindPid() uint32 {
	pid, _ := totkPCFindTarget()
	return pid
}

// procQueryFullProcessImageNameW 已在 platform_eden.go 声明。

func totkPCProcessPath(h uintptr) string {
	if h == 0 {
		return ""
	}
	buf := make([]uint16, 1024)
	size := uint32(len(buf))
	r, _, _ := procQueryFullProcessImageNameW.Call(h, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&size)))
	if r == 0 || size == 0 {
		return ""
	}
	return string(utf16.Decode(buf[:size]))
}

var (
	modNtdllPC                      = syscall.NewLazyDLL("ntdll.dll")
	procNtQueryInformationProcessPC = modNtdllPC.NewProc("NtQueryInformationProcess")
)

type processBasicInformationPC struct {
	ExitStatus                   uintptr
	PebBaseAddress               uintptr
	AffinityMask                 uintptr
	BasePriority                 uintptr
	UniqueProcessId              uintptr
	InheritedFromUniqueProcessId uintptr
}

// totkPCProcessCommandLine 通过 NtQueryInformationProcess 读取目标进程 PEB 中的 CommandLine（windows/amd64）。
func totkPCProcessCommandLine(h uintptr) string {
	if h == 0 {
		return ""
	}
	var pbi processBasicInformationPC
	var retLen uint32
	status, _, _ := procNtQueryInformationProcessPC.Call(
		h,
		0, // ProcessBasicInformation
		uintptr(unsafe.Pointer(&pbi)),
		unsafe.Sizeof(pbi),
		uintptr(unsafe.Pointer(&retLen)),
	)
	if status != 0 || pbi.PebBaseAddress == 0 {
		return ""
	}
	// x64 PEB + 0x20 -> RTL_USER_PROCESS_PARAMETERS*
	ppBuf := readMem(h, pbi.PebBaseAddress+0x20, 8)
	if len(ppBuf) < 8 {
		return ""
	}
	ppAddr := uintptr(binary.LittleEndian.Uint64(ppBuf))
	if ppAddr == 0 {
		return ""
	}
	// x64 RTL_USER_PROCESS_PARAMETERS + 0x70 -> UNICODE_STRING CommandLine (Length uint16, Max uint16, pad 4, Buffer uint64)
	usBuf := readMem(h, ppAddr+0x70, 16)
	if len(usBuf) < 16 {
		return ""
	}
	byteLen := int(binary.LittleEndian.Uint16(usBuf[0:2]))
	cmdAddr := uintptr(binary.LittleEndian.Uint64(usBuf[8:16]))
	if byteLen <= 0 || byteLen > 32768 || byteLen%2 != 0 || cmdAddr == 0 {
		return ""
	}
	raw := readMem(h, cmdAddr, byteLen)
	if len(raw) < byteLen {
		return ""
	}
	u16 := make([]uint16, byteLen/2)
	for i := range u16 {
		u16[i] = binary.LittleEndian.Uint16(raw[i*2 : i*2+2])
	}
	return string(utf16.Decode(u16))
}

// splitWinCommandLine 按 Windows 参数规则拆分命令行（支持双引号与 \" 转义）。
func splitWinCommandLine(cmd string) []string {
	var args []string
	var cur strings.Builder
	inQuote := false
	hasToken := false
	i := 0
	for i < len(cmd) {
		c := cmd[i]
		if c == ' ' || c == '\t' || c == '\r' || c == '\n' {
			if inQuote {
				cur.WriteByte(c)
			} else if hasToken {
				args = append(args, cur.String())
				cur.Reset()
				hasToken = false
			}
			i++
			continue
		}
		if c == '\\' {
			bsCount := 0
			for i < len(cmd) && cmd[i] == '\\' {
				bsCount++
				i++
			}
			if i < len(cmd) && cmd[i] == '"' {
				for j := 0; j < bsCount/2; j++ {
					cur.WriteByte('\\')
				}
				if bsCount%2 == 1 {
					cur.WriteByte('"')
				} else {
					inQuote = !inQuote
				}
				hasToken = true
				i++
			} else {
				for j := 0; j < bsCount; j++ {
					cur.WriteByte('\\')
				}
				hasToken = true
			}
			continue
		}
		if c == '"' {
			inQuote = !inQuote
			hasToken = true
			i++
			continue
		}
		cur.WriteByte(c)
		hasToken = true
		i++
	}
	if hasToken {
		args = append(args, cur.String())
	}
	return args
}

// parseTotkProfileArg 从游戏启动命令行提取 --profile 参数路径（支持 --profile <dir> 与 --profile=<dir>）。
func parseTotkProfileArg(cmdLine string) string {
	args := splitWinCommandLine(cmdLine)
	for i := 0; i < len(args); i++ {
		a := strings.TrimSpace(args[i])
		low := strings.ToLower(a)
		if low == "--profile" && i+1 < len(args) {
			return strings.TrimSpace(args[i+1])
		}
		if strings.HasPrefix(low, "--profile=") {
			return strings.TrimSpace(a[len("--profile="):])
		}
	}
	return ""
}

// totkPCProcessSaveRoots 根据运行中进程推导存档根候选：
// 若命令行带 --profile <dir>，仅返回该 profile 下的 save-tx\work 与 save（不混入 exe 同目录旧默认档）；
// 否则按 exe 同目录 profile\save-tx\work、profile\save、save 顺序返回。
func totkPCProcessSaveRoots(h uintptr, exePath string) []string {
	dir := ""
	if exePath != "" {
		dir = filepath.Dir(exePath)
	}
	if profileDir := parseTotkProfileArg(totkPCProcessCommandLine(h)); profileDir != "" {
		if !filepath.IsAbs(profileDir) && dir != "" {
			profileDir = filepath.Join(dir, profileDir)
		}
		profileDir = filepath.Clean(profileDir)
		return []string{
			filepath.Join(profileDir, "save-tx", "work"),
			filepath.Join(profileDir, "save"),
		}
	}
	if dir == "" {
		return nil
	}
	roots := []string{
		filepath.Join(dir, "profile", "save-tx", "work"),
		filepath.Join(dir, "profile", "save"),
		filepath.Join(dir, "profile", "saves", "save-work"),
		filepath.Join(dir, "profile", "saves", "save"),
		filepath.Join(dir, "save"),
	}
	// Longshot / TotK NS2E 默认目录：<root>\builds\<name>\longshot-game.exe -> <root>\profile\saves\{save-work,save}
	if strings.EqualFold(filepath.Base(exePath), totkNS2EProcName) {
		parent := filepath.Dir(dir)
		if strings.EqualFold(filepath.Base(parent), "builds") {
			nsRoot := filepath.Dir(parent)
			roots = append([]string{
				filepath.Join(nsRoot, "profile", "saves", "save-work"),
				filepath.Join(nsRoot, "profile", "saves", "save"),
			}, roots...)
		}
	}
	return roots
}

// ---- totk.exe 模块定位（ASLR 后基址）----

var (
	procModule32FirstW = kernel32.NewProc("Module32FirstW")
	procModule32NextW  = kernel32.NewProc("Module32NextW")
)

const (
	th32csSnapModule   = 0x00000008
	th32csSnapModule32 = 0x00000010
)

// ModuleEntry32W 与 Windows MODULEENTRY32W 布局一致（x64 = 1080 字节）。
type ModuleEntry32W struct {
	Size         uint32
	ModuleID     uint32
	ProcessID    uint32
	GlblcntUsage uint32
	ProccntUsage uint32
	ModBaseAddr  uintptr
	ModBaseSize  uint32
	HModule      uintptr
	SzModule     [256]uint16
	SzExePath    [260]uint16
}

func init() {
	if unsafe.Sizeof(ModuleEntry32W{}) != 1080 {
		panic("ModuleEntry32W size mismatch")
	}
}

// totkPCExeModule 取 totk.exe 自身模块基址/大小（ASLR 后）。失败返回 0。
// 注意：CreateToolhelp32Snapshot 的第二个参数是 **PID**，不是进程句柄
// （2026-10-31 踩坑：传句柄时调用直接失败，返回 0，导致 exe 数据段没被识别为高可疑区）。
func totkPCExeModule(pid uint32) (base uintptr, size uintptr) {
	if pid == 0 {
		return 0, 0
	}
	snap, _, _ := procCreateToolhelp32Snapshot.Call(th32csSnapModule|th32csSnapModule32, uintptr(pid))
	if snap == 0 || snap == uintptr(^uintptr(0)) {
		return 0, 0
	}
	defer closeHandle(snap)
	var me ModuleEntry32W
	me.Size = uint32(unsafe.Sizeof(me))
	r, _, _ := procModule32FirstW.Call(snap, uintptr(unsafe.Pointer(&me)))
	if r == 0 {
		return 0, 0
	}
	// 首个模块即主 exe
	return me.ModBaseAddr, uintptr(me.ModBaseSize)
}

// ---- 内存块枚举 ----

// ---- 扫描范围常量（对齐 totknavi 的 edenHeapBlocks：只扫"游戏数据区"，不扫全进程）----
//
// Eden 版靠 edenHeapBlocks 把 24GB 收口到 1.7GB。PC 版同理：
// 实测玩家槽只会落在下面三段（空岛/地表两次验证），其余 8.7GB 是纹理、GPU 缓冲、
// 着色器缓存——扫了纯属浪费。收敛后单次扫描约 0.7 秒。
const (
	totkPCScanMainLo = uintptr(0x7000000000) // 主模块镜像（guest main NSO 静态翻译后所在）
	totkPCScanMainHi = uintptr(0x7100000000) // +256MB 窗口（镜像仅 71MB，留裕量）
	totkPCScanHeapLo = uintptr(0x100000000)  // 主堆起点（私有分配）
	totkPCScanHeapHi = uintptr(0x180000000)  // 主堆上限（实测 1GB 已提交）
)

// Blocks 返回"游戏数据区"内存块（主模块 + exe 可写段 + 主堆），≥minMB。
//
// 与模拟器版的语义对齐：不返回全进程内存，只返回可能含 Actor 对象的区域。
func (p *totkpcPlatform) Blocks(minMB float64) []MemBlock {
	if p.h == 0 {
		return nil
	}
	minSize := uintptr(minMB * 1048576.0)
	const floor = uintptr(64 * 1024)
	if minSize < floor {
		minSize = floor
	}
	exeBase, exeSize := p.ExeBase()
	mb := p.MainBase() // 必须在循环外部单次获取，严禁在迭代中重复调用！
	heapRanges := activeHeapRanges()

	const limit = uintptr(0x7FFFFFFFFFFF)
	var out []MemBlock
	addr := uintptr(0)
	for addr < limit {
		var mbi MemoryBasicInformation
		if virtualQueryEx(p.h, addr, &mbi) == 0 {
			break
		}
		base, size := mbi.BaseAddress, mbi.RegionSize
		if mbi.State == memCommit && size >= minSize {
			prot := mbi.Protect
			readable := prot&0x01 == 0 && prot&pageGuard == 0
			writable := prot&0xCC != 0
			if readable {
				inMain := false
				if mb != 0 {
					inMain = base >= mb && base < mb+0x10000000
				} else {
					inMain = base >= totkPCScanMainLo && base < totkPCScanMainHi
				}
				inHeap := false
				if writable {
					for _, hr := range heapRanges {
						if base >= hr[0] && base < hr[1] {
							inHeap = true
							break
						}
					}
				}
				inExe := writable && exeBase != 0 && base >= exeBase && base < exeBase+exeSize
				if inMain || inHeap || inExe {
					out = append(out, MemBlock{Base: base, Size: size, Writable: writable})
				}
			}
		}
		nxt := base + size
		if nxt > addr {
			addr = nxt
		} else {
			addr += 0x1000
		}
	}
	return out
}

// LargestBlock 返回最大可读块（诊断用）。
func (p *totkpcPlatform) LargestBlock(minMB float64) (uintptr, uintptr) {
	var bb, bs uintptr
	for _, b := range p.Blocks(minMB) {
		if b.Size > bs {
			bb, bs = b.Base, b.Size
		}
	}
	return bb, bs
}

// ---- 存档根 ----

// SaveRoots PC 版存档根候选。
//
// 布局：<游戏目录>\profile\save\<账号hash>\slot_XX\progress.sav
// 关键差异：目录名是 32 位账号 hash，**没有 Switch 的标题 ID 层**
// （所以 totknavi 里 edenFindTotkSaveFiles 的标题 ID 过滤在这里会全杀，
//
//	必须走"无标题 ID 布局放行"分支）。
func (p *totkpcPlatform) SaveRoots() []string {
	var out []string
	seen := map[string]bool{}
	add := func(s string) {
		s = strings.TrimSpace(s)
		if s == "" {
			return
		}
		clean := filepath.Clean(s)
		k := strings.ToLower(clean)
		if seen[k] {
			return
		}
		if fi, err := os.Stat(clean); err == nil && fi.IsDir() {
			seen[k] = true
			out = append(out, clean)
		}
	}
	// ① 手动覆盖与环境变量第一优先（与 Eden / Ryujinx 一致）
	add(getTotkPCSaveDirOverride())
	add(os.Getenv("TOTK_PC_SAVE_DIR"))
	// ② 进程路径推导（优先解析 --profile 启动参数，其次 exe 同目录）
	if p.h != 0 {
		if exe := totkPCProcessPath(p.h); exe != "" {
			for _, sub := range totkPCProcessSaveRoots(p.h, exe) {
				add(sub)
			}
		}
	}
	// ③ 常见盘符兜底（GUI 先起、游戏未启动时用）
	for _, drive := range []string{"C:\\", "D:\\", "E:\\", "F:\\", "G:\\", "H:\\", "I:\\", "J:\\", "K:\\", "L:\\"} {
		for _, sub := range []string{
			filepath.Join(drive, "TOTKNS2E", "profile", "saves", "save-work"),
			filepath.Join(drive, "TOTKNS2E", "profile", "saves", "save"),
			filepath.Join(drive, "TOTKPC", "profile", "save"),
			filepath.Join(drive, "TotKPC", "profile", "save"),
			filepath.Join(drive, "TOTKUnbound", "game", "profile", "save-tx", "work"),
			filepath.Join(drive, "TOTKUnbound", "game", "profile", "save"),
			filepath.Join(drive, "TOTK-Unbound", "game", "profile", "save-tx", "work"),
			filepath.Join(drive, "TOTK-Unbound", "game", "profile", "save"),
			filepath.Join(drive, "TOTK", "profile", "save"),
			filepath.Join(drive, "totk", "profile", "save"),
		} {
			add(sub)
		}
	}
	return out
}

// describe 诊断输出。
func (p *totkpcPlatform) describe() string {
	mb := p.MainBase()
	eb, es := p.ExeBase()
	return fmt.Sprintf("pid=%d main=0x%X exe=0x%X(+0x%X)", p.pid, mb, eb, es)
}

// parseTotkInstallJSON 解析 totk-install.json 中的 release 与 version 字段。
func parseTotkInstallJSON(data []byte, isUnbound bool) (recompVer, gameVer string) {
	var meta struct {
		Release string `json:"release"`
		Version string `json:"version"`
	}
	if err := json.Unmarshal(data, &meta); err != nil {
		return "", ""
	}
	gameVer = strings.TrimSpace(meta.Version)
	rel := strings.TrimSpace(meta.Release)
	if isUnbound {
		if rel != "" {
			recompVer = "TOTK Unbound " + rel
		} else {
			recompVer = "TOTK Unbound"
		}
	} else if rel != "" {
		recompVer = "TotK-Recomp " + rel
	}
	return recompVer, gameVer
}

// readTotkInstallMeta 从游戏目录读取 totk-install.json（并检测上层 recomplauncher.json 以识别 TOTK Unbound）。
func readTotkInstallMeta(exeDir string) (recompVer, gameVer string) {
	installPath := filepath.Join(exeDir, "totk-install.json")
	data, err := os.ReadFile(installPath)
	if err != nil {
		return "", ""
	}
	isUnbound := strings.Contains(strings.ToLower(exeDir), "unbound")
	if !isUnbound {
		launcherPath := filepath.Join(filepath.Dir(exeDir), "recomplauncher.json")
		if lb, err := os.ReadFile(launcherPath); err == nil {
			var lm struct {
				Name string `json:"name"`
			}
			if json.Unmarshal(lb, &lm) == nil && strings.Contains(strings.ToLower(lm.Name), "unbound") {
				isUnbound = true
			}
		}
	}
	return parseTotkInstallJSON(data, isUnbound)
}

// readLongshotBuildMeta 从 Longshot / TotK NS2E 构建目录读取 longshot_build.json 提取版本信息。
func readLongshotBuildMeta(exeDir string) (recompVer, gameVer string) {
	data, err := os.ReadFile(filepath.Join(exeDir, "longshot_build.json"))
	if err != nil {
		return "", ""
	}
	var meta struct {
		Builder string `json:"builder"`
		Game    struct {
			Nup string `json:"nup"`
		} `json:"game"`
	}
	if err := json.Unmarshal(data, &meta); err != nil {
		return "", ""
	}
	b := strings.TrimSpace(meta.Builder)
	if b != "" {
		recompVer = "TotK-NS2E (Longshot " + b + ")"
	} else {
		recompVer = "TotK-NS2E (Longshot)"
	}
	reVer := regexp.MustCompile(`(?:^|[^0-9])(1\.\d\.\d)(?:[^0-9]|$)`)
	if m := reVer.FindStringSubmatch(meta.Game.Nup); len(m) > 1 {
		gameVer = m[1]
	}
	return recompVer, gameVer
}

// detectGameVersions 尝试从游戏窗口标题、totk-install.json、longshot_build.json 或 logs/totk.log 提取 PC 编译版本与游戏版本。
func detectGameVersions(pid uint32, h uintptr) (recompVer, gameVer string) {
	reRecomp := regexp.MustCompile(`(?i)(totk[\s\-_]*(?:recomp|unbound|ns2e)(?:\s+v?\d+\.\d+(?:\.\d+)?(?:[\-+][0-9a-zA-Z.\-]+)?)?)`)
	reGameVer := regexp.MustCompile(`(?i)\b(1\.\d\.\d)\b`)

	if title := getProcessWindowTitle(pid); title != "" {
		if m := reRecomp.FindStringSubmatch(title); len(m) > 1 {
			recompVer = strings.TrimSpace(m[1])
		}
		if m := reGameVer.FindStringSubmatch(title); len(m) > 1 {
			gameVer = m[1]
		}
	}

	if (recompVer == "" || gameVer == "") && h != 0 {
		if exePath := totkPCProcessPath(h); exePath != "" {
			exeDir := filepath.Dir(exePath)
			// 优先读取 Longshot / TotK NS2E 构建元数据
			if rv, gv := readLongshotBuildMeta(exeDir); rv != "" || gv != "" {
				recompVer = rv
				if gameVer == "" {
					gameVer = gv
				}
				if recompVer != "" && gameVer != "" {
					return recompVer, gameVer
				}
			}
			// 优先读取结构化的 totk-install.json（TOTK Unbound / 新版 Recomp 均生成）
			if rv, gv := readTotkInstallMeta(exeDir); rv != "" || gv != "" {
				if recompVer == "" {
					recompVer = rv
				}
				if gameVer == "" {
					gameVer = gv
				}
			}
			if recompVer != "" && gameVer != "" {
				return recompVer, gameVer
			}
			for _, logName := range []string{"totk.log", "totk.1.log"} {
				logPath := filepath.Join(exeDir, "logs", logName)
				data, err := os.ReadFile(logPath)
				if err != nil {
					continue
				}
				// 只扫前 8KB 头部即可，避免大日志耗时
				if len(data) > 8192 {
					data = data[:8192]
				}
				head := string(data)
				if recompVer == "" {
					if m := reRecomp.FindStringSubmatch(head); len(m) > 1 {
						recompVer = strings.TrimSpace(m[1])
					}
				}
				if gameVer == "" {
					if m := reGameVer.FindStringSubmatch(head); len(m) > 1 {
						gameVer = m[1]
					}
				}
				if recompVer != "" && gameVer != "" {
					break
				}
			}
		}
	}
	return recompVer, gameVer
}
