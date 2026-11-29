"""Decal Studio Import: one-click import of Decal Studio PNG exports into Blender.

Install: Edit > Preferences > Add-ons > Install from Disk (Blender 4.2+: the
drop-down arrow at the top right), pick this .py file, then tick the checkbox.

Use it from:
  * View3D > Sidebar (N) > Decal tab > Import Decal
  * File > Import > Decal Studio PNG (.png)
  * Blender 4.1+: drag PNG files from your file manager into the 3D viewport

Each PNG becomes a plane at the 3D cursor with the right size and aspect ratio
and a transparent material. Optionally it hugs the selected object
(Shrinkwrap). With "Auto-refresh" on (the default), decals update by themselves
when Decal Studio exports a new version of the same file. "Reload Decal Images"
does the same by hand.
"""

bl_info = {
    "name": "Decal Studio Import",
    "author": "Decal Studio",
    "version": (1, 1, 0),
    "blender": (3, 0, 0),
    "location": "View3D > Sidebar > Decal, File > Import > Decal Studio PNG",
    "description": "Import Decal Studio PNG exports as decal planes with alpha materials",
    "category": "Import-Export",
}

import os

import bmesh
import bpy
from bpy.props import BoolProperty, CollectionProperty, EnumProperty, FloatProperty, IntProperty, StringProperty
from bpy_extras.io_utils import ImportHelper
from mathutils import Matrix, Vector

TAG = "decal_studio"


def _decal_material(img, name, alpha_mode):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None) or nodes.new("ShaderNodeBsdfPrincipled")
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.extension = "CLIP"
    tex.location = (bsdf.location.x - 420, bsdf.location.y)
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    alpha_out = tex.outputs["Alpha"]
    eevee_next = hasattr(mat, "surface_render_method")  # Blender 4.2+
    if alpha_mode == "CLIP" and eevee_next:
        # 4.2+ has no Alpha Clip blend mode: threshold the alpha in the shader instead.
        cmp = nodes.new("ShaderNodeMath")
        cmp.operation = "GREATER_THAN"
        cmp.inputs[1].default_value = 0.5
        cmp.location = (bsdf.location.x - 180, bsdf.location.y - 260)
        links.new(alpha_out, cmp.inputs[0])
        alpha_out = cmp.outputs[0]
    links.new(alpha_out, bsdf.inputs["Alpha"])
    if eevee_next:
        mat.surface_render_method = "BLENDED" if alpha_mode == "BLEND" else "DITHERED"
    else:
        mat.blend_method = {"CLIP": "CLIP", "HASHED": "HASHED", "BLEND": "BLEND"}[alpha_mode]
        if hasattr(mat, "shadow_method"):
            mat.shadow_method = "CLIP" if alpha_mode == "CLIP" else "HASHED"
        if alpha_mode == "CLIP":
            mat.alpha_threshold = 0.5
    mat.use_backface_culling = False
    mat[TAG] = True
    return mat


def _plane_mesh(name, w, h, cuts):
    """A w x h plane in XY facing +Z, split into (cuts + 1)^2 quads, UVs 0..1."""
    bm = bmesh.new()
    n = cuts + 1
    verts = [[bm.verts.new(((i / n - 0.5) * w, (j / n - 0.5) * h, 0.0)) for i in range(n + 1)] for j in range(n + 1)]
    uv = bm.loops.layers.uv.new("UVMap")
    for j in range(n):
        for i in range(n):
            f = bm.faces.new((verts[j][i], verts[j][i + 1], verts[j + 1][i + 1], verts[j + 1][i]))
            for loop in f.loops:
                co = loop.vert.co
                loop[uv].uv = (co.x / w + 0.5, co.y / h + 0.5)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return me


def _rotation(context, align):
    if align == "CURSOR":
        return context.scene.cursor.matrix.to_3x3().normalized()
    if align == "VIEW":
        rv3d = getattr(context, "region_data", None)
        if rv3d is None and context.screen:
            area = next((a for a in context.screen.areas if a.type == "VIEW_3D"), None)
            rv3d = area.spaces.active.region_3d if area else None
        if rv3d is not None:
            return rv3d.view_rotation.to_matrix()
        return Matrix.Identity(3)
    if align == "FRONT":  # upright, facing -Y like the Front view
        return Matrix.Rotation(1.5707963267948966, 3, "X")
    return Matrix.Identity(3)  # FLOOR: flat, facing up


