// profiles_l1.go — TOTK PC 版 L1 配置单云端同步与去重分享。
//
// 1. SyncCloudProfiles：拉取 https://totk.yalin.site/profiles/index.json，按内容去重写入 profiles/；
// 2. ShareLocalProfile：只提交本机校准生成的 profiles/local-*.json，按 SHA-256 防重复发送，
//    并解析服务端 duplicate 字段分流文案（与已部署 EdgeOne diag.js 对齐）。

package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const defaultCloudProfilesURL = "https://totk.yalin.site/profiles/index.json"

func (a *App) profilesDir() string {
	return filepath.Join(a.workDir, "profiles")
}

func (a *App) sharedHashFile() string {
	return filepath.Join(a.workDir, ".shared_l1_hash")
}

// OpenProfilesDir 打开 profiles/ 目录（没有则先建）。
func (a *App) OpenProfilesDir() string {
	dir := a.profilesDir()
	_ = os.MkdirAll(dir, 0755)
	_ = exec.Command("explorer", dir).Start()
	return dir
}

// SyncCloudProfiles 从官网拉取社区验证过的 PC L1 配置单，按内容哈希增量落盘。
func (a *App) SyncCloudProfiles() string {
	cli := &http.Client{Timeout: 8 * time.Second}
	resp, err := cli.Get(defaultCloudProfilesURL + "?t=" + fmt.Sprintf("%d", time.Now().Unix()))
	if err != nil {
		return "同步失败：" + err.Error()
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Sprintf("同步失败：HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return "读取配置索引失败：" + err.Error()
	}
	var idx struct {
		Profiles []json.RawMessage `json:"profiles"`
	}
	if err := json.Unmarshal(body, &idx); err != nil {
		return "配置索引格式异常"
	}
	dir := a.profilesDir()
	_ = os.MkdirAll(dir, 0755)

	added, updated, removed := 0, 0, 0
	keepFiles := make(map[string]bool, len(idx.Profiles))
	for i, raw := range idx.Profiles {
		var meta struct {
			ID string `json:"id"`
		}
		_ = json.Unmarshal(raw, &meta)
		id := strings.TrimSpace(meta.ID)
		if id == "" {
			id = fmt.Sprintf("cloud-%d", i+1)
		}
		safe := strings.Map(func(r rune) rune {
			if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '.' {
				return r
			}
			return '_'
		}, id)
		// 官方通用配置（id 以 builtin- 开头）直接写入 builtin-*.json，不再额外派生 cloud-builtin-*.json
		fileName := "cloud-" + safe + ".json"
		if strings.HasPrefix(safe, "builtin-") {
			fileName = safe + ".json"
		}
		keepFiles[strings.ToLower(fileName)] = true
		dst := filepath.Join(dir, fileName)
		old, err := os.ReadFile(dst)
		if err == nil && bytes.Equal(bytes.TrimSpace(old), bytes.TrimSpace(raw)) {
			continue
		}
		if err == nil {
			updated++
		} else {
			added++
		}
		_ = os.WriteFile(dst, raw, 0644)
	}
	// 自动清理不在本次云端清单里的旧冗余 cloud-*.json 与过期 builtin-*.json（绝不删除用户本地生成的 local-*.json）
	if entries, err := os.ReadDir(dir); err == nil {
		for _, e := range entries {
			if e.IsDir() {
				continue
			}
			low := strings.ToLower(e.Name())
			isManaged := strings.HasPrefix(low, "cloud-") || strings.HasPrefix(low, "builtin-")
			if isManaged && strings.HasSuffix(low, ".json") && !keepFiles[low] {
				if os.Remove(filepath.Join(dir, e.Name())) == nil {
					removed++
				}
			}
		}
	}
	if added == 0 && updated == 0 && removed == 0 {
		return fmt.Sprintf("✓ 最新（共 %d 份官方配置）", len(idx.Profiles))
	}
	if removed > 0 {
		return fmt.Sprintf("✓ 已更新（新增 %d / 更新 %d / 清理旧文件 %d）", added, updated, removed)
	}
	return fmt.Sprintf("✓ 已更新（新增 %d / 更新 %d）", added, updated)
}

func (a *App) readLocalShareProfiles() ([]byte, string) {
	matches, _ := filepath.Glob(filepath.Join(a.profilesDir(), "local-*.json"))
	if len(matches) == 0 {
		legacy := filepath.Join(a.workDir, "pc_profile_local.json")
		if _, err := os.Stat(legacy); err == nil {
			matches = []string{legacy}
		}
	}
	if len(matches) == 0 {
		return nil, ""
	}
	sort.Strings(matches)
	var parts []string
	h := sha256.New()
	for _, p := range matches {
		b, err := os.ReadFile(p)
		if err != nil || len(b) == 0 {
			continue
		}
		if !bytes.Contains(b, []byte(`"staticChains"`)) {
			continue
		}
		parts = append(parts, fmt.Sprintf("--- %s ---\n%s", filepath.Base(p), string(b)))
		h.Write(b)
	}
	if len(parts) == 0 {
		return nil, ""
	}
	joined := []byte(strings.Join(parts, "\n\n"))
	return joined, hex.EncodeToString(h.Sum(nil))
}

// ShareLocalProfile 分享本机校准生成的 L1 配置单（自动 SHA-256 本地去重 + 服务端去重分流文案）。
func (a *App) ShareLocalProfile() string {
	profileBuf, hash := a.readLocalShareProfiles()
	if len(profileBuf) == 0 {
		return "暂无本机校准生成的 L1 配置单（请先在 PC 版完成一次「校准适配」）"
	}
	if prev, err := os.ReadFile(a.sharedHashFile()); err == nil && strings.TrimSpace(string(prev)) == hash {
		return "感谢！本机这份 L1 配置已分享过，无需重复提交。"
	}
	payload := map[string]any{
		"app":       "totknavi",
		"version":   appVersion,
		"note":      "[分享本机 L1 配置]",
		"pcProfile": string(profileBuf),
	}
	body, _ := json.Marshal(payload)
	cli := &http.Client{Timeout: 10 * time.Second}
	resp, err := cli.Post(defaultDiagUploadURL, "application/json", bytes.NewReader(body))
	if err != nil {
		return "分享失败：" + err.Error()
	}
	defer resp.Body.Close()
	rb, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	if resp.StatusCode != 200 {
		return fmt.Sprintf("分享失败：HTTP %d", resp.StatusCode)
	}
	_ = os.WriteFile(a.sharedHashFile(), []byte(hash), 0644)
	var res struct {
		OK        bool `json:"ok"`
		Duplicate bool `json:"duplicate"`
	}
	if json.Unmarshal(rb, &res) == nil && res.Duplicate {
		return "感谢分享！该版本的 L1 配置已被云端收录，无需重复入库。"
	}
	return "感谢分享！新的 L1 配置已发送给开发者审核收录。"
}
