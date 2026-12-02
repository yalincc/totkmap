// keys_emu.go — TOTK 模拟器两家（Ryujinx / Eden）的钥匙包装。
//
// 避坑 #4：Probe() 必须使用独立临时平台实例做只读探测，绝不触碰活跃 Platform 的句柄，
// 防止 GET /processes 与定位循环并发 Attach() 造成 Use-After-Close。

package main

type emuKey struct {
	id string // ryujinx | eden
	p  Platform
}

func (k *emuKey) ID() string     { return k.id }
func (k *emuKey) Family() string { return "emu" }

func (k *emuKey) Probe() []Candidate {
	var tmp Platform
	switch k.id {
	case "ryujinx":
		tmp = &ryujinxPlatform{}
	case "eden":
		tmp = &edenPlatform{}
	default:
		return nil
	}
	if !tmp.Attach() {
		return nil
	}
	defer func() {
		if h := tmp.Handle(); h != 0 {
			closeHandle(h)
		}
	}()
	loaded := len(tmp.Blocks(256.0)) > 0
	return []Candidate{{PID: tmp.PID(), Exe: tmp.Name(), GameLoaded: loaded}}
}

func (k *emuKey) NewTracker(c Candidate) Tracker {
	return createTrackerForPlatform(k.p)
}

func (k *emuKey) SaveRoots() []string {
	if k.p == nil {
		return nil
	}
	return k.p.SaveRoots()
}
