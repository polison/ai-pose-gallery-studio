import type { RecipeState } from '@/types/gallery'
import { uploadedReferences } from '@/lib/recipeImages'
import { COMFYUI_WORKFLOW_TEMPLATES, DEFAULT_COMFY_PRESET, PROVIDER_META } from './aiShared'
import { generateWithComfyUi, type GenerateCharacterSheetParams } from './aiGenerator'

export interface CharacterSheetComfyResult {
  imageUrl: string
  modelUsed: string
  providerUsed: 'comfyui'
}

/** 纯文生图（0 参考图）输出尺寸：16 的倍数、约 1.5 百万像素（Qwen 2.1 舒适区），跟随角色卡画幅 */
const TEXT_ONLY_SIZES: Record<'3:2' | '16:9' | '4:3', [number, number]> = {
  '3:2': [1536, 1024],
  '16:9': [1664, 928],
  '4:3': [1440, 1088],
}

/** Qwen 系「图 + 文」混合编码器（image 输入可选）；纯文生图时退化为普通 CLIPTextEncode */
const EDIT_ENCODERS = new Set(['TextEncodeQwenImageEditPlus', 'TextEncodeQwenImageEdit'])

/** 桥接模板路由：ai-pose-gallery-studio 的 /posestudio/template/charsheet */
const TEMPLATE_ROUTE = '/posestudio/template/charsheet'

function linkTargets(inputs: unknown): string[] {
  if (!inputs || typeof inputs !== 'object') return []
  const out: string[] = []
  for (const v of Object.values(inputs)) {
    if (Array.isArray(v) && typeof v[0] === 'string' && /^\d+$/.test(String(v[0]))) out.push(String(v[0]))
  }
  return out
}

/**
 * 0 参考图 → 纯文生图工作流变体（沿用 character-refs skill 的锚点出图方案）。
 *
 * 不认死节点 ID，对任意 Qwen 系 API 格式工作流通用：
 * - 从 KSampler / SamplerCustomAdvanced（经 guider 的 positive/negative）顺 ReferenceLatent 链回溯到文本编码器，
 *   TextEncodeQwenImageEdit(Plus) 替换为普通 CLIPTextEncode（保留 clip 与 prompt 注入位）；
 *   多路输出编码器（TextEncodeQwenImage21:0=positive/1=negative）保留原输出槽；
 * - 潜变量若来自 VAEEncode/ImageScale 参考链，改接 EmptySD3LatentImage（Qwen 潜变量 16 通道，
 *   EmptyLatentImage 的 4 通道对不上）；
 * - 潜变量若来自 TextEncodeQwenImage21（Qwen 2.1 工作流，64 通道 latent + 第 2 路输出）：
 *   保留该 latent 输出不替换，编码器改为 resolution=0、去掉 vae 输入、清掉 images.image_*，
 *   并补一个 EmptyImage(width×height) 占位接入 images.image_1（分辨率即出图尺寸）；
 * - 最后从采样器与加载器根节点做可达性遍历，剪掉 LoadImage/ReferenceLatent 等孤立节点。
 */
