# changes — 角色卡创作台 × ComfyUI 接入留底

日期:2026-12-30 · 上游:github.com/anhao/ai-pose-gallery-zh @ main (a74be330)

## 一、原文件改动(最小改动,共 8 文件)

补丁全文见 `2026-12-30-character-studio-comfyui.patch`(`git diff` 生成;
2026-12-31 重生成,全量累计版),
未跟踪新文件清单见 `untracked.txt`。

### 1. `src/services/aiGenerator.ts`
- L693 `async function generateWithComfyUi` → 加 `export`(供新服务复用)
- L1220 `CharacterSheetProviderId` 联合类型 `+ 'comfyui'`
- L1239 `generateCharacterSheetImage` 解构后插入 comfyui 分支:
  `if (provider === 'comfyui')` → 动态 `import('./characterSheetComfy')` 并返回
- **2026-12-31 角色卡模式服装槽摘除**:`generateWithComfyUi` 内,角色卡模式
  (有 `active.character` 无 `active.costume`)且服装槽 LoadImage 已绑定无空值时整链摘除——
  断开所有指向服装槽的连线 → 连线被断光的纯中转节点(如 ImageScaleToMaxDimension)
  并入 doomed → 迭代至稳定 → 删除;服装槽 `nodeId` 置 `none` 跳过 missingSlots 校验
  (否则报「请先选择或上传:服装」)

### 2. `src/services/aiShared.ts`
- L467 `ComfyPresetId` 联合类型:`'qwen21_local_3img' | 'qwen21_local_2img'` → **`'qwen21_local'`**
- `DEFAULT_COMFY_PRESET`:`'qwen2509_3img'` → **`'qwen21_local'`**
- 新增 `forwebSheetWorkflow` 内嵌模板(`workflows/forweb.json` 全文,19 节点,
  含 LoadImage→ImageScaleToMaxDimension 缩放链;仅桥接路由缺失时兜底,
  正常由路由每请求读盘供给;2026-12-31 与盘上版二次对齐)
- `COMFYUI_WORKFLOW_TEMPLATES`:旧两个 local 条目 → 单 `qwen21_local`
  (label「本地 forweb 桥接契约」;defaults:prompt=4 / portrait=15 / costume=17 / pose=18)
- 删除 `buildQwen21LocalWorkflow`(84 行,由内嵌模板取代)
- `defaultComfyBaseUrl`(2026-12-31):`/posestudio` 桥接部署下返回
  `window.location.origin`(局域网访问时 127.0.0.1 是访问设备自己,不是 ComfyUI)
- 注意:该文件模板区为 CRLF 行尾,锚点替换时注意 `` `r`n ``

### 3. `src/routes/character-studio.tsx`(±3)
- L63 `SUPPORTED_PROVIDERS` `+ 'comfyui'`(下拉选项即生效)
- L337 `handleGenerate` 的 API Key 检查:`!hasApiKey` → `!hasApiKey && provider !== 'comfyui'`
- L822 选项标签:comfyui 不再显示「未配 Key」

### 4. `src/main.tsx`(+2)
- `createRouter` 增加 `basepath: pathname 以 /posestudio 开头 ? '/posestudio' : '/'`
  (子路径部署时路由剥离前缀;根路径开发不受影响)
- 首行 `import './lib/random-uuid'`(2026-12-31,局域网 http 的 crypto.randomUUID
  polyfill;注意该文件带 BOM)

### 5. `src/types/gallery.ts`(+1 −0)
- L132 `workflowPreset` 联合类型 `+ 'qwen21_local_3img' | 'qwen21_local_2img'`

### 6. `src/routeTree.gen.ts`(构建再生)
- vite 构建时由路由插件自动加入 `/editor` 路由(上游也入库此文件,属再生不是手改)

### 7. `src/store/studioConfig.ts`
- `COMFY_CONFIG_VERSION`:3 → **5**(4 = 预设迁移;5 = 桥接 baseUrl 同源迁移,2026-12-31)
- `migrateComfy`:旧 `qwen21_local_3img` / `qwen21_local_2img` → `qwen21_local`
  (同步 workflowJson 与节点 ID,localStorage 旧预设自动迁移)
- 默认 `comfyuiParams` 跟随 `DEFAULT_COMFY_PRESET`(现 = `qwen21_local`)

