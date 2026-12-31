import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useEffect } from 'react'

/**
 * /posestudio/editor 入口路由。
 *
 * ComfyUI 桥接插件(ai-pose-gallery-studio)把本 SPA 以子路径方式 serve 时,
 * 路由 basepath 为 /posestudio,浏览器打开 /posestudio/editor 会落到本路由,
 * 由它 replace 导航到首页(图库)。开发模式下 /editor 也可用。
 */
export const Route = createFileRoute('/editor')({
  component: EditorEntry,
})

function EditorEntry() {
  const router = useRouter()
  useEffect(() => {
    void router.navigate({ to: '/', replace: true })
  }, [router])
  return null
}