function buildTextOnlyWorkflow(
  workflow: Record<string, any>,
  width: number,
  height: number,
): Record<string, any> {
  const wf = JSON.parse(JSON.stringify(workflow)) as Record<string, any>
  const ids = Object.keys(wf)
  const samplers = ids.filter((id) => {
    const ct = wf[id]?.class_type
    return ct === 'SamplerCustomAdvanced' || (ct === 'KSampler' && !!wf[id]?.inputs?.positive)
  })
  if (samplers.length !== 1) {
    throw new Error(
      'ComfyUI 0 参考图纯文生图：工作流里没找到唯一的 KSampler / SamplerCustomAdvanced 节点；' +
        '请上传至少 1 张参考图（角色三视图或角色照）走参考图路径，或在设置中修正工作流',
    )
  }
  const sid = samplers[0]

  const traceEncoder = (link: unknown): [string, number] | null => {
    const id = Array.isArray(link) ? String(link[0]) : null
    const slot = Array.isArray(link) && typeof link[1] === 'number' ? link[1] : 0
    if (!id || !wf[id]) return null
    const ct = wf[id].class_type
    if (EDIT_ENCODERS.has(ct)) return [id, 0]
    if (ct === 'ReferenceLatent') return traceEncoder(wf[id].inputs?.conditioning)
    // CLIPTextEncode 等普通文本编码器：已是终点;
    // TextEncodeQwenImage21 等多路输出编码器:保留原输出槽(positive=0 / negative=1)
    return [id, slot]
  }

  let posLink = wf[sid].inputs.positive
  let negLink = wf[sid].inputs.negative
  let wire = wf[sid]
  if (wf[sid].class_type === 'SamplerCustomAdvanced') {
    // SamplerCustomAdvanced 的 positive/negative 挂在 guider（CFGGuider）上
    const gid = Array.isArray(wf[sid].inputs.guider) ? String(wf[sid].inputs.guider[0]) : ''
    const guider = gid ? wf[gid] : null
    if (guider) {
      posLink = guider.inputs.positive
      negLink = guider.inputs.negative
      wire = guider
    }
  }
  const pos = traceEncoder(posLink)
  const neg = traceEncoder(negLink)
  for (const eid of [pos, neg]) {
    if (eid && EDIT_ENCODERS.has(wf[eid[0]].class_type)) {
      wf[eid[0]] = { class_type: 'CLIPTextEncode', inputs: { clip: wf[eid[0]].inputs.clip, text: '' } }
    }
  }
  if (pos) wire.inputs.positive = [pos[0], pos[1]]
  if (neg) wire.inputs.negative = [neg[0], neg[1]]

  const latId = Array.isArray(wf[sid].inputs.latent_image) ? String(wf[sid].inputs.latent_image[0]) : null
  const latNode = latId ? wf[latId] : null
  const latIsEmpty = !!latNode && /^Empty\w*Latent/i.test(String(latNode.class_type))
  const latIs21 = !!latNode && latNode.class_type === 'TextEncodeQwenImage21'
  if (latIs21) {
    // Qwen 2.1:编码器自带 64 通道 latent 输出（[节点, 2]），保留不替换。
    // 改编码器为「无参考图」模式:resolution=0 按占位图比例出 latent;删 vae 输入(不再注入 ref_latents);
    // 清掉 images.image_* 占位引用，补一个 EmptyImage 当尺寸占位图。
    const enc = latNode as any
    enc.inputs.resolution = 0
    delete enc.inputs.vae
    for (const key of Object.keys(enc.inputs)) {
      if (key.startsWith('images.image_')) delete enc.inputs[key]
    }
    let i = 90
    while (wf[String(i)]) i += 1
    wf[String(i)] = {
      class_type: 'EmptyImage',
      inputs: { width, height, batch_size: 1, color: 0 },
      _meta: { title: '纯文生图尺寸占位 (EmptyImage)' },
    }
    enc.inputs['images.image_1'] = [String(i), 0]
  } else if (!latIsEmpty) {
    let i = 90
    while (wf[String(i)]) i += 1
    wf[String(i)] = { class_type: 'EmptySD3LatentImage', inputs: { width, height, batch_size: 1 } }
    wf[sid].inputs.latent_image = [String(i), 0]
  }

  // 可达性剪枝：从 KSampler 与模型/编码器根节点出发，删掉不再可达的 LoadImage、ImageScale、
  // VAEEncode、ReferenceLatent 等节点
  const keep = new Set<string>()
  const visit = (id: string) => {
    if (keep.has(id)) return
    keep.add(id)
    for (const t of linkTargets(wf[id]?.inputs)) visit(t)
  }
  visit(sid)
  for (const id of ids) {
    const ct = wf[id]?.class_type
    if (ct === 'CLIPLoader' || ct === 'UNETLoader' || ct === 'VAELoader') visit(id)
  }
  // 输出链保留：剪枝只沿「输入引用」方向走，而 SaveImage / PreviewImage 是输出节点，
  // 没有任何节点引用它们，会被误删，导致 ComfyUI 报 prompt_no_outputs（工作流没有输出节点）。
  // 因此把输出节点及其上游（通常只有 VAEDecode）也标记为保留。
  for (const id of ids) {
    const ct = wf[id]?.class_type
    if (ct === 'SaveImage' || ct === 'PreviewImage') visit(id)
  }
  for (const id of ids) if (!keep.has(id)) delete wf[id]
  return wf
}