def import_decal(context, path, size, align, alpha_mode, wrap, cuts, offset, parent, target):
    img = bpy.data.images.load(path, check_existing=True)
    img.reload()  # always the latest export
    img.alpha_mode = "STRAIGHT"
    pw, ph = img.size
    if not pw or not ph:
        raise RuntimeError(f"Could not read {os.path.basename(path)}")
    name = os.path.splitext(os.path.basename(path))[0]
    w, h = (size, size * ph / pw) if pw >= ph else (size * pw / ph, size)
    use_wrap = wrap and target is not None
    obj = bpy.data.objects.new(name, _plane_mesh(name, w, h, cuts if use_wrap else 0))
    obj.data.materials.append(_decal_material(img, name, alpha_mode))
    context.collection.objects.link(obj)
    rot = _rotation(context, align)
    obj.matrix_world = Matrix.Translation(context.scene.cursor.location + rot @ Vector((0, 0, offset))) @ rot.to_4x4()
    obj[TAG] = path
    if use_wrap:
        mod = obj.modifiers.new("Decal Shrinkwrap", "SHRINKWRAP")
        mod.target = target
        mod.wrap_method = "PROJECT"
        mod.use_negative_direction = True
        mod.use_positive_direction = True
        mod.offset = offset
        if parent:
            obj.parent = target
            obj.matrix_parent_inverse = target.matrix_world.inverted()
    return obj


class DECALSTUDIO_OT_import(bpy.types.Operator, ImportHelper):
    """Import Decal Studio PNG exports as decal planes"""
    bl_idname = "decal_studio.import_png"
    bl_label = "Import Decal"
    bl_options = {"REGISTER", "UNDO", "PRESET"}

    filename_ext = ".png"
    filter_glob: StringProperty(default="*.png", options={"HIDDEN"})
    files: CollectionProperty(type=bpy.types.OperatorFileListElement, options={"HIDDEN", "SKIP_SAVE"})
    directory: StringProperty(subtype="DIR_PATH", options={"HIDDEN", "SKIP_SAVE"})

    size: FloatProperty(name="Size", description="Length of the decal's longest side", default=0.5, min=0.0001, soft_max=10, unit="LENGTH")
    align: EnumProperty(name="Align", default="CURSOR", items=(
        ("CURSOR", "3D Cursor", "Use the 3D cursor's rotation. Set the cursor tool's Orientation to Geometry and click a surface to aim it"),
        ("VIEW", "View", "Face the current view"),
        ("FLOOR", "Floor", "Lie flat, facing up"),
        ("FRONT", "Front", "Stand upright, facing the Front view"),
    ))
    alpha_mode: EnumProperty(name="Transparency", default="HASHED", items=(
        ("HASHED", "Hashed / Dithered", "Soft edges, sorts well. Best for most decals"),
        ("CLIP", "Clip", "Hard cut-out edges at 50% alpha"),
        ("BLEND", "Blended", "Smooth transparency, can sort wrongly with other transparent objects"),
    ))
    wrap: BoolProperty(name="Wrap onto selected object", description="Add a Shrinkwrap modifier so the decal hugs the active object's surface", default=True)
    cuts: IntProperty(name="Subdivisions", description="Grid cuts so the decal can bend around curved surfaces", default=24, min=0, max=256)
    offset: FloatProperty(name="Surface offset", description="Gap above the surface to avoid flickering", default=0.001, min=0, soft_max=0.05, unit="LENGTH", precision=4)
    parent: BoolProperty(name="Parent to object", description="Move the decal with the object it is wrapped onto", default=True)

    def draw(self, context):
        col = self.layout.column()
        for p in ("size", "align", "alpha_mode", "wrap"):
            col.prop(self, p)
        sub = col.column()
        sub.active = self.wrap
        for p in ("cuts", "parent"):
            sub.prop(self, p)
        col.prop(self, "offset")

    def invoke(self, context, event):
        if self.directory and len(self.files):  # files dropped on the viewport
            return self.execute(context)
        return ImportHelper.invoke(self, context, event)

    def execute(self, context):
        if self.files and self.directory:
            paths = [os.path.join(self.directory, f.name) for f in self.files if f.name]
        else:
            paths = [self.filepath]
        paths = [p for p in paths if p.lower().endswith(".png") and os.path.isfile(p)]
        if not paths:
            self.report({"ERROR"}, "Pick one or more PNG files")
            return {"CANCELLED"}
        target = context.active_object if context.active_object and context.active_object.type == "MESH" else None
        if context.mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        made = []
        for p in paths:
            try:
                made.append(import_decal(context, p, self.size, self.align, self.alpha_mode, self.wrap, self.cuts, self.offset, self.parent, target))
            except Exception as e:  # keep going with the other files
                self.report({"WARNING"}, str(e))
        if not made:
            return {"CANCELLED"}
        for o in context.selected_objects:
            o.select_set(False)
        for o in made:
            o.select_set(True)
        context.view_layer.objects.active = made[-1]
        msg = f"Imported {len(made)} decal{'s' if len(made) > 1 else ''}"
        if self.wrap and target is None:
            msg += " (select a mesh first to wrap decals onto it)"
        self.report({"INFO"}, msg)
        return {"FINISHED"}


