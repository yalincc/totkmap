package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestParseTotkInstallJSON(t *testing.T) {
	raw := []byte(`{"format":1,"release":"2.0.0-custom+119c26a49","version":"1.4.3","lang":"zh-Hans"}`)
	rv, gv := parseTotkInstallJSON(raw, true)
	if rv != "TOTK Unbound 2.0.0-custom+119c26a49" || gv != "1.4.3" {
		t.Fatalf("unbound parse mismatch: rv=%q gv=%q", rv, gv)
	}

	rv, gv = parseTotkInstallJSON(raw, false)
	if rv != "TotK-Recomp 2.0.0-custom+119c26a49" || gv != "1.4.3" {
		t.Fatalf("recomp parse mismatch: rv=%q gv=%q", rv, gv)
	}

	if rv, gv = parseTotkInstallJSON([]byte(`{invalid`), true); rv != "" || gv != "" {
		t.Fatalf("invalid json should return empty: rv=%q gv=%q", rv, gv)
	}
}

func TestReadTotkInstallMetaViaLauncher(t *testing.T) {
	root := t.TempDir()
	gameDir := filepath.Join(root, "game")
	if err := os.MkdirAll(gameDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "recomplauncher.json"), []byte(`{"name":"TOTK Unbound"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(gameDir, "totk-install.json"), []byte(`{"release":"2.0.0-custom+119c26a49","version":"1.4.3"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	rv, gv := readTotkInstallMeta(gameDir)
	if rv != "TOTK Unbound 2.0.0-custom+119c26a49" || gv != "1.4.3" {
		t.Fatalf("launcher detection mismatch: rv=%q gv=%q", rv, gv)
	}
}

func TestParseTotkProfileArg(t *testing.T) {
	cases := []struct {
		name string
		cmd  string
		want string
	}{
		{
			name: "quoted path with chinese and spaces",
			cmd:  `"F:\王国之泪 整合包\游戏文件\totk.exe" --profile "F:\王国之泪 整合包\游戏文件\LauncherData\accounts\2d171cb8\profile" --fullscreen`,
			want: `F:\王国之泪 整合包\游戏文件\LauncherData\accounts\2d171cb8\profile`,
		},
		{
			name: "equals syntax quoted",
			cmd:  `totk.exe --profile="C:\My Games\TOTK\profile" -v`,
			want: `C:\My Games\TOTK\profile`,
		},
		{
			name: "equals syntax unquoted",
			cmd:  `totk.exe --profile=D:\totk\profile`,
			want: `D:\totk\profile`,
		},
		{
			name: "unquoted separate arg",
			cmd:  `totk.exe --profile E:\LauncherData\acc1\profile`,
			want: `E:\LauncherData\acc1\profile`,
		},
		{
			name: "case insensitive flag",
			cmd:  `totk.exe --PROFILE "D:\Custom Profile"`,
			want: `D:\Custom Profile`,
		},
		{
			name: "no profile flag",
			cmd:  `"F:\TOTKUnbound\game\totk.exe" --fullscreen`,
			want: ``,
		},
		{
			name: "dangling flag",
			cmd:  `totk.exe --profile`,
			want: ``,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := parseTotkProfileArg(tc.cmd); got != tc.want {
				t.Fatalf("parseTotkProfileArg(%q) = %q, want %q", tc.cmd, got, tc.want)
			}
		})
	}
}

func TestTotkPCProcessCommandLineSelf(t *testing.T) {
	h, err := openProcess(uint32(os.Getpid()))
	if err != nil || h == 0 {
		t.Fatalf("openProcess(self) failed: h=%v err=%v", h, err)
	}
	defer closeHandle(h)

	cmd := totkPCProcessCommandLine(h)
	if cmd == "" {
		t.Fatalf("totkPCProcessCommandLine(self) returned empty string")
	}
}
