// states.js — 8 个界面状态的口径，**逐字对齐 v12 原型**（screen/xnavi-ui-prototype-v12.html 的 stateDef）。
// 文案、按钮字、圆环进度（done/cur）、色调全部照抄，不要自行发挥。

export const EDITION = {
  emu: { steps: ['连接', '扫描', '确认', '跟随'] },
  pc: { steps: ['连接', '锁定', '跟随'] }
}

export function stateDef(phase, fam) {
  const n = (EDITION[fam] || EDITION.emu).steps.length
  const d = {
    idle: {
      title: '还没开始', btn: '开始导航', done: 0, cur: -1,
      sub: fam === 'pc' ? '启动 TotK-PC 进入游戏，然后点开始' : '打开游戏进入大世界，然后点开始'
    },
    hunt: {
      title: '正在找游戏', btn: '停止', done: 0, cur: 0,
      sub: fam === 'pc' ? '没找到游戏，请先启动 TotK-PC（重编译版）' : '没找到游戏，请先启动 Ryujinx / Eden'
    },
    scan: {
      title: fam === 'pc' ? '正在锁定' : '正在扫描', btn: '停止', done: 1, cur: 1,
      sub: fam === 'pc' ? '站在大世界上，关掉菜单和地图' : '站在大世界上，建议先手动存一次档，定位更快更稳'
    },
    confirm: {
      title: '走两步确认一下', btn: '停止', done: 2, cur: 2,
      subTips: ['在游戏里随便走几步，确认锁定的是你', '模拟器建议先手动存一次档，定位会更快更准', '走了也不动？去高级模式「定位」重找']
    },
    follow: {
      title: '已跟随', btn: '停止', done: n, cur: -1,
      subTips: ['地图正在跟着你走', '在网页地图上点标记，可以一键导航', '手机投屏后，边走边看更清楚', '存档有变化时，探索度会自动刷新']
    },
    relock: {
      title: '重新确认位置', btn: '停止', done: n - 2, cur: n - 2,
      sub: '刚才可能传送了，稍等 1~2 秒'
    },
    shrine: {
      title: '在神庙里', btn: '停止', done: n, cur: -1, tone: 'gold',
      sub: '红点停在神庙入口'
    },
    lost: {
      title: '游戏连接断开', btn: '停止', done: 0, cur: 0, tone: 'bad',
      subTips: ['正在自动重连，重新打开游戏即可', '想看原因？去「运行日志」查']
    }
  }
  return d[phase] || d.idle
}

// 坐标 chip 的区域名（原型 regionOf，按坐标粗分）
export function regionOf(p) {
  if (p.gx > 2500) return '哈特诺村附近'
  if (p.gx < -3000) return '格鲁德沙漠'
  if (p.gz > 1500 && p.gx < -500) return '初始台地'
  return '海拉鲁平原'
}
