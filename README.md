# ai-pose-gallery-studio

ComfyUI 桥接插件 + 前端补丁留底:把 `ai-pose-gallery-zh`(Pose & Character Atlas)的
**角色卡创作台**挂进 ComfyUI,并让角色卡能直接走本机 ComfyUI 出图。

- 访问地址:`http://127.0.0.1:8083/posestudio/editor`
- 上游:github.com/anhao/ai-pose-gallery-zh @ main(a74be330,2026-12-30 接入)

## 来源

本目录是**仓库外**的两样东西打包:

1. **桥接插件本体**(`__init__.py` + `studio_routes.py`,纯新增,不改上游 Python 侧):
   把同级仓库 `ai-pose-gallery-zh` 的构建产物 `dist/` 以子路径方式 serve 到
   `/posestudio/editor`(SPA 入口 + 深链兜底),`/posestudio/editor-files/*` 出静态资源,
   并把图库的 `/data` `/thumbs` `/img` 一并服务化,让前端 fetch 的绝对路径在
   ComfyUI 源下直接可用。
2. **`changes/` 自包含补丁包**:前端仓库 `ai-pose-gallery-zh` 全部改动的留底与一键复现
   (新文件全文 + 被改文件全文兜底 + `apply.ps1` + `APPLY.md` + git patch)。

## 作用

- 角色卡创作台新增 `comfyui` 出图通道,**不配 API Key** 也能出图;
- 新增本机预设 `qwen21_local_3img` / `qwen21_local_2img`:
  Qwen-Image 2.1 Turbo(unet `qwen_image_2.1_turbo_int8_convrot` +
  clip `qwen3vl_8b_int8_convrot` + vae `qwen_image_2.1_vae_bf16`,无 LoRA),
  采样走 `CFGGuider(cfg=1)` + `KSamplerSelect(euler)` + `RandomNoise` +
  `ManualSigmas`(turbo 8-step 专用 sigma 表)→ `SamplerCustomAdvanced`;
- 角色卡 → ComfyUI 出图服务 `characterSheetComfy.ts`:复用 `generateWithComfyUi` 链路,
  0 参考图走 text-only 变体(可达性剪枝 + 显式保留 SaveImage/PreviewImage 输出链),
  1~3 张参考图填 人像/服装/姿势 三槽。

## 目录

```
__init__.py          注册路由入口
studio_routes.py     /posestudio/editor + 深链兜底 + 静态与图库服务化
changes/
  README.md          改动留底总纲(锚点清单、模型说明、修复记录)
  APPLY.md           打补丁说明书(快速路径 + 验证清单)
  apply.ps1          一键应用:拷新文件 → git apply(失败落全量覆盖)→ 可选 -Build/-CopyDist
  2026-12-30-character-studio-comfyui.patch   原文件改动 git diff
  files/             3 个新前端文件全文
  files-modified/    6 个被改原文件的改动后全文(兜底)
  untracked.txt      未跟踪文件清单
```

## 使用

```powershell
# 目标机:本插件 + 干净的 ai-pose-gallery-zh 仓库
cd <目标>\custom_nodes\ai-pose-gallery-studio\changes
powershell -ExecutionPolicy Bypass -File apply.ps1 -Build
# 无 pnpm 的目标机:源机 apply.ps1 -CopyDist 拷 dist,免构建
# 重启 ComfyUI 注册路由(纯 dist 更新不需要)
```

## 修复记录

- **2026-12-31 prompt_no_outputs**:`buildTextOnlyWorkflow` 可达性剪枝只沿输入引用方向
  遍历,SaveImage 输出链被误删 → 剪枝后对 SaveImage/PreviewImage 补 `visit()`。
- **2026-12-31 turbo 采样管线**:本机模板原用 `KSampler(steps=8, simple)`,线性 sigma 表
  与 Turbo 专用 8-step 表不匹配 → 黑/黄绿渗色;换 `SamplerCustomAdvanced` + `ManualSigmas`
  修复。浏览器刷新后需在设置里**重选** `qwen21_local_3img` 预设(localStorage 旧配置)。

上游更新后重打补丁:按 `changes/README.md` 第四节锚点清单对照重放。