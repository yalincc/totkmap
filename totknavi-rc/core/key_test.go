package main

import "testing"

func TestAllKeysRegistered(t *testing.T) {
	ks := allKeys()
	want := map[string]string{
		"ryujinx": "emu",
		"eden":    "emu",
		"totkpc":  "pc",
	}
	if len(ks) != len(want) {
		t.Fatalf("expected %d keys, got %d (%s)", len(want), len(ks), keyIDsJoined())
	}
	for id, fam := range want {
		k := keyByID(id)
		if k == nil {
			t.Fatalf("missing key %q", id)
		}
		if k.Family() != fam {
			t.Fatalf("key %q family = %q, want %q", id, k.Family(), fam)
		}
	}
	if keyByID("cemu") != nil {
		t.Fatalf("cemu must not be registered in TOTKnavi")
	}
}
