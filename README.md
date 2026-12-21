# starlight-challenge-game

**星光挑战 · Starlight Challenge** — 在线试玩：https://jeanzxiang-xjz.github.io/starlight-challenge-game/

竖屏 2D 物理果冻星星合成小游戏（Vite + TypeScript + Canvas 2D + Matter.js），按参考录屏 1:1 还原。

## 运行

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # tsc 类型检查 + 生产构建（输出 dist/）
npm run preview    # 预览构建产物 http://localhost:4173
```

端到端走查（需要本机 Chrome，可用 `CHROME_PATH` 指定）：

```bash
node scripts/e2e-demo.mjs http://localhost:5173/ e2e-output
```

## 玩法

- 在游戏区按下并左右拖动，悬停在发射线上的星星泡泡会跟随手指；松手下落。
- 同颜色、同形态的星星相碰即合成下一阶：四角星 → 五角星 → 镂空五角星 → 金光星冠，两颗星冠相碰触发「星光爆发」。
- 偶尔会出现由金色「×」相连的双色星星对，整体翻滚下落，任意一颗合成后连接断开。
- 合成链在短时间内连续触发即为 COMBO，第 3 连起分数倍率递增。
- 得分达到 300 通关（记入「通关记录」），可继续挑战或重新开始。
- 星星堆过顶部虚线持续约 3 秒即游戏结束。

## 结构

| 文件 | 作用 |
| --- | --- |
| `src/config.ts` | 从录屏量出的设计尺寸、布局坐标、配色、星星等级与初始星堆 |
| `src/game.ts` | Matter.js 世界、输入、合成 / 连击 / 判负逻辑、果冻弹簧 |
| `src/renderer.ts` | Canvas 渲染：背景、挡板、波浪沙地、进度条、星星、特效 |
| `src/render/` | 圆润星形路径与离屏缓存的果冻星星 / 泡泡精灵 |
| `src/effects.ts` | 粒子、得分飘字、COMBO 字效 |
| `src/audio.ts` | Web Audio 实时合成音效（无音频文件） |
| `src/records.ts` | `localStorage` 通关记录 |