### 8. `src/routes/studio.tsx`
- **2026-12-31 角色卡模式服装校验**:`missingReferences` 角色卡模式不再列服装槽
  (角色卡自带全套服装,服装槽已被 generateWithComfyUi 整链摘出工作流)

## 二、新增文件(全部不依赖上游)

### 仓库内(前端)
| 文件 | 作用 |
|---|---|
| `src/services/characterSheetComfy.ts` | 角色卡 → ComfyUI 出图:复用 `generateWithComfyUi` 链路;0 参考图走 text-only 变体(`buildTextOnlyWorkflow`:编码器退化为 CLIPTextEncode + 可达性剪枝;多路输出编码器保留原输出槽 0=positive/1=negative;采样器认 `KSampler` / `SamplerCustomAdvanced`(后者的 pos/neg 经 guider 回溯、回写指向 guider);**Qwen 2.1 工作流**识别 `TextEncodeQwenImage21` latent 输出,改 `resolution=0` + 删 `vae` 输入 + `EmptyImage` 占位接 `images.image_1`,64 通道 latent 保留;2509 工作流改接 `EmptySD3LatentImage`);剪枝后**显式保留 SaveImage/PreviewImage 输出链**(输出节点无人引用,沿输入方向遍历会漏掉,否则 ComfyUI 报 `prompt_no_outputs`);0 参考图 promptNodeId 失效时在工作流内找带提示词字段的节点兜底;1~3 张参考图填 人像/服装/姿势 三槽(不足用末位补齐,>3 忽略);0 参考图分辨率 `3:2→1536×1024 / 16:9→1664×928 / 4:3→1440×1088`;**2026-12-31 闸门重构**:仅 `qwen21_local` 预设走桥接——路由 `/posestudio/template/charsheet` 优先(读盘)、路由缺失落预设内嵌 forweb → `patchSheetTemplate`(0 参考:清 TE `images.*` + 删 LoadImage + 输出反向可达性剪枝;1~3 张:映射人像/服装/姿势三槽、末位补齐;画幅写回 latent w/h)→ 注入 `generateWithComfyUi`;官方命名预设与 custom 保持原逻辑(`workflowJson` 原样,0 参考走 `buildTextOnlyWorkflow` 变体) |
| `src/routes/editor.tsx` | `/posestudio/editor` 入口路由,replace 导航到首页 |
| `src/lib/random-uuid.ts` | `crypto.randomUUID` polyfill(secure-context only 兜底,入口统一覆盖;2026-12-31,局域网 http 访问) |
| `vite.studio.config.ts` | 构建配置:`base: '/posestudio/editor-files/'`(不改 vite.config.ts) |

### 仓库外(桥接插件 `custom_nodes/ai-pose-gallery-studio/`)
| 文件 | 作用 |
|---|---|
| `__init__.py` | 注册路由入口 |
| `studio_routes.py` | `/posestudio/editor` + 深链兜底 + `editor-files` 静态 + `/data` `/thumbs` `/img` 服务化 + **`/posestudio/template/charsheet` 桥接模板**(每请求读盘吐 `workflows/forweb.json`,no-cache,改即生效) |
| `workflows/forweb.json` | 桥接模板源(forweb 契约 19 节点 API 格式,LoadImage→ImageScaleToMaxDimension 缩放链,Qwen-Image 2.1 Turbo 8 步;保存 prefix `pose_studio/character_sheet`) |
| `changes/` | 本留底 |

## 三、构建与更新流程

```powershell
# 首次 / 上游更新后(git pull 之后)
cd ComfyUI\custom_nodes\ai-pose-gallery-zh
pnpm install                                     # 仅依赖变化时
pnpm exec vite build -c vite.studio.config.ts   # 出 dist(补丁随构建自动生效)
pnpm exec tsc -b                                # 类型检查(可选)
# 重启 ComfyUI(插件路由需重载;纯 dist 更新不需要)
```

访问:`http://127.0.0.1:8083/posestudio/editor`

## 四、上游更新兼容性

- 原文件改动均为**单行锚点**:`git pull` 后若上游改了同一区域,
  `Edit-File` 式替换会锚点失配 → 按本文件对照重打即可。