class DECALSTUDIO_OT_reload(bpy.types.Operator):
    """Reload every decal image from disk, to pick up a new export from Decal Studio"""
    bl_idname = "decal_studio.reload"
    bl_label = "Reload Decal Images"
    bl_options = {"REGISTER"}

    def execute(self, context):
        n = 0
        for img in set(_decal_images()):
            img.reload()
            n += 1
        self.report({"INFO"}, f"Reloaded {n} decal image{'s' if n != 1 else ''}")
        return {"FINISHED"}


def _decal_images():
    for mat in bpy.data.materials:
        if mat.get(TAG) and mat.node_tree:
            for node in mat.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.image:
                    yield node.image


_mtimes = {}


def _auto_refresh():
    """Timer: reload any decal image whose file changed on disk since we last looked."""
    wm = bpy.context.window_manager
    if wm is None or not getattr(wm, "decal_studio_auto_refresh", False):
        return 2.0
    changed = False
    for img in set(_decal_images()):
        path = bpy.path.abspath(img.filepath)
        try:
            m = os.path.getmtime(path)
        except OSError:
            continue
        key = img.name
        if key in _mtimes and _mtimes[key] != m:
            img.reload()
            changed = True
        _mtimes[key] = m
    if changed:
        for window in wm.windows:
            for area in window.screen.areas:
                if area.type in {"VIEW_3D", "IMAGE_EDITOR", "NODE_EDITOR"}:
                    area.tag_redraw()
    return 1.0


class DECALSTUDIO_PT_panel(bpy.types.Panel):
    bl_label = "Decal Studio"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Decal"

    def draw(self, context):
        col = self.layout.column(align=True)
        col.scale_y = 1.4
        col.operator(DECALSTUDIO_OT_import.bl_idname, icon="IMAGE_DATA")
        self.layout.prop(context.window_manager, "decal_studio_auto_refresh")
        self.layout.operator(DECALSTUDIO_OT_reload.bl_idname, icon="FILE_REFRESH")
        box = self.layout.box()
        box.label(text="Tip: select the object first to", icon="INFO")
        box.label(text="wrap the decal onto it.")


def _menu(self, context):
    self.layout.operator(DECALSTUDIO_OT_import.bl_idname, text="Decal Studio PNG (.png)")


classes = [DECALSTUDIO_OT_import, DECALSTUDIO_OT_reload, DECALSTUDIO_PT_panel]

if hasattr(bpy.types, "FileHandler"):  # Blender 4.1+: drag and drop PNGs into the viewport
    class DECALSTUDIO_FH_png(bpy.types.FileHandler):
        bl_idname = "DECALSTUDIO_FH_png"
        bl_label = "Decal Studio decal"
        bl_import_operator = DECALSTUDIO_OT_import.bl_idname
        bl_file_extensions = ".png"

        @classmethod
        def poll_drop(cls, context):
            return context.area is not None and context.area.type == "VIEW_3D"

    classes.append(DECALSTUDIO_FH_png)


def register():
    for c in classes:
        bpy.utils.register_class(c)
    bpy.types.TOPBAR_MT_file_import.append(_menu)
    bpy.types.WindowManager.decal_studio_auto_refresh = BoolProperty(
        name="Auto-refresh decals", default=True,
        description="Reload decal images automatically when Decal Studio exports a new version of the same file")
    if not bpy.app.timers.is_registered(_auto_refresh):
        bpy.app.timers.register(_auto_refresh, first_interval=1.0, persistent=True)


def unregister():
    if bpy.app.timers.is_registered(_auto_refresh):
        bpy.app.timers.unregister(_auto_refresh)
    del bpy.types.WindowManager.decal_studio_auto_refresh
    bpy.types.TOPBAR_MT_file_import.remove(_menu)
    for c in reversed(classes):
        bpy.utils.unregister_class(c)


if __name__ == "__main__":
    register()
