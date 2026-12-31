# -*- coding: utf-8 -*-
"""
POSE & CHARACTER Atlas 桥接路由。

- GET /posestudio/editor              → dist/index.html(SPA 入口)
- GET /posestudio/template/charsheet  → workflows/forweb.json(角色卡模板契约,每请求读盘)
- GET /posestudio/{...}               → dist/index.html(深链兜底,SPA 路由)
- /posestudio/editor-files/*          → dist 静态资源(vite base 前缀)
- /data /thumbs /img                  → 原仓库图库数据与图片

依赖:aiohttp 的 RouteTableDef.static(与 comfyui-h3-editor 的
/h3take/editor-files 同一机制)。注册顺序即匹配顺序,editor-files 静态与
模板路由必须先于深链兜底注册。
"""

from __future__ import annotations

import logging
from pathlib import Path

logger = logging.getLogger(__name__)

HERE = Path(__file__).resolve().parent
REPO = HERE.parent / "ai-pose-gallery-zh"
DIST = REPO / "dist"
INDEX = DIST / "index.html"
SHEET_TEMPLATE = HERE / "workflows" / "forweb.json"


def register_studio_routes() -> None:
    from server import PromptServer

    routes = PromptServer.instance.routes

    if not INDEX.is_file():
        logger.warning(
            "[posestudio] 未找到 %s,请先在 ai-pose-gallery-zh 执行:"
            " pnpm exec vite build -c vite.studio.config.ts",
            INDEX,
        )
        return

    from aiohttp import web

    async def editor(request):
        # SPA 入口必须每次回源校验:index.html 引用的资源是内容 hash,
        # 旧 html 缓存 + 新资源(或反之)会让局域网端整页拿到过期 chunk
        return web.FileResponse(INDEX, headers={"Cache-Control": "no-cache"})

    async def sheet_template(request):
        if not SHEET_TEMPLATE.is_file():
            return web.json_response(
                {"error": f"template not found: {SHEET_TEMPLATE}"},
                status=404,
            )
        return web.FileResponse(
            SHEET_TEMPLATE,
            headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
        )

    # 先注册静态资源与模板路由,再注册深链兜底(aiohttp 按注册顺序匹配)
    routes.static("/posestudio/editor-files/", DIST)
    routes.static("/data/", REPO / "data")
    routes.static("/thumbs/", REPO / "thumbs")
    routes.static("/img/", REPO / "img")
    routes.get("/posestudio/template/charsheet")(sheet_template)

    routes.get("/posestudio/editor")(editor)
    routes.get("/posestudio")(editor)
    routes.get("/posestudio/{name:.*}")(editor)

    logger.info(
        "[posestudio] 已挂载 /posestudio/editor + /posestudio/template/charsheet + /data /thumbs /img"
    )