/** 桥接模板路由：读盘每请求一次（no-cache），改 json 即生效，免重构建前端 */
async function fetchComfySheetTemplate(
  baseUrl: string,
  apiKey: string,
): Promise<Record<string, any> | null> {
  const headers = new Headers()
  if (apiKey.trim()) headers.set('Authorization', `Bearer ${apiKey.trim()}`)
  const res = await fetch(`${baseUrl}${TEMPLATE_ROUTE}`, { headers })
  if (!res.ok) return null
  const json = await res.json()
  if (!json || typeof json !== 'object' || Array.isArray(json) || !Object.keys(json).length) return null
  return json as Record<string, any>
}

function findEncoderNodeId(wf: Record<string, any>): string | null {
  for (const id of Object.keys(wf)) {
    const ct = wf[id]?.class_type
    if (ct === 'TextEncodeQwenImage21' || EDIT_ENCODERS.has(ct)) return id
  }
  return null
}

function findLatentNodeId(wf: Record<string, any>): string | null {
  for (const id of Object.keys(wf)) {
    const ct = wf[id]?.class_type
    if (ct === 'EmptyLatentImage' || ct === 'EmptySD3LatentImage') return id
  }
  return null
}

function findImageSlotIds(wf: Record<string, any>): string[] {
  return Object.keys(wf)
    .filter((id) => wf[id]?.class_type === 'LoadImage')
    .sort((a, b) => Number(a) - Number(b))
}

interface PatchedSheetTemplate {
  workflow: Record<string, any>
  promptNodeId: string
  portraitNodeId: string
  costumeNodeId: string
  poseNodeId: string
}

/**
 * forweb 模板契约补丁：
 * - prompt / seed 不在此处理：generateWithComfyUi 按 promptNodeId 与 randomizeSeed 注入；
 * - 画幅：写回 latent 节点 width/height；
 * - 0 参考图：清掉 TE 的 images.* 输入并删 LoadImage 节点（纯文路，零 vision tokens；
 *   不再用黑 EmptyImage 占位——那会把黑图送进 vision 序列污染 conditioning）；
 * - 1~3 参考图：槽位 1:1 映射，返回 人像/服装/姿势 三个节点号供上传映射；
 *   槽位不足 3 个时剪掉空槽（断 TE 链、摘 LoadImage/缩放链），缺槽返回 'none'。
 */
