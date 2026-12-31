import { mergeConfig } from 'vite'
import baseConfig from './vite.config'

/**
 * ComfyUI 子路径部署的构建配置(新文件,不改 vite.config.ts)。
 *
 * base 指向桥接插件 ai-pose-gallery-studio 的静态挂载点,
 * 使 dist/index.html 的资源引用变为 /posestudio/editor-files/assets/...,
 * 由桥接插件的 routes.static 原样服务。
 *
 * 构建:pnpm exec vite build -c vite.studio.config.ts
 */
export default mergeConfig(baseConfig, {
  base: '/posestudio/editor-files/',
})