- 当前锚点(2026-12-30):
  - `async function generateWithComfyUi(params: {`
  - `export type CharacterSheetProviderId = 'gpt' | 'gemini' | 'qwen' | 'doubao'`
  - `  const { provider, prompt, referenceUrls, aspectRatio, gptSize, config } = params`
  - `const SUPPORTED_PROVIDERS: CharacterSheetProviderId[] = ['gpt', 'gemini', 'qwen', 'doubao']`
  - `if (!hasApiKey) {`(handleGenerate 内)
  - `apiConfig.providers[pid].apiKey.trim() ? '' :`
  - `  context: { queryClient },`(main.tsx)
  - `export type ComfyPresetId = 'qwen2509_3img' | 'qwen2509_2img' | 'qwen21_3img' | 'qwen21_2img'`(aiShared.ts)
  - `export function buildQwen21Workflow(threeImages: boolean): ComfyWorkflow {`(aiShared.ts,新函数插其后)
  - `workflowPreset`(types/gallery.ts)

## 五、本机模型说明(2026-12-30)

- ComfyUI **0.50.0**(windows standalone,`--port 8083`,`--lowvram`)
- 本机模型:`qwen_image_2.1_turbo_int8_convrot`(UNet)+ `qwen3vl_8b_int8_convrot`(CLIP)
  + `qwen_image_2.1_vae_bf16`(VAE);无 LoRA(仓库里的 `qwen2.1/动作编辑...` lora 本机不存在)
- Qwen 2.1 latent 为 **64 通道 //16 下采样**(2509→Wan21 是 16 通道 //8),所以 2509 的
  `EmptySD3LatentImage`(16ch)接不上 2.1;text-only 时保留 2.1 编码器自己的 latent 输出
- 预设重构(2026-12-31):`qwen21_local` 为默认且走桥接;localStorage 旧
  `qwen21_local_3img/2img` 经 `configVersion` v4 自动迁移

## 六、修复记录:prompt_no_outputs(2026-12-31)

- 现象:合成台切到 `qwen21_local_3img` 后,角色卡制作台 0 参考图出图报
  「提交工作流失败:工作流没有输出节点(SaveImage / PreviewImage)」;合成台正常
- 原因:`buildTextOnlyWorkflow` 的可达性剪枝只沿「输入引用」方向遍历,
  SaveImage → VAEDecode → KSampler 这条**输出链**方向相反,节点 11/12 被误删
- 修复:`characterSheetComfy.ts` 剪枝循环后补一段——对 `SaveImage` / `PreviewImage`
  节点也执行 `visit()`(连带其上游 VAEDecode 一并保留)
- 验证:编译产物 `characterSheetComfy-CLw_w3XC.js` 实测本机 2.1 三图模板 →
  保留 4,6,7,8,9,10,11,12,90;SaveImage ← VAEDecode ← SamplerCustomAdvanced(16);
  pos/neg/lat = [9,0]/[9,1]/[9,2];EmptyImage 1536×1024;2509 模板回归同样保留输出链

## 七、自包含打补丁(2026-12-31)

`changes/` 从纯文档升级为**自包含补丁包**——拷到其他机器交给 AI(或直接跑脚本)
就能在干净的 `ai-pose-gallery-zh` 仓库上复现全部改动:

| 路径 | 内容 |
|---|---|
| `files/` | 3 个新文件全文(characterSheetComfy.ts / editor.tsx / vite.studio.config.ts) |
| `files-modified/` | 8 个被改原文件的**改动后全文**(patch 打不干净时的兜底) |
| `apply.ps1` | 一键应用:拷新文件 → git apply(失败落全量覆盖)→ 可选 `-Build` / `-CopyDist`;幂等 |
| `APPLY.md` | AI/人工用打补丁说明书(步骤+验证清单) |

用法(目标机:本插件 + 干净 ai-pose-gallery-zh 仓库):

```powershell
cd <目标>\custom_nodes\ai-pose-gallery-studio\changes
powershell -ExecutionPolicy Bypass -File apply.ps1 -Repo <仓库路径> -Build
```

无 pnpm 的目标机:在源机跑 `apply.ps1 -CopyDist`,把已构建的 `dist/` 拷过去,免构建。

## 八、turbo 采样管线适配(2026-12-31)

- 现象:角色卡 0 参考图出图(`output/pose_studio/`)背景黑/黄绿渗色(残留噪声);
  同 prompt 同模型同尺寸 1536×1024 的 `文生图.json`(用户工作流,`output/IM_*`)干净
