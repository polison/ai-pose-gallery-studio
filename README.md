# ai-pose-gallery-studio

ComfyUI 桥接插件 + 前端补丁留底:把 `ai-pose-gallery-zh`(Pose & Character Atlas)的
**角色卡创作台**挂进 ComfyUI,并让角色卡出图直接走本机 ComfyUI(forweb 桥接契约)。

- 访问地址:`http://127.0.0.1:8083/posestudio/editor`
- 桥接模板路由:`GET /posestudio/template/charsheet`

## 一、上游仓库

| 项 | 值 |
|---|---|
| 上游仓库 | github.com/anhao/ai-pose-gallery-zh(Pose & Character Atlas) |
| 分支 / 基线 | main @ `a74be330`(2026-12-30 接入) |
| 本地前端工作区 | `ComfyUI\custom_nodes\ai-pose-gallery-zh`(本插件同级目录) |
| 工作区策略 | **只修改不提交**:上游 + 全部补丁;留底与分发走本仓 `changes/` |

## 二、修改方法

### 2.1 桥接插件侧(本仓,纯新增)

- `studio_routes.py`:把同级仓 `dist/` 以子路径 serve 到 `/posestudio/editor`
  (SPA 入口 + 深链兜底)+ `editor-files` 静态 + `/data` `/thumbs` `/img` 图库服务化;
  catch-all 路由最后注册,新路由须插在它前面。
- `GET /posestudio/template/charsheet`:每请求读盘 `workflows/forweb.json`(no-cache)
  → **改 json 即生效,免重构建前端**。
- `workflows/forweb.json`:角色卡工作流真源(用户 `AI/工作流/forweb.json` 的 API 格式
  导出,19 节点,含 LoadImage→ImageScaleToMaxDimension 缩放链;保存 prefix `pose_studio/character_sheet`)。

### 2.2 前端补丁侧(changes/ 自包含补丁包)

| 路径 | 内容 |
|---|---|
| `changes/files/` | 3 个新文件全文:characterSheetComfy.ts / editor.tsx / vite.studio.config.ts |
| `changes/files-modified/` | 8 个被改原文件的改动后全文(patch 打不干净时的兜底) |
| `changes/*.patch` | 被改原文件的 git diff;重生成:`git -C ai-pose-gallery-zh diff --output <changes>/2026-12-30-character-studio-comfyui.patch`
(git 直写无 BOM;2026-12-31 已重生成) |
| `changes/apply.ps1` | 一键:拷新文件 → git apply(失败落全量覆盖)→ `-Build` / `-CopyDist` |

前端构建:`pnpm exec vite build -c vite.studio.config.ts`(base=`/posestudio/editor-files/`,
不改 vite.config.ts);产物落同级仓 `dist/`,路由即 serve,**无需重启 ComfyUI**。

### 2.3 预设与闸门(2026-12-31 重构)

| `workflowPreset` | 行为 |
|---|---|
| 官方命名(`qwen2509_3img/2img`、`qwen21_3img/2img`) | 原逻辑:`workflowJson` 原样 |
| **`qwen21_local`(新增,默认)** | 桥接:路由优先 + 预设内嵌 forweb 兜底 → `patchSheetTemplate` |
| `custom` | 原逻辑:手贴 `workflowJson` |

- 迁移:`configVersion` 3→4,旧 `qwen21_local_3img/2img` → `qwen21_local`。
- `patchSheetTemplate`:0 参考 → 清 TE `images.*` + 删 LoadImage + 输出反向可达性剪枝(纯文路);
  1~3 参考 → 人像/服装/姿势三槽 1:1 映射,槽位不足剪空槽(缺槽 'none');画幅 → 写回 `EmptyLatentImage`
  (3:2→1536×1024 / 16:9→1664×928 / 4:3→1440×1088)。

## 三、所用模型与 ComfyUI 版本

- ComfyUI **0.50.0**(windows standalone,`--port 8083`,`--lowvram`,`--enable-manager`)
- UNet:`qwen_image_2.1_turbo_int8_convrot`
- CLIP:`qwen3vl_8b_int8_convrot`(type=`qwen_image`)
- VAE:`qwen_image_2.1_vae_bf16`
- 无 LoRA;采样:`CFGGuider(cfg=1)` + `KSamplerSelect(euler)` + `RandomNoise` +
  `ManualSigmas`(turbo 8-step sigma 表)→ `SamplerCustomAdvanced`

## 四、目录

