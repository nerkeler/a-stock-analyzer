"""交易笔记 API 路由 v2
改进：
  - 元数据：新增 created_at / updated_at（文件 mtime）
  - 全文搜索：GET /api/notes/search?q=keyword
  - 上传大小限制：默认 10MB
  - 路径安全：增强 path traversal 检测
"""
import os
from flask import Blueprint, jsonify, request, send_from_directory
from config import NOTES_DIR
from services.file_store import (
    _safe_path, _walk, _search, _read_file,
    _create_file, _update_file, _delete_path,
    _move_path, _upload_file, _get_meta, MAX_UPLOAD_SIZE,
)

notes_bp = Blueprint("notes", __name__, url_prefix="/api/notes")


# ── API ──────────────────────────────────────────────────────

@notes_bp.route("")
def tree():
    """获取文件树（含元数据）"""
    return jsonify(_walk(NOTES_DIR))


@notes_bp.route("/search")
def search():
    """全文搜索 GET /api/notes/search?q=keyword"""
    q = request.args.get("q", "").strip()
    if not q or len(q) > 100:
        return jsonify([])
    return jsonify(_search(NOTES_DIR, q))


@notes_bp.route("/<path:file_path>", methods=["GET"])
def read(file_path):
    """读取文件内容"""
    try:
        result = _read_file(NOTES_DIR, file_path)
        return jsonify(result)
    except FileNotFoundError:
        return jsonify({"error": "File not found"}), 404
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@notes_bp.route("", methods=["POST"])
def create():
    """创建文件或目录"""
    name = request.json.get("name", "").strip()
    path = request.json.get("path", "").strip()
    kind = request.json.get("type", "file")
    if not name:
        return jsonify({"error": "Name is required"}), 400
    try:
        result = _create_file(NOTES_DIR, name, path, kind)
        # 新建目录时额外创建 assets 子目录
        if kind == "dir":
            assets_path = os.path.join(path, name, "assets") if path else os.path.join(name, "assets")
            os.makedirs(_safe_path(NOTES_DIR, assets_path), exist_ok=True)
        return jsonify(result)
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except FileExistsError as e:
        return jsonify({"error": str(e)}), 409


@notes_bp.route("/<path:file_path>", methods=["PUT"])
def update(file_path):
    """写入文件内容"""
    try:
        result = _update_file(NOTES_DIR, file_path, request.json.get("content", ""))
        return jsonify(result)
    except FileNotFoundError:
        return jsonify({"error": "File not found"}), 404
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@notes_bp.route("/<path:file_path>", methods=["DELETE"])
def delete(file_path):
    """删除文件或目录"""
    try:
        result = _delete_path(NOTES_DIR, file_path)
        return jsonify({"path": result["path"]})
    except FileNotFoundError:
        return jsonify({"error": "Not found"}), 404
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@notes_bp.route("/move", methods=["POST"])
def move():
    """重命名/移动文件或目录"""
    old_path = request.json.get("old_path", "").strip()
    new_path = request.json.get("new_path", "").strip()
    if not old_path or not new_path:
        return jsonify({"error": "old_path and new_path are required"}), 400
    try:
        result = _move_path(NOTES_DIR, old_path, new_path)
        return jsonify(result)
    except FileNotFoundError:
        return jsonify({"error": "Source not found"}), 404
    except FileExistsError:
        return jsonify({"error": "Target already exists"}), 409
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@notes_bp.route("/upload", methods=["POST"])
def upload_root():
    """上传文件到根 assets 目录"""
    os.makedirs(NOTES_DIR, exist_ok=True)
    try:
        result = _upload_file(NOTES_DIR, "assets", "assets/")
        return jsonify(result)
    except ValueError as e:
        return jsonify({"error": str(e)}), 413 if "too large" in str(e) else 400


@notes_bp.route("/upload/<path:file_path>", methods=["POST"])
def upload(file_path):
    """上传文件到指定路径下的 assets 目录"""
    try:
        result = _upload_file(NOTES_DIR, os.path.join(file_path, "assets"), f"{file_path}/assets/")
        return jsonify(result)
    except ValueError as e:
        return jsonify({"error": str(e)}), 413 if "too large" in str(e) else 400


@notes_bp.route("/assets/<path:asset_path>", methods=["GET"])
def assets(asset_path):
    """静态文件服务"""
    filename = asset_path[len("assets/"):] if asset_path.startswith("assets/") else asset_path
    assets_dir = os.path.join(NOTES_DIR, "assets")
    safe = _safe_path(assets_dir, filename)
    if not os.path.isfile(safe):
        return "Not found", 404
    return send_from_directory(assets_dir, filename)