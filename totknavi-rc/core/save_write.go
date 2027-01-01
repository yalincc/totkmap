package main

import (
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	saveMagicFile     uint32 = 0x01020304
	saveMagicTableEnd uint32 = 0xa3db7114
	saveTableStart           = 0x28
	saveMinSize              = 2307552
	saveMaxSize              = 4194304
)

func isLoopbackRequest(r *http.Request) bool {
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err != nil {
		host = strings.TrimSpace(r.RemoteAddr)
	}
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func validateProgressSave(data []byte) error {
	if len(data) < saveMinSize || len(data) > saveMaxSize {
		return fmt.Errorf("存档大小异常（%d 字节）", len(data))
	}
	if binary.LittleEndian.Uint32(data[0:4]) != saveMagicFile {
		return fmt.Errorf("存档文件头魔数无效")
	}
	foundEnd := false
	for p := saveTableStart; p+4 <= len(data); p += 8 {
		if binary.LittleEndian.Uint32(data[p:p+4]) == saveMagicTableEnd {
			foundEnd = true
			break
		}
	}
	if !foundEnd {
		return fmt.Errorf("找不到存档 hash 表结束标记")
	}
	return nil
}

// resolveCompanionSaveTargets 找出 PC 重编译版 save-tx\work\ 与 save\<account>\ 对应的伴生存档路径，
// 保证写回时两份同步更新，彻底避免只改一份导致读档无变化。
func resolveCompanionSaveTargets(primary string) []string {
	clean := filepath.Clean(primary)
	targets := []string{clean}
	low := strings.ToLower(clean)
	slotDir := filepath.Base(filepath.Dir(clean))
	fileName := filepath.Base(clean)

	if idx := strings.Index(low, string(filepath.Separator)+"saves"+string(filepath.Separator)+"save-work"+string(filepath.Separator)); idx >= 0 {
		savesDir := clean[:idx+len(string(filepath.Separator)+"saves")]
		saveBase := filepath.Join(savesDir, "save")
		if entries, err := os.ReadDir(saveBase); err == nil {
			for _, e := range entries {
				if !e.IsDir() {
					continue
				}
				cand := filepath.Join(saveBase, e.Name(), slotDir, fileName)
				if fi, err := os.Stat(cand); err == nil && !fi.IsDir() {
					targets = append(targets, cand)
				}
			}
		}
	} else if idx := strings.Index(low, string(filepath.Separator)+"saves"+string(filepath.Separator)+"save"+string(filepath.Separator)); idx >= 0 {
		savesDir := clean[:idx+len(string(filepath.Separator)+"saves")]
		saveWorkBase := filepath.Join(savesDir, "save-work")
		acctDir := filepath.Base(filepath.Dir(filepath.Dir(clean)))
		for _, cand := range []string{
			filepath.Join(saveWorkBase, acctDir, slotDir, fileName),
			filepath.Join(saveWorkBase, slotDir, fileName),
		} {
			if fi, err := os.Stat(cand); err == nil && !fi.IsDir() {
				targets = append(targets, cand)
				break
			}
		}
	} else if idx := strings.Index(low, string(filepath.Separator)+"save-tx"+string(filepath.Separator)+"work"+string(filepath.Separator)); idx >= 0 {
		profileDir := clean[:idx]
		saveBase := filepath.Join(profileDir, "save")
		entries, err := os.ReadDir(saveBase)
		if err == nil {
			for _, e := range entries {
				if !e.IsDir() {
					continue
				}
				cand := filepath.Join(saveBase, e.Name(), slotDir, fileName)
				if fi, err := os.Stat(cand); err == nil && !fi.IsDir() {
					targets = append(targets, cand)
				}
			}
		}
	} else if idx := strings.Index(low, string(filepath.Separator)+"save"+string(filepath.Separator)); idx >= 0 {
		profileDir := clean[:idx]
		cand := filepath.Join(profileDir, "save-tx", "work", slotDir, fileName)
		if fi, err := os.Stat(cand); err == nil && !fi.IsDir() {
			targets = append(targets, cand)
		}
	}
	return targets
}

func writeFileAtomic(path string, data []byte) error {
	tmp := path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, path)
}

