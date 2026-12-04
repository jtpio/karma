#!/usr/bin/env python3
"""
Export the Unity 4.3 project to JSON and web-friendly assets.

The Unity scenes, prefabs and materials are binary files. UnityPy reads
them with their type trees, so no Unity install is needed.
"""
import base64
import json
import os
import re
import shutil
import struct
import sys

import UnityPy
from PIL import Image
from UnityPy.helpers.MeshHelper import MeshHandler

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
UNITY = os.path.join(REPO, "karma")
OUT = os.path.join(REPO, "web", "public", "data")

BUILTIN_DEFAULT = "0000000000000000e000000000000000"
BUILTIN_EXTRA = "0000000000000000f000000000000000"
BUILTIN_MESHES = {10202: "Cube", 10206: "Cylinder", 10207: "Sphere", 10208: "Capsule", 10209: "Plane", 10210: "Quad"}
BUILTIN_SHADERS = {7: "Diffuse", 30: "Transparent/Diffuse", 10604: "Nature/Tree Creator Bark Optimized",
                   10605: "Nature/Tree Creator Leaves Optimized", 10708: "VertexLit"}
FBX_CLASS = {1: "GameObject", 4: "Transform", 21: "Material", 23: "MeshRenderer", 33: "MeshFilter", 43: "Mesh",
             74: "AnimationClip", 95: "Animator", 111: "Animation", 137: "SkinnedMeshRenderer"}
DROP_KEYS = {"m_ObjectHideFlags", "m_PrefabParentObject", "m_PrefabInternal", "m_GameObject", "m_EditorHideFlags",
             "m_EditorClassIdentifier"}
IMAGE_EXT = {".png", ".psd", ".tif", ".tiff", ".jpg", ".jpeg", ".tga", ".bmp"}


def slug(path):
    return re.sub(r"[^A-Za-z0-9_.-]+", "_", path)


def guid_str(g):
    if isinstance(g, (bytes, bytearray)):
        return "".join(f"{b & 0xF:x}{b >> 4:x}" for b in g)
    return str(g)


FBX_TIME_MODES = {1: 120, 2: 100, 3: 60, 4: 50, 5: 48, 6: 30, 7: 30, 8: 29.97, 9: 29.97, 10: 25, 11: 24,
                  12: 1000, 13: 23.976, 15: 96, 16: 72, 17: 59.94, 18: 119.88}


def fbx_frame_rate(path):
    """
    Frame rate of a binary FBX file, from GlobalSettings TimeMode (Unity counts clip frames in it).
    """
    data = open(path, "rb").read()

    def prop(name):
        i = data.find(b"S" + struct.pack("<I", len(name)) + name)
        if i < 0:
            return None
        j = i + 5 + len(name)
        value = None
        for _ in range(5):
            t = data[j:j + 1]
            if t == b"S":
                n = struct.unpack("<I", data[j + 1:j + 5])[0]
                j += 5 + n
            elif t == b"I":
                value = struct.unpack("<i", data[j + 1:j + 5])[0]
                j += 5
            elif t == b"D":
                value = struct.unpack("<d", data[j + 1:j + 9])[0]
                j += 9
            else:
                break
        return value

    mode = prop(b"TimeMode")
    if mode == 14:
        return prop(b"CustomFrameRate") or 24
    return FBX_TIME_MODES.get(mode, 24)


def read_meta(path):
    """
    Parse the bits of a Unity 4 .meta file that the web build needs.
    """
    meta = {"recycle": {}, "clips": [], "raw": ""}
    try:
        text = open(path + ".meta", encoding="utf-8", errors="ignore").read()
    except FileNotFoundError:
        return meta
    meta["raw"] = text
    m = re.search(r"guid: (\w+)", text)
    meta["guid"] = m and m.group(1)
    block = re.search(r"fileIDToRecycleName:\n((?:    .*\n)+)", text)
    if block:
        for line in block.group(1).splitlines():
            k, _, v = line.strip().partition(": ")
            meta["recycle"][int(k)] = v
    for clip in re.finditer(r"- serializedVersion: \d+\n\s+name: (.*)\n\s+takeName: (.*)\n\s+firstFrame: (.*)\n"
                            r"\s+lastFrame: (.*)\n\s+wrapMode: (.*)\n", text):
        meta["clips"].append({"name": clip.group(1), "take": clip.group(2), "firstFrame": float(clip.group(3)),
                              "lastFrame": float(clip.group(4)), "wrapMode": int(clip.group(5))})
    for key in ("globalScale", "maxTextureSize", "wrapMode", "3D", "animationType", "animationWrapMode"):
        m = re.search(rf"^\s+{re.escape(key)}: (.*)$", text, re.M)
        if m:
            meta[key] = float(m.group(1))
    return meta