function patchSheetTemplate(
  workflow: Record<string, any>,
  refCount: number,
  width: number,
  height: number,
): PatchedSheetTemplate {
  const wf = JSON.parse(JSON.stringify(workflow)) as Record<string, any>
  const enc = findEncoderNodeId(wf)
  if (!enc || !wf[enc]?.inputs) {
    throw new Error('[ComfyUI] 模板工作流里没有文本编码器节点（TextEncodeQwenImage21 / Edit 系）')
  }
  const latent = findLatentNodeId(wf)
  if (latent && wf[latent]?.inputs) {
    wf[latent].inputs.width = width
    wf[latent].inputs.height = height
  }
  const slots = findImageSlotIds(wf)
  if (!refCount) {
    for (const key of Object.keys(wf[enc].inputs)) {
      if (key.startsWith('images.')) delete wf[enc].inputs[key]
    }
    for (const id of slots) delete wf[id]
    // 从保存/预览节点反向可达性剪枝:缩放中转等悬空节点随 LoadImage 一并清掉
    const keep = new Set<string>()
    const stack = Object.keys(wf).filter((id) => /^(Save|Preview)/i.test(wf[id]?.class_type ?? ''))
    while (stack.length) {
      const id = stack.pop()!
      if (keep.has(id) || !wf[id]) continue
      keep.add(id)
      for (const link of Object.values(wf[id].inputs ?? {})) {
        if (Array.isArray(link) && wf[String(link[0])]) stack.push(String(link[0]))
      }
    }
    for (const id of Object.keys(wf)) if (!keep.has(id)) delete wf[id]
    return {
      workflow: wf,
      promptNodeId: enc,
      portraitNodeId: 'none',
      costumeNodeId: 'none',
      poseNodeId: 'none',
    }
  }
  if (!slots.length) {
    throw new Error('[ComfyUI] 模板工作流里没有 LoadImage 参考槽，无法映射上传的参考图')
  }
  // 1~3 参考图:槽位 1:1 映射;槽位不足时剪掉空槽而非末位补齐——
  // 断 TE 的 images.image_N 链接 → 摘除 LoadImage/缩放链(定点迭代)→ 删孤立节点;
  // 缺槽返回 'none',generateWithComfyUi 按 nodeId='none' 跳过该槽(不再同图喂满三节点)。
  const active = slots.slice(0, Math.min(slots.length, refCount))
  if (active.length < slots.length) {
    const doomed = new Set<string>(slots.slice(active.length))
    const touched = new Set<string>()
    const dropLinks = () => {
      for (const [id, node] of Object.entries<any>(wf)) {
        for (const [key, link] of Object.entries(node?.inputs ?? {})) {
          if (Array.isArray(link) && doomed.has(String(link[0]))) {
            delete node.inputs[key]
            touched.add(id)
          }
        }
      }
    }
    dropLinks()
    let changed = true
    while (changed) {
      changed = false
      for (const id of [...touched]) {
        if (doomed.has(id)) continue
        const hasLinks = Object.values(wf[id]?.inputs ?? {}).some((link) => Array.isArray(link))
        if (!hasLinks) {
          doomed.add(id)
          dropLinks()
          changed = true
        }
      }
    }
    for (const id of doomed) delete wf[id]
  }
  return {
    workflow: wf,
    promptNodeId: enc,
    portraitNodeId: active[0] ?? 'none',
    costumeNodeId: active[1] ?? 'none',
    poseNodeId: active[2] ?? 'none',
  }
}

/**
 * 角色卡创作台 → ComfyUI 本地出图。
 *
 * 图来源三级优先：
 * 1. 桥接模板 /posestudio/template/charsheet（forweb 契约，edit 模式全开）→ 打补丁注入；
 * 2. 设置里用户粘贴的自定义工作流（cp.workflowJson）；
 * 3. 仓库预设 COMFYUI_WORKFLOW_TEMPLATES[DEFAULT_COMFY_PRESET]。
 *
 * 参考图规则（复用合成台 generateWithComfyUi 链路：上传 → 注入节点 → 随机种子 → /prompt → WebSocket 跟踪）：
 * - 0 张：模板路清 TE images.* + 删 LoadImage（纯文路）；兜底路走 buildTextOnlyWorkflow 变体；
 * - 1~3 张：映射为 人像/服装/姿势 槽位 1:1，不足时空槽剪枝（缺槽 nodeId='none'）；超过 3 张忽略。
 * 画幅跟随所选比例（写回 latent 节点）。
 */
