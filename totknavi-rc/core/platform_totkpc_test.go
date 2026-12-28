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