class Exporter:
    def __init__(self):
        self.guid2path = {}
        for dp, _, files in os.walk(os.path.join(UNITY, "Assets")):
            for f in files:
                if f.endswith(".meta"):
                    m = re.search(r"guid: (\w+)", open(os.path.join(dp, f), errors="ignore").read())
                    if m:
                        self.guid2path[m.group(1)] = os.path.relpath(os.path.join(dp, f[:-5]), UNITY)
        self.files = {}
        self.materials = {}
        self.textures = {}
        self.audio = {}
        self.fbx = {}
        self.fonts = {}
        self.meshes = {}
        self.terrains = {}
        self.prefabs = {}
        self.prefab_maps = {}
        self.prefab_data = {}

    def load(self, rel):
        if rel not in self.files:
            env = UnityPy.load(os.path.join(UNITY, rel))
            self.files[rel] = list(env.files.values())[0]
        return self.files[rel]

    # ---------------------------------------------------------------- refs
    def resolve(self, sf, rel, pptr, local):
        fid, pid = pptr["m_FileID"], pptr["m_PathID"]
        if pid == 0:
            return None
        if fid == 0:
            return local(pid) if local else self.asset_ref(rel, pid)
        ext = sf.externals[fid - 1]
        g = guid_str(ext.guid)
        if g == BUILTIN_DEFAULT:
            if pid in BUILTIN_MESHES:
                return {"builtin": BUILTIN_MESHES[pid]}
            return {"builtin": f"default:{pid}"}
        if g == BUILTIN_EXTRA:
            return {"builtin": f"extra:{pid}"}
        path = self.guid2path.get(g)
        if path is None:
            return {"missing": g, "pathID": pid}
        return self.asset_ref(path, pid)

    def asset_ref(self, path, pid):
        ext = os.path.splitext(path)[1].lower()
        if ext == ".fbx":
            meta = read_meta(os.path.join(UNITY, path))
            self.export_fbx(path, meta)
            return {"fbx": path, "type": FBX_CLASS.get(pid // 100000, str(pid // 100000)),
                    "name": meta["recycle"].get(pid, str(pid))}
        if ext == ".mat":
            return {"mat": self.export_material(path)}
        if ext in IMAGE_EXT:
            return {"tex": self.export_texture(path)}
        if ext in (".mp3", ".wav", ".ogg"):
            return {"audio": self.export_audio(path)}
        if ext == ".ttf":
            return {"font": self.export_font(path)}
        if ext in (".cs", ".js"):
            return {"script": os.path.splitext(os.path.basename(path))[0]}
        if ext == ".shader":
            return {"shader": path}
        if ext == ".prefab":
            key = self.export_prefab(path)
            loc = self.prefab_maps[path].get(pid)
            if loc is not None:
                return {"prefab": key, **loc}
            return self.internal_asset(path, pid)
        if ext in (".asset", ".unity"):
            return self.internal_asset(path, pid)
        return {"asset": path, "pathID": pid}

    def internal_asset(self, path, pid):
        sf = self.load(path)
        obj = sf.objects.get(pid)
        if obj is None:
            return {"asset": path, "pathID": pid}
        kind = obj.type.name
        if kind == "Material":
            return {"mat": self.export_material(path, pid)}
        if kind == "Mesh":
            return {"mesh": self.export_mesh(path, pid)}
        if kind == "TerrainData":
            return {"terrain": self.export_terrain(path, pid)}
        if kind == "Texture2D":
            return {"tex": self.export_texture2d(path, pid)}
        return {"asset": path, "pathID": pid, "kind": kind}

    def convert(self, value, sf, rel, local):
        if isinstance(value, dict):
            if set(value) == {"m_FileID", "m_PathID"}:
                return self.resolve(sf, rel, value, local)
            return {k: self.convert(v, sf, rel, local) for k, v in value.items() if k not in DROP_KEYS}
        if isinstance(value, (list, tuple)):
            if len(value) and all(isinstance(p, (list, tuple)) and len(p) == 2 and isinstance(p[0], dict) and "name" in p[0]
                                  for p in value):
                return {p[0]["name"]: self.convert(p[1], sf, rel, local) for p in value}
            return [self.convert(v, sf, rel, local) for v in value]
        if isinstance(value, (bytes, bytearray)):
            return base64.b64encode(value).decode()
        if isinstance(value, float) and value != value:
            return 0.0
        return value

    # ---------------------------------------------------------- hierarchy
    def export_hierarchy(self, rel):
        """
        Export all GameObjects of a scene or prefab with their components.
        """
        sf = self.load(rel)
        trees = {pid: o.read_typetree() for pid, o in sf.objects.items()}
        types = {pid: o.type.name for pid, o in sf.objects.items()}
        gos = [pid for pid, t in types.items() if t == "GameObject"]
        comps_of = {g: [] for g in gos}
        transform_of = {}
        for pid, t in trees.items():
            go = t.get("m_GameObject") if isinstance(t, dict) else None
            if go and go["m_PathID"] in comps_of:
                comps_of[go["m_PathID"]].append(pid)
                if types[pid] == "Transform":
                    transform_of[go["m_PathID"]] = pid
        go_of_transform = {v: k for k, v in transform_of.items()}

        order = []

        def visit(g):
            order.append(g)
            for c in trees[transform_of[g]]["m_Children"]:
                visit(go_of_transform[c["m_PathID"]])

        roots = [g for g in gos if g in transform_of and trees[transform_of[g]]["m_Father"]["m_PathID"] == 0]
        for r in roots:
            visit(r)
        index = {g: i for i, g in enumerate(order)}
        loc = {}
        for g in order:
            loc[g] = {"o": index[g]}
            k = 0
            for c in comps_of[g]:
                if types[c] == "Transform":
                    loc[c] = {"o": index[g]}
                else:
                    loc[c] = {"o": index[g], "c": k}
                    k += 1
        if rel.endswith(".prefab"):
            self.prefab_maps[rel] = loc

        def local(pid):
            if pid in loc:
                return loc[pid]
            return self.internal_asset(rel, pid)

        objects = []
        for g in order:
            go = trees[g]
            tr = trees[transform_of[g]]
            p, q, s = tr["m_LocalPosition"], tr["m_LocalRotation"], tr["m_LocalScale"]
            father = tr["m_Father"]["m_PathID"]
            entry = {
                "name": go["m_Name"],
                "parent": index[go_of_transform[father]] if father else None,
                "active": bool(go["m_IsActive"]),
                "layer": go["m_Layer"],
                "tag": go.get("m_TagString", "Untagged"),
                "static": go.get("m_StaticEditorFlags", 0),
                "t": [p["x"], p["y"], p["z"], q["x"], q["y"], q["z"], q["w"], s["x"], s["y"], s["z"]],
                "components": [],
            }
            src = go.get("m_PrefabParentObject")
            if src and src["m_FileID"]:
                ref = self.resolve(sf, rel, src, None)
                if ref and "fbx" in ref:
                    entry["fbxNode"] = {"fbx": ref["fbx"], "name": ref["name"]}
                elif ref and "prefab" in ref and "o" in ref:
                    # Nested prefab: follow it down to the FBX node it came from.
                    node = self.prefab_data[ref["prefab"]]["objects"][ref["o"]].get("fbxNode")
                    if node:
                        entry["fbxNode"] = node
            for c in comps_of[g]:
                if types[c] == "Transform":
                    continue
                data = self.convert(trees[c], sf, rel, local)
                ctype = types[c]
                if ctype == "MonoBehaviour":
                    script = data.pop("m_Script", None) or {}
                    if script.get("builtin") == "default:12000":
                        ctype = "Terrain"
                    else:
                        ctype = script.get("script", str(script))
                data.pop("m_Name", None)
                entry["components"].append({"type": ctype, **data})
            objects.append(entry)

        settings = {}
        for pid, t in types.items():
            if t in ("RenderSettings", "NavMeshSettings"):
                settings[t] = self.convert(trees[pid], sf, rel, local)
        return {"source": rel, "settings": settings, "objects": objects}

    def export_scene(self, rel):
        data = self.export_hierarchy(rel)
        name = os.path.splitext(os.path.basename(rel))[0]
        self.write(f"scenes/{name}.json", data)
        return name

    def export_prefab(self, rel):
        key = f"prefabs/{slug(os.path.splitext(rel)[0].replace('Assets/', ''))}.json"
        if rel not in self.prefabs:
            self.prefabs[rel] = key
            data = self.export_hierarchy(rel)
            self.prefab_data[key] = data
            self.write(key, data)
        return key

    # -------------------------------------------------------------- assets
    def export_material(self, rel, pid=None):
        key = rel if pid is None else f"{rel}#{pid}"
        if key in self.materials:
            return key
        self.materials[key] = None
        sf = self.load(rel)
        obj = sf.objects[pid] if pid else next(o for o in sf.objects.values() if o.type.name == "Material")
        t = obj.read_typetree()
        shader = self.resolve(sf, rel, t["m_Shader"], None) or {}
        if "builtin" in shader:
            shader_name = BUILTIN_SHADERS.get(int(shader["builtin"].split(":")[1]), shader["builtin"])
        else:
            shader_name = shader.get("shader", "unknown")
        props = self.convert(t["m_SavedProperties"], sf, rel, None)
        self.materials[key] = {"name": t["m_Name"], "shader": shader_name, "queue": t.get("m_CustomRenderQueue", -1),
                               "textures": props.get("m_TexEnvs", {}), "floats": props.get("m_Floats", {}),
                               "colors": props.get("m_Colors", {})}
        return key

    def export_texture(self, rel):
        if rel in self.textures:
            return self.textures[rel]["url"]
        meta = read_meta(os.path.join(UNITY, rel))
        img = Image.open(os.path.join(UNITY, rel))
        img.load()
        has_alpha = img.mode in ("RGBA", "LA", "PA") or "transparency" in img.info
        img = img.convert("RGBA" if has_alpha else "RGB")
        max_size = int(meta.get("maxTextureSize", 1024))
        if max(img.size) > max_size:
            ratio = max_size / max(img.size)
            img = img.resize((max(1, round(img.width * ratio)), max(1, round(img.height * ratio))), Image.LANCZOS)
        if has_alpha and img.getchannel("A").getextrema()[0] == 255:
            has_alpha = False
            img = img.convert("RGB")
        ext = "png" if has_alpha else "jpg"
        url = f"tex/{slug(os.path.splitext(rel)[0].replace('Assets/', ''))}.{ext}"
        os.makedirs(os.path.join(OUT, "tex"), exist_ok=True)
        if ext == "png":
            img.save(os.path.join(OUT, url), optimize=True)
        else:
            img.save(os.path.join(OUT, url), quality=88)
        self.textures[rel] = {"url": url, "alpha": has_alpha, "wrap": "clamp" if meta.get("wrapMode") == 1 else "repeat",
                              "width": img.width, "height": img.height}
        return url

    def export_texture2d(self, rel, pid):
        key = f"{rel}#{pid}"
        if key in self.textures:
            return self.textures[key]["url"]
        img = self.load(rel).objects[pid].read().image
        url = f"tex/{slug(key.replace('Assets/', ''))}.png"
        os.makedirs(os.path.join(OUT, "tex"), exist_ok=True)
        img.save(os.path.join(OUT, url))
        self.textures[key] = {"url": url, "alpha": True, "wrap": "clamp", "width": img.width, "height": img.height}
        return url

    def export_audio(self, rel):
        if rel not in self.audio:
            meta = read_meta(os.path.join(UNITY, rel))
            url = f"audio/{slug(os.path.basename(rel))}"
            os.makedirs(os.path.join(OUT, "audio"), exist_ok=True)
            shutil.copy(os.path.join(UNITY, rel), os.path.join(OUT, url))
            self.audio[rel] = {"url": url, "is3D": bool(meta.get("3D", 1))}
        return self.audio[rel]["url"]

    def export_font(self, rel):
        if rel not in self.fonts:
            url = f"fonts/{slug(os.path.basename(rel))}"
            os.makedirs(os.path.join(OUT, "fonts"), exist_ok=True)
            shutil.copy(os.path.join(UNITY, rel), os.path.join(OUT, url))
            self.fonts[rel] = url
        return self.fonts[rel]

    def export_fbx(self, rel, meta):
        if rel in self.fbx:
            return
        url = f"fbx/{slug(rel.replace('Assets/', ''))}"
        os.makedirs(os.path.join(OUT, "fbx"), exist_ok=True)
        shutil.copy(os.path.join(UNITY, rel), os.path.join(OUT, url))
        self.fbx[rel] = {"url": url, "globalScale": meta.get("globalScale", 1.0), "clips": meta["clips"],
                         "legacy": meta.get("animationType", 1) == 1, "fps": fbx_frame_rate(os.path.join(UNITY, rel))}

    def export_mesh(self, rel, pid):
        key = f"{rel}#{pid}"
        if key in self.meshes:
            return self.meshes[key]
        mesh = self.load(rel).objects[pid].read()
        h = MeshHandler(mesh)
        h.process()
        tris = h.get_triangles()
        out = {
            "name": mesh.m_Name,
            "position": [c for v in h.m_Vertices for c in v],
            "normal": [c for v in (h.m_Normals or []) for c in v],
            "uv": [c for v in (h.m_UV0 or []) for c in v],
            "color": [c for v in (h.m_Colors or []) for c in v],
            "submeshes": [[i for t in sub for i in t] for sub in tris],
        }
        url = f"meshes/{slug(key.replace('Assets/', ''))}.json"
        self.write(url, out)
        self.meshes[key] = url
        return url

    def export_terrain(self, rel, pid):
        key = f"{rel}#{pid}"
        if key in self.terrains:
            return self.terrains[key]
        self.terrains[key] = None
        sf = self.load(rel)
        t = sf.objects[pid].read_typetree()
        hm = t["m_Heightmap"]
        heights = struct.pack(f"<{len(hm['m_Heights'])}h", *hm["m_Heights"])
        splat = t["m_SplatDatabase"]
        out = {
            "width": hm["m_Width"],
            "height": hm["m_Height"],
            "scale": hm["m_Scale"],
            "heights": base64.b64encode(heights).decode(),
            "splats": [{"texture": self.resolve(sf, rel, s["texture"], None), "tileSize": s["tileSize"],
                        "tileOffset": s["tileOffset"]} for s in splat["m_Splats"]],
            "alphamaps": [self.resolve(sf, rel, a, None) for a in splat["m_AlphaTextures"]],
            "trees": self.convert(t["m_DetailDatabase"]["m_TreeInstances"], sf, rel, None),
            "treePrototypes": self.convert(t["m_DetailDatabase"]["m_TreePrototypes"], sf, rel, None),
        }
        url = f"terrains/{slug(key.replace('Assets/', ''))}.json"
        self.write(url, out)
        self.terrains[key] = url
        return url

    def write(self, url, data):
        path = os.path.join(OUT, url)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            json.dump(data, f, separators=(",", ":"))

    def run(self):
        if os.path.isdir(OUT):
            shutil.rmtree(OUT)
        build = self.load("ProjectSettings/EditorBuildSettings.asset")
        scenes = next(iter(build.objects.values())).read_typetree()["m_Scenes"]
        names = [self.export_scene(s["path"]) for s in scenes if s["enabled"]]
        manifest = {"scenes": names, "materials": self.materials, "textures": {v["url"]: v for v in self.textures.values()},
                    "audio": {v["url"]: v for v in self.audio.values()}, "fbx": self.fbx, "fonts": self.fonts}
        self.write("manifest.json", manifest)
        print(f"scenes={names} prefabs={len(self.prefabs)} materials={len(self.materials)} textures={len(self.textures)} "
              f"audio={len(self.audio)} fbx={len(self.fbx)} meshes={len(self.meshes)} terrains={len(self.terrains)}")


if __name__ == "__main__":
    sys.setrecursionlimit(10000)
    Exporter().run()