export async function generateCharacterSheetComfy(
  params: GenerateCharacterSheetParams,
): Promise<CharacterSheetComfyResult> {
  const { prompt, referenceUrls, aspectRatio, config } = params
  const pCfg = config.providers.comfyui
  const baseUrl = (pCfg.baseUrl.trim() || PROVIDER_META.comfyui.defaultBaseUrl).replace(/\/+$/, '')
  const apiKey = pCfg.apiKey.trim()

  const cp = config.comfyuiParams
  const tpl = COMFYUI_WORKFLOW_TEMPLATES[DEFAULT_COMFY_PRESET]
  const refs = referenceUrls.map((u) => u.trim()).filter(Boolean)
  const [width, height] = TEXT_ONLY_SIZES[aspectRatio] ?? TEXT_ONLY_SIZES['3:2']

  // 1. 桥接模板（forweb 契约）；设置里粘了自定义工作流时以自定义优先
  // 1. 桥接模板(forweb 契约):仅 qwen21_local 预设走此路;
  //    路由优先(读盘 workflows/forweb.json,改即生效),路由缺失落预设内嵌模板;
  //    官方命名预设与 custom 均保持原逻辑(workflowJson 原样)。
  if (cp.workflowPreset === 'qwen21_local') {
    const template = (await fetchComfySheetTemplate(baseUrl, apiKey).catch(() => null)) ?? tpl.workflow
    const patched = patchSheetTemplate(template, refs.length, width, height)
    // 缺槽已在 patchSheetTemplate 剪掉(缺槽 nodeId='none'),recipe 同规则给 null
    const recipe: RecipeState = {
      portrait: refs[0] ? uploadedReferences('character_sheet', refs[0], 0, 0, 0).portrait : null,
      costume: refs[1] ? uploadedReferences('character_sheet', refs[1], 0, 0, 0).costume : null,
      pose: refs[2] ? uploadedReferences('character_sheet', refs[2], 0, 0, 0).pose : null,
    }
    const res = await generateWithComfyUi({
      recipe,
      prompt,
      config: {
        ...config,
        comfyuiParams: {
          ...cp,
          workflowJson: JSON.stringify(patched.workflow),
          promptNodeId: patched.promptNodeId,
          portraitNodeId: patched.portraitNodeId,
          costumeNodeId: patched.costumeNodeId,
          poseNodeId: patched.poseNodeId,
          stitchedNodeId: 'none',
        },
      },
      baseUrl,
      apiKey,
    })
    return { imageUrl: res.imageUrl, modelUsed: res.modelUsed, providerUsed: 'comfyui' }
  }

  // 2/3. 自定义工作流或仓库预设（兜底路：0 参考图走 buildTextOnlyWorkflow 变体）
  const workflowJson = cp.workflowJson.trim() || JSON.stringify(tpl.workflow)
  const pick = (id: string, fallback: string) => (id && id !== 'none' ? id : fallback)
  const promptNodeId = pick(cp.promptNodeId, tpl.defaults.promptNodeId)

  let finalWorkflowJson = workflowJson
  let finalPromptNodeId = promptNodeId
  let recipe: RecipeState

  if (!refs.length) {
    const textOnly = buildTextOnlyWorkflow(JSON.parse(workflowJson) as Record<string, any>, width, height)
    finalWorkflowJson = JSON.stringify(textOnly)
    // text-only 改写后节点可能被剪掉/换号:promptNodeId 指不到带 prompt 字段的节点时,
    // 在最终工作流里找第一个带提示词字段的节点兜底(否则提示词注入不到,出空图)
    if (!textOnly[promptNodeId]?.inputs) {
      const fallback = Object.values(textOnly).find((node: any) =>
        ['prompt', 'text', 'string', 'positive'].some((field) => typeof node?.inputs?.[field] === 'string'),
      )
      if (fallback) {
        finalPromptNodeId = Object.keys(textOnly).find(
          (id) => textOnly[id] === fallback,
        )!
      }
    }
    recipe = { portrait: null, costume: null, pose: null }
  } else {
    const last = refs[refs.length - 1]
    const costumeRef = refs[1] ?? last
    const poseRef = refs[2] ?? last
    recipe = {
      portrait: uploadedReferences('character_sheet', refs[0], 0, 0, 0).portrait,
      costume: uploadedReferences('character_sheet', costumeRef, 0, 0, 0).costume,
      pose: uploadedReferences('character_sheet', poseRef, 0, 0, 0).pose,
    }
  }

  const res = await generateWithComfyUi({
    recipe,
    prompt,
    config: {
      ...config,
      comfyuiParams: {
        ...cp,
        workflowJson: finalWorkflowJson,
        promptNodeId: finalPromptNodeId,
        portraitNodeId: refs.length ? pick(cp.portraitNodeId, tpl.defaults.portraitNodeId) : 'none',
        costumeNodeId: refs.length ? pick(cp.costumeNodeId, tpl.defaults.costumeNodeId) : 'none',
        poseNodeId: refs.length ? pick(cp.poseNodeId, tpl.defaults.poseNodeId) : 'none',
        stitchedNodeId: 'none',
      },
    },
    baseUrl,
    apiKey,
  })

  return { imageUrl: res.imageUrl, modelUsed: res.modelUsed, providerUsed: 'comfyui' }
}