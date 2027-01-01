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

func TestReadLongshotBuildMetaAndNS2EBase(t *testing.T) {
	root := t.TempDir()
	buildDir := filepath.Join(root, "builds", "default")
	if err := os.MkdirAll(buildDir, 0o755); err != nil {
		t.Fatal(err)
	}
	raw := []byte(`{"builder":"v0.8.0","game":{"nup":"F:\\TOTKNS2E\\rom\\Tears of the Kingdom - Switch 2 Edition [0400F2C0115B6001] [v1.4.3]\\game.nup"}}`)
	if err := os.WriteFile(filepath.Join(buildDir, "longshot_build.json"), raw, 0o644); err != nil {
		t.Fatal(err)
	}
	rv, gv := readLongshotBuildMeta(buildDir)
	if rv != "TotK-NS2E (Longshot v0.8.0)" || gv != "1.4.3" {
		t.Fatalf("longshot meta mismatch: rv=%q gv=%q", rv, gv)
	}
	if !isTotkNS2EMainBase(totkNS2EMainBase) || totkPCMainOffsetForBase(totkNS2EMainBase) != totkNS2EGuestBase {
		t.Fatalf("NS2E base helper mismatch")
	}
	if isTotkNS2EMainBase(totkPCMainBase) || totkPCMainOffsetForBase(totkPCMainBase) != 0 {
		t.Fatalf("Recomp base helper mismatch")
	}

	// Verify profile selection picks profile-3-ns2e-143 for NS2E versions
	prevRV, prevGV := getDetectedVersions()
	defer setDetectedVersions(prevRV, prevGV)
	setDetectedVersions(rv, gv)
	prof := selectActiveProfile(0)
	if prof.ID != "profile-3-ns2e-143" {
		t.Fatalf("expected profile-3-ns2e-143, got %q", prof.ID)
	}
}

func TestResolveCompanionSaveTargetsNS2E(t *testing.T) {
	root := t.TempDir()
	acct := "5a3c9e1f0b7d24680000000000000001"
	saveFile := filepath.Join(root, "profile", "saves", "save", acct, "slot_00", "progress.sav")
	workFile := filepath.Join(root, "profile", "saves", "save-work", acct, "slot_00", "progress.sav")
	for _, f := range []string{saveFile, workFile} {
		if err := os.MkdirAll(filepath.Dir(f), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(f, []byte("ok"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	t1 := resolveCompanionSaveTargets(saveFile)
	if len(t1) != 2 {
		t.Fatalf("save -> companion expected 2 targets, got %v", t1)
	}
	t2 := resolveCompanionSaveTargets(workFile)
	if len(t2) != 2 {
		t.Fatalf("save-work -> companion expected 2 targets, got %v", t2)
	}
}
