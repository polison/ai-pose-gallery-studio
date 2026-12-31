# APPLY.md — 自包含打补丁说明(交给 AI 或人工执行)

目标:一台机器上有**干净的 `ai-pose-gallery-zh` 仓库**(上游 main)+ 本插件目录
(`custom_nodes/ai-pose-gallery-studio`)。本文件夹自带全部补丁素材,**不需要回源机**。

## 快速路径(推荐)

```powershell
cd <目标>\custom_nodes\ai-pose-gallery-studio\changes
powershell -ExecutionPolicy Bypass -File apply.ps1                # 目标 = 同级 ai-pose-gallery-zh
powershell -ExecutionPolicy Bypass -File apply.ps1 -Repo <仓库路径> -Build   # 指定目标并构建
```

选项:`-Repo`(目标仓库,默认同级 `..\ai-pose-gallery-zh`)、`-Build`(应用后 vite 构建)、
`-CopyDist`(把运行脚本这台机的 `dist/` 拷给目标;目标没有 pnpm 时用)。

脚本幂等:重复跑安全(git apply 不干净时自动落到全量覆盖)。

## AI 手动流程(apply.ps1 不适用时)

1. **新文件**(4 个,直接按相对路径拷入仓库根):
   - `files/src/services/characterSheetComfy.ts` → `src/services/`
   - `files/src/routes/editor.tsx` → `src/routes/`
   - `files/vite.studio.config.ts` → 仓库根
   - `files/src/lib/random-uuid.ts` → `src/lib/`(crypto.randomUUID 局域网 polyfill,2026-12-31 新增)
2. **原文件 6 处改动**:
   - 首选:仓库根执行 `git apply <changes>/2026-12-30-character-studio-comfyui.patch`
   - 锚点失配(上游漂移)或无 git:用 `files-modified/` 下对应文件**整文件覆盖**
     (注意:整覆盖会丢掉上游对这些文件的更新;上游真改过时,按 README 的锚点清单手工重打)
3. `src/routeTree.gen.ts` 是构建再生文件;若目标仓库带 tanstack router 插件,
   跑一次 vite 构建会自动再生 `/editor` 路由,不必手改
4. 构建:`pnpm install`(仅依赖变化时)→ `pnpm exec vite build -c vite.studio.config.ts`
5. 插件本体(`__init__.py` + `studio_routes.py`)随本目录整体放在 `custom_nodes/` 下,
   **重启 ComfyUI** 注册 `/posestudio/editor` 路由

## patch 增量(2026-12-31)

`2026-12-30-character-studio-comfyui.patch` 快照之后新增一处改动:
`src/main.tsx` 首行加 `import './lib/random-uuid'`(修复局域网 http 访问时
`crypto.randomUUID is not a function`)。打 patch 不会带上它——打完手工补这行,
或直接用 `files-modified/src/main.tsx` 整覆盖。新文件 `random-uuid.ts` 走步骤 1 无条件拷入。

## 验证清单

- `pnpm exec tsc -b` exit 0
- `dist/assets/characterSheetComfy-*.js` 存在,含特征串:`1664`、`TextEncodeQwenImage21`、
  `EmptyImage`、`SaveImage`(输出链保留)、`SamplerCustomAdvanced`
- `dist/assets/aiShared-*.js` 含:`qwen21_local_3img`、`qwen_image_2.1_turbo_int8_convrot`、`ManualSigmas`
- 浏览器 `/posestudio/editor` 打开,设置里能选「Qwen-Image 2.1 Turbo 三图合成(本机 turbo 模型,无 LoRA)」

## 注意事项

- `aiShared.ts` 模板区为 **CRLF** 行尾(其余 LF);patch 用 `git apply` 不受影响,
  手工编辑时注意
- patch 为 UTF-8 无 BOM 的 `git diff` 输出
- 上游更新后重打:先 `git stash` 或对比 `files-modified/` 与新版差异,按 README
  「四、上游更新兼容性」的锚点清单重放