- 根因:本机模板原用 `KSampler(steps=8, scheduler=simple)`,线性 sigma 表与
  Qwen-Image-2.1-Turbo 的 8-step 专用 sigma 表不匹配 → 去噪分配错位
- turbo sigma 表:`1.0, 0.978453, 0.95418, 0.926626, 0.89508, 0.845148, 0.704534, 0.414568, 0`
- 修复 1(`aiShared.ts` 本机模板):KSampler 换为
  `CFGGuider(cfg=1)` + `KSamplerSelect(euler)` + `RandomNoise(noise_seed)` + `ManualSigmas(turbo 表)`
  → `SamplerCustomAdvanced`;`VAEDecode.samples` 改指 SamplerCustomAdvanced
- 修复 2(`characterSheetComfy.ts` text-only):采样器识别 `SamplerCustomAdvanced`;
  positive/negative 经 `guider`(CFGGuider) 解析;编码器回写(`wire`)指向 guider,
  不给采样器节点塞死键
- 种子注入:`aiGenerator` 同时处理 `seed` 与 `noise_seed`,RandomNoise 被前端随机种子覆盖
- 验证:探针 34 断言 ALL PASS(2.1 三图/二图模板 text-only、2509 KSampler 回归、
  无采样器报错);浏览器刷新后需在设置里**重选** `qwen21_local_3img` 预设
  (localStorage 旧 workflowJson 仍是 KSampler 版)

## 九、角色卡模式服装槽误报 + 合成台分辨率(2026-12-31)

- 现象:合成台切到**角色卡模式(角色卡+姿势)**,`qwen21_local` 工作流点生成,
  报「请先选择或上传:服装。这些槽位已绑定工作流节点。」
- 根因:角色卡模式 UI 只有角色卡+姿势两槽,但 `costumeNodeId=17` 仍绑定且
  forweb 的 LoadImage 无空值 → `studio.tsx missingReferences` 与
  `generateWithComfyUi missingSlots` 双层都判服装缺失
- 修复 1(`studio.tsx`):角色卡模式不列服装缺失
- 修复 2(`aiGenerator.ts`):角色卡模式下服装槽整链摘除——断开所有指向服装槽的连线
  → 连线被断光的纯中转节点并入 doomed → 迭代至稳定 → 删除;编码器因仍有其他连线
  不会误伤(第一版朴素闭包会把编码器连 CFGGuider→Sampler→Save 整条拖挂,node 模拟抓到)
- 加固(`characterSheetComfy.ts`):0 参考分支删 LoadImage 后做**输出反向可达性剪枝**
  (盘上 forweb 新增的缩放中转 20/21/22 不再悬空)
- 同步(`aiShared.ts`):内嵌兜底模板与盘上 `workflows/forweb.json` 对齐
  (16 节点旧版 → 19 节点带缩放链版)
- 合成台分辨率:合成台 comfy 路径无画幅字段,出图尺寸由 latent 写死(1536×1024);
  **拍板走 `parameterOverrides`**——设置→高级参数面板里 `EmptyLatentImage` 的
  width/height 是 schema INT 控件,改值即被提交前的 `applyWorkflowOverrides` 写回;
  注意 override 按 `workflowIdentity` 绑定,工作流内容变更后需重设

## 十、参考图不足 3 张的空槽剪枝(2026-12-31)

- 现象:传 1 张参考图,末位补齐规则把同一张图填进 3 个 LoadImage(人像/服装/姿势)
- 修复(`characterSheetComfy.ts` `patchSheetTemplate`):1~3 张改 1:1 映射;槽位不足时
  断 TE 的 `images.image_N` 链接 → 失连的 LoadImage/缩放中转并入 doomed 迭代摘除 →
  删孤立节点;缺槽节点号返回 `'none'`,`generateWithComfyUi` 按 nodeId 跳过该槽;
  recipe 侧 costume/pose 同规则给 null
- 依据:`TextEncodeQwenImage21.images` 为 Autogrow(min=0),`images.*` 链接可安全摘除
- 同步:脚本侧 `drama-chain/scripts/gen-charcards.mjs` `patchSheetTemplate0` 同规则
  (新增 `--dump 目录` 落盘打补丁后的工作流便于核对);1 参考 E2E 验证通过
