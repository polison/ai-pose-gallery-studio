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

/**
 * 角色卡创作台 → ComfyUI 本地出图。
 *
 * 复用合成台的 generateWithComfyUi 链路:上传参考图 → 注入提示词 → 随机种子 → /prompt 提交 → WebSocket 跟踪。
 * 0 张参考图:纯文生图——工作流转 text-only 变体（见 buildTextOnlyWorkflow），画幅跟随所选比例。
 * 1~3 张参考图:槽位映射为 人像/服装/姿势;不足 3 张时用末位补齐
 * (Qwen Image Edit 2509 三图工作流只有三个人像/服装/姿势参考槽)。超过 3 张的参考图忽略。
 * 输出画幅跟随第 3 张参考图(工作流的 ImageScaleToTotalPixels 按姿势参考决定输出尺寸)。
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
  const workflowJson = cp.workflowJson.trim() || JSON.stringify(tpl.workflow)
  const pick = (id: string, fallback: string) => (id && id !== 'none' ? id : fallback)
  const promptNodeId = pick(cp.promptNodeId, tpl.defaults.promptNodeId)

  const refs = referenceUrls.map((u) => u.trim()).filter(Boolean)

  let finalWorkflowJson = workflowJson
  let finalPromptNodeId = promptNodeId
  let recipe: RecipeState

  if (!refs.length) {
    const [width, height] = TEXT_ONLY_SIZES[aspectRatio] ?? TEXT_ONLY_SIZES['3:2']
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