```
__init__.py            注册路由入口
studio_routes.py       /posestudio/editor + 深链兜底 + 静态与图库服务化 + 模板路由
workflows/forweb.json  桥接模板(forweb 契约,路由源,改即生效免重构建)
changes/
  README.md            补丁留底总纲(锚点清单、模型说明、修复记录)
  APPLY.md             打补丁说明书(快速路 + 验证清单)
  apply.ps1            一键应用 / 拖新文件 / 拉 dist
  2026-12-30-character-studio-comfyui.patch   被改原文件 git diff
  files/               4 个新前端文件全文
  files-modified/      8 个被改原文件改动后全文(兜底)
  untracked.txt        未跟踪文件清单
```

## 五、使用

```powershell
# 目标机:本插件 + 干净 ai-pose-gallery-zh 仓库
cd <目标>\custom_nodes\ai-pose-gallery-studio\changes
powershell -ExecutionPolicy Bypass -File apply.ps1 -Repo <仓库路径> -Build
# 无 pnpm 的目标机:apply.ps1 -CopyDist 拖 dist,免构建
# 本机日常:改 workflows/forweb.json 即生效(路由读盘);
#           前端代码改动才需 vite 重建
```

## 六、修复记录

- **2026-12-31 prompt_no_outputs**:`buildTextOnlyWorkflow` 可达性剪枝只沿输入方向遍历,
  SaveImage 输出链被误删 → 剪枝后对 SaveImage/PreviewImage 补 `visit()`。
- **2026-12-31 turbo 采样管线**:本机模板原用 `KSampler(steps=8, simple)`,线性 sigma 表与
  Turbo 专用 8-step 表不匹配 → 黑/黄绿色;换 `SamplerCustomAdvanced` + `ManualSigmas`。
- **2026-12-31 乱码 → 桥接模板**:旧 text-only 路 TE `resolution=0` + 删 vae + 黑 EmptyImage
  占位 `images.image_1`,黑图进 vision 序列污染 conditioning → 乱码;改用 forweb 桥接,
  0 参考 / 3 参考 E2E 验证通过。
- **2026-12-31 闸门重构**:旧闸门 `!workflowJson.trim()` 被默认配置/命名预设预填的
  workflowJson  bypass → 改判预设;随后预设体系重构:官方命名走原逻辑、`qwen21_local`
  走桥接(路由优先+内嵌兜底)、custom 走原逻辑。

- **2026-12-31 角色卡模式服装槽误报**:角色卡模式(角色卡+姿势)点生成报
  「请先选择或上传:服装」→ `studio.tsx` 角色卡模式不列服装;`aiGenerator.ts`
  服装槽整链摘除(断链→纯中转并入 doomed→迭代);`characterSheetComfy.ts` 0 参考
  加输出反向可达性剪枝;内嵌 forweb 与盘上 19 节点版对齐。
- **2026-12-31 合成台分辨率**:合成台 comfy 路径无画幅字段,尺寸由 latent 写死;
  走设置→高级参数的 `parameterOverrides`(EmptyLatentImage width/height)覆盖,
  提交前经 `applyWorkflowOverrides` 写回;override 按工作流指纹绑定,变更后需重设。

- **2026-12-31 参考图 <3 张空槽剪枝**:传 1 张参考图时末位补齐把同一张图喂满
  3 个 LoadImage → `patchSheetTemplate` 改 1:1 映射:槽位不足时断 TE 的
  `images.image_N` 链接 → 摘 LoadImage/缩放链(断链→失连中转并入 doomed→迭代)
  → 删孤立节点,缺槽节点号返回 `'none'`(`generateWithComfyUi` 按 nodeId 跳过);
  recipe 侧同规则给 null;脚本侧 `gen-charcards.mjs` 同源移植;1 参考 E2E 验证通过。
- **2026-12-31 局域网 crypto.randomUUID**:http 非 secure-context 没有 `crypto.randomUUID`
  → 合成台报错;新增 `src/lib/random-uuid.ts` polyfill(main.tsx 首行 import,
  入口统一覆盖,5 个调用点不动)。
- **2026-12-31 局域网 baseUrl**:桥接部署下 `defaultComfyBaseUrl` 返回 127.0.0.1,
  局域网访问时指向访问设备自己 → `/posestudio` 路径下改返回 `window.location.origin`;
  迁移规则收紧(回环地址一律洗同源),`COMFY_CONFIG_VERSION` 4 → 5。

上游更新后重打补丁:按 `changes/README.md` 第四节锚点清单对照重改。
