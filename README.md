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

## 桥接模板(forweb 契约)

角色卡出图的工作流真源是 `workflows/forweb.json`(用户 `AI/工作流/forweb.json`
的 API 格式导出,16 节点,Qwen-Image 2.1 Turbo 8 步),由路由供给:

- `GET /posestudio/template/charsheet`:studio_routes.py 每请求读盘(no-cache),
  **改 json 即生效,免重构建前端**;
- 前端 `characterSheetComfy.ts` 每请求 fetch 后 `patchSheetTemplate` 打补丁:
  0 参考图 → 清 TE `images.*` + 删 LoadImage(纯文路,不再用黑 EmptyImage 占位
  污染 vision 序列,即旧版乱码根因);1~3 张 → 映射人像/服装/姿势三槽(末位补齐);
  画幅 → 写回 `EmptyLatentImage`;prompt/seed → `generateWithComfyUi` 注入;
- 保存节点 prefix `pose_studio/character_sheet` → 图落 `ComfyUI/output/pose_studio/`;
- 优先级:桥接模板 > 设置里粘贴的自定义 workflowJson > 仓库预设。

E2E(2026-12-31):0 参考 / 3 参考两路通过(`character_sheet_00001/00002.png`)。

## 目录

```
__init__.py          注册路由入口
studio_routes.py     /posestudio/editor + 深链兜底 + 静态与图库服务化
workflows/forweb.json  桥接模板(forweb 契约,路由源,改即生效免重构建)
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

- **2026-12-31 乱码 → 桥接模板**:旧 text-only 路 TE `resolution=0` + 删 vae + 黑 EmptyImage
  占位 `images.image_1`,黑图进 vision 序列污染 conditioning → 乱码;改用
  `workflows/forweb.json` 桥接(路由读盘供给),0 参考 / 3 参考 E2E 验证通过。

上游更新后重打补丁:按 `changes/README.md` 第四节锚点清单对照重放。