func backupSaveFiles(targets []string) (string, error) {
	if len(targets) == 0 {
		return "", nil
	}
	ts := time.Now().Format("20060102-150405")
	first := filepath.Clean(targets[0])
	low := strings.ToLower(first)
	var bakDir string
	var parent, prefix string
	if idx := strings.Index(low, string(filepath.Separator)+"profile"+string(filepath.Separator)); idx >= 0 {
		parent = filepath.Join(first[:idx], "profile", "save-backup")
		prefix = "totknavi-"
	} else {
		parent = filepath.Dir(first)
		prefix = "totknavi-backup-"
	}
	bakDir = filepath.Join(parent, prefix+ts)
	if err := os.MkdirAll(bakDir, 0o755); err != nil {
		return "", err
	}
	for i, t := range targets {
		orig, err := readFileShared(t)
		if err != nil {
			return "", err
		}
		tag := "committed"
		if strings.Contains(strings.ToLower(t), "save-tx") {
			tag = "savetx"
		}
		slot := filepath.Base(filepath.Dir(t))
		outName := fmt.Sprintf("%d_%s_%s_%s.bak", i, tag, slot, filepath.Base(t))
		if err := os.WriteFile(filepath.Join(bakDir, outName), orig, 0o644); err != nil {
			return "", err
		}
	}
	pruneSaveBackups(parent, prefix, 3)
	return bakDir, nil
}

// pruneSaveBackups 在 parent 目录下只保留最近 keep 份匹配 prefix 的备份目录。
func pruneSaveBackups(parent, prefix string, keep int) {
	if keep < 0 {
		return
	}
	entries, err := os.ReadDir(parent)
	if err != nil {
		return
	}
	var dirs []string
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		name := e.Name()
		if !strings.HasPrefix(name, prefix) {
			continue
		}
		// 避免在兜底同级目录误匹配其它前缀（如 save-backup 里只认 totknavi-，排除 totknavi-backup-）
		if prefix == "totknavi-" && strings.HasPrefix(name, "totknavi-backup-") {
			continue
		}
		dirs = append(dirs, name)
	}
	if len(dirs) <= keep {
		return
	}
	sort.Strings(dirs)
	for _, old := range dirs[:len(dirs)-keep] {
		_ = os.RemoveAll(filepath.Join(parent, old))
	}
}

func isAnyGameRunning() bool {
	if pid, _ := totkPCFindTarget(); pid != 0 {
		return true
	}
	if p := currentPlatform(); p != nil && p.PID() != 0 && p.Handle() != 0 && hLive(p.Handle()) {
		return true
	}
	return false
}

// handleSaveWrite 本机限定安全写回 progress.sav：校验结构与长度、先备份、原子替换、PC 双目录同步。
// 游戏运行中不硬拦（支持 save-tx\work\ 热写回后重新读档），但明确返回提示要求先读档勿先保存。
func (s *server) handleSaveWrite(w http.ResponseWriter, r *http.Request) {
	corsHeaders(w)
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		writeJSON(w, map[string]any{"ok": false, "error": "POST only"})
		return
	}
	if !isLoopbackRequest(r) {
		w.WriteHeader(http.StatusForbidden)
		writeJSON(w, map[string]any{"ok": false, "error": "仅允许本机（127.0.0.1）写回存档"})
		return
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, saveMaxSize+1))
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		writeJSON(w, map[string]any{"ok": false, "error": "读取请求体失败：" + err.Error()})
		return
	}
	if err := validateProgressSave(data); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	_, primary := findLatestProgress()
	if primary == "" {
		w.WriteHeader(http.StatusNotFound)
		writeJSON(w, map[string]any{"ok": false, "error": "未检测到游戏存档"})
		return
	}
	if fi, err := os.Stat(primary); err == nil && fi.Size() != int64(len(data)) {
		w.WriteHeader(http.StatusBadRequest)
		writeJSON(w, map[string]any{"ok": false, "error": fmt.Sprintf("存档长度与目标不一致（收到 %d / 目标 %d 字节），已拒绝写入", len(data), fi.Size())})
		return
	}

	targets := resolveCompanionSaveTargets(primary)
	bakDir, err := backupSaveFiles(targets)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		writeJSON(w, map[string]any{"ok": false, "error": "备份原存档失败：" + err.Error()})
		return
	}
	for _, t := range targets {
		if err := writeFileAtomic(t, data); err != nil {
			w.WriteHeader(http.StatusInternalServerError)
			writeJSON(w, map[string]any{"ok": false, "error": fmt.Sprintf("写入失败（%s）：%v", t, err), "backup": bakDir})
			return
		}
	}

	running := isAnyGameRunning()
	msg := "写入成功！原档已备份，打开游戏读取对应槽位即可生效。"
	if running {
		msg = "写入成功！游戏正在运行，请直接在游戏内【重新读档】生效（切勿先保存，否则会被内存旧进度覆盖）。"
	}
	logInfo("/save/write: wrote %d bytes to %d target(s), backup=%s, running=%v", len(data), len(targets), bakDir, running)
	writeJSON(w, map[string]any{
		"ok":          true,
		"targets":     targets,
		"backup":      bakDir,
		"gameRunning": running,
		"slot":        filepath.Base(filepath.Dir(primary)),
		"message":     msg,
	})
}
