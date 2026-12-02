// loglevel.go — 核心日志等级约定（对齐 BOTWmap/xnavi-rc/core）。

package main

import "fmt"

func logOK(format string, args ...any) {
	fmt.Printf("  [ok] "+format+"\n", args...)
}

func logInfo(format string, args ...any) {
	fmt.Printf("  [info] "+format+"\n", args...)
}

func logWarn(format string, args ...any) {
	fmt.Printf("  [warn] "+format+"\n", args...)
}

// logEvent 兼容 totknavi-pc 原有日志调用，直接输出带换行的标准日志行。
func logEvent(format string, args ...any) {
	fmt.Printf(format+"\n", args...)
}
