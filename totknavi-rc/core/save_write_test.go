package main

import (
	"bytes"
	"encoding/binary"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func makeFakeProgress(size int) []byte {
	b := make([]byte, size)
	binary.LittleEndian.PutUint32(b[0:4], saveMagicFile)
	binary.LittleEndian.PutUint32(b[saveTableStart:saveTableStart+4], saveMagicTableEnd)
	return b
}

func TestValidateProgressSave(t *testing.T) {
	if err := validateProgressSave(makeFakeProgress(2307856)); err != nil {
		t.Fatalf("expected valid save, got %v", err)
	}
	if err := validateProgressSave([]byte("bad")); err == nil {
		t.Fatal("expected error for tiny save")
	}
	badMagic := makeFakeProgress(2307856)
	badMagic[0] = 0
	if err := validateProgressSave(badMagic); err == nil {
		t.Fatal("expected error for bad magic")
	}
	noEnd := make([]byte, 2307856)
	binary.LittleEndian.PutUint32(noEnd[0:4], saveMagicFile)
	if err := validateProgressSave(noEnd); err == nil {
		t.Fatal("expected error for missing table end")
	}
}

func TestResolveCompanionSaveTargets(t *testing.T) {
	profile := filepath.Join(t.TempDir(), "profile")
	txPath := filepath.Join(profile, "save-tx", "work", "slot_00", "progress.sav")
	cmPath := filepath.Join(profile, "save", "802623f0", "slot_00", "progress.sav")
	for _, p := range []string{txPath, cmPath} {
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, makeFakeProgress(2307856), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	got := resolveCompanionSaveTargets(txPath)
	if len(got) != 2 {
		t.Fatalf("expected 2 targets from savetx, got %v", got)
	}
	got2 := resolveCompanionSaveTargets(cmPath)
	if len(got2) != 2 {
		t.Fatalf("expected 2 targets from committed, got %v", got2)
	}
}

func TestBackupAndAtomicWrite(t *testing.T) {
	profile := filepath.Join(t.TempDir(), "profile")
	p := filepath.Join(profile, "save", "acc", "slot_00", "progress.sav")
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	orig := makeFakeProgress(2307856)
	orig[100] = 1
	if err := os.WriteFile(p, orig, 0o644); err != nil {
		t.Fatal(err)
	}
	bakDir, err := backupSaveFiles([]string{p})
	if err != nil {
		t.Fatal(err)
	}
	entries, _ := os.ReadDir(bakDir)
	if len(entries) != 1 {
		t.Fatalf("expected 1 backup file, got %d", len(entries))
	}
	next := makeFakeProgress(2307856)
	next[100] = 9
	if err := writeFileAtomic(p, next); err != nil {
		t.Fatal(err)
	}
	after, _ := os.ReadFile(p)
	if !bytes.Equal(after, next) {
		t.Fatal("atomic write mismatch")
	}
}

func TestHandleSaveWriteRejectsRemote(t *testing.T) {
	s := &server{}
	req := httptest.NewRequest(http.MethodPost, "/save/write", bytes.NewReader(makeFakeProgress(2307856)))
	req.RemoteAddr = "192.168.1.99:12345"
	rr := httptest.NewRecorder()
	s.handleSaveWrite(rr, req)
	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-loopback, got %d", rr.Code)
	}
}

func TestPruneSaveBackups(t *testing.T) {
	parent := t.TempDir()
	for _, name := range []string{
		"totknavi-20261201-100000",
		"totknavi-20261202-100000",
		"totknavi-20261203-100000",
		"totknavi-20261204-100000",
		"totknavi-20261205-100000",
		"totknavi-backup-20261201-100000",
	} {
		if err := os.MkdirAll(filepath.Join(parent, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	pruneSaveBackups(parent, "totknavi-", 3)
	entries, err := os.ReadDir(parent)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bool{}
	for _, e := range entries {
		got[e.Name()] = true
	}
	if len(got) != 4 ||
		!got["totknavi-20261203-100000"] ||
		!got["totknavi-20261204-100000"] ||
		!got["totknavi-20261205-100000"] ||
		!got["totknavi-backup-20261201-100000"] {
		t.Fatalf("expected latest 3 totknavi- backups plus unrelated prefix untouched, got %v", got)
	}
}
