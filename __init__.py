# -*- coding: utf-8 -*-
"""
ComfyUI 桥接插件:ai-pose-gallery-studio

把 ai-pose-gallery-zh 的构建产物(dist)以子路径方式 serve 到
/posestudio/editor,并把图库的 /data /thumbs /img 一并服务化,
让前端 fetch 的绝对路径在 ComfyUI 源下直接可用。

访问地址:http://127.0.0.1:8083/posestudio/editor

纯新增文件实现,不修改 ai-pose-gallery-zh 仓库的 Python 侧;
前端侧的少量最小改动见本目录 changes/ 留底。
"""

from .studio_routes import register_studio_routes

register_studio_routes()