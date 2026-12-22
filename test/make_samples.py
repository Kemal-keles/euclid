"""Test çizimleri üretir (yalnızca geliştirme için):  pip install ezdxf && python test/make_samples.py"""
import math
import os
import random
import sys

import ezdxf
from ezdxf import units
from ezdxf.enums import TextEntityAlignment
from ezdxf.math import Vec2
from ezdxf.render import mleader

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "samples")
os.makedirs(OUT, exist_ok=True)

# UTM benzeri büyük koordinatlar: float32 hassasiyet sorunlarını yakalamak için.
OX, OY = 485000.0, 4205000.0


def plan(version="R2010", encoding=None):
    doc = ezdxf.new(version, setup=True)
    doc.units = units.M
    doc.header["$LTSCALE"] = 1.0
    for name, color, lt in [
        ("DUVAR", 1, "Continuous"), ("KAPI", 3, "Continuous"), ("AKS", 4, "CENTER"),
        ("ÖLÇÜ", 2, "Continuous"), ("YAZI", 7, "Continuous"), ("TARAMA", 8, "Continuous"),
        ("ŞEBEKE", 5, "DASHED"), ("GİZLİ", 6, "Continuous"),
    ]:
        doc.layers.add(name, color=color, linetype=lt)
    doc.layers.get("GİZLİ").off()
    msp = doc.modelspace()
    P = lambda x, y: (OX + x, OY + y)

    # duvarlar + tarama
    outer = [P(0, 0), P(20, 0), P(20, 12), P(0, 12)]
    inner = [P(0.3, 0.3), P(19.7, 0.3), P(19.7, 11.7), P(0.3, 11.7)]
    msp.add_lwpolyline(outer, close=True, dxfattribs={"layer": "DUVAR"})
    msp.add_lwpolyline(inner, close=True, dxfattribs={"layer": "DUVAR"})
    h = msp.add_hatch(color=8, dxfattribs={"layer": "TARAMA"})
    h.paths.add_polyline_path(outer, is_closed=True, flags=1)
    h.paths.add_polyline_path(inner, is_closed=True, flags=16)
    h2 = msp.add_hatch(color=30, dxfattribs={"layer": "TARAMA"})
    h2.set_pattern_fill("ANSI31", scale=0.1)
    h2.paths.add_polyline_path([P(12, 7), P(18, 7), P(18, 11), P(12, 11)], is_closed=True)
    ep = h2.paths.add_edge_path()
    ep.add_arc(P(15, 9), 1.0, 0, 360)
    h3 = msp.add_hatch(color=40, dxfattribs={"layer": "TARAMA"})
    e = h3.paths.add_edge_path()
    e.add_line(P(2, 7), P(6, 7))
    e.add_arc(P(4, 7), 2, 0, 180)

    # akslar
    for i in range(5):
        msp.add_line(P(i * 5, -3), P(i * 5, 15), dxfattribs={"layer": "AKS"})
        msp.add_circle(P(i * 5, 15.6), 0.6, dxfattribs={"layer": "AKS", "linetype": "Continuous"})
        msp.add_text("ABCDE"[i], height=0.5, dxfattribs={"layer": "YAZI"}).set_placement(
            P(i * 5, 15.6), align=TextEntityAlignment.MIDDLE_CENTER)

    # kapı bloğu: normal, döndürülmüş, aynalı, dizi, nitelikli
    door = doc.blocks.new("KAPI-90")
    door.add_line((0, 0), (0.9, 0), dxfattribs={"layer": "0"})
    door.add_arc((0, 0), 0.9, 0, 90, dxfattribs={"layer": "0", "color": 0})
    door.add_line((0, 0), (0, 0.9), dxfattribs={"layer": "KAPI"})
    door.add_attdef("NO", (0.1, 0.2), dxfattribs={"height": 0.2, "layer": "YAZI"})
    nested = doc.blocks.new("ÇİFT-KAPI")
    nested.add_blockref("KAPI-90", (0, 0))
    nested.add_blockref("KAPI-90", (2, 0), dxfattribs={"xscale": -1})
    for i, (x, rot, sx) in enumerate([(2, 0, 1), (5, 45, 1), (9, 0, -1)]):
        ref = msp.add_blockref("KAPI-90", P(x, 3), dxfattribs={"layer": "KAPI", "rotation": rot, "xscale": sx, "color": 1 + i})
        ref.add_auto_attribs({"NO": f"K{i + 1}"})
    msp.add_blockref("ÇİFT-KAPI", P(12, 3), dxfattribs={"layer": "KAPI", "xscale": 1.5, "yscale": 1.5})
    msp.add_blockref("KAPI-90", P(1, -8), dxfattribs={"layer": "KAPI", "column_count": 5, "row_count": 2, "column_spacing": 2, "row_spacing": 2})

    # eğriler
    msp.add_lwpolyline([(*P(22, 0), 0, 0, 0.5), (*P(26, 0), 0, 0, 0), (*P(26, 4), 0, 0, -1), (*P(22, 4), 0, 0, 0)], format="xyseb", close=True)
    msp.add_lwpolyline([(*P(22, 6), 0.3, 0.3, 0), (*P(26, 6), 0.3, 0.0, 0), (*P(28, 6), 0, 0, 0)], format="xyseb", dxfattribs={"color": 10})
    msp.add_ellipse(P(25, 9), major_axis=(2, 1), ratio=0.4, start_param=0, end_param=math.pi * 1.5, dxfattribs={"color": 6})
    msp.add_spline([(*P(22, 11), 0), (*P(24, 13), 0), (*P(26, 10), 0), (*P(28, 12), 0)], dxfattribs={"color": 140})
    msp.add_open_spline([(*P(22, 14), 0), (*P(24, 16), 0), (*P(26, 13), 0), (*P(28, 15), 0)], degree=3, dxfattribs={"color": 200})
    msp.add_polyline2d([P(30, 0), P(32, 1), P(34, 0)], dxfattribs={"color": 11}, close=True)
    msp.add_polyline3d([(*P(30, 3), 0), (*P(32, 4), 5), (*P(34, 3), 9)], dxfattribs={"color": 12})
    msp.add_solid([P(30, 5), P(32, 5), P(30, 6), P(32, 6)], dxfattribs={"color": 52})
    msp.add_3dface([(*P(33, 5), 0), (*P(34, 5), 0), (*P(34, 6), 0), (*P(33, 6), 0)])
    msp.add_arc((-(OX + 32), OY + 9, 0), 1.5, 0, 90, dxfattribs={"extrusion": (0, 0, -1), "color": 1})  # aynalı OCS: üst-sol çeyrek
    msp.add_point(P(32, 11), dxfattribs={"color": 3})
    msp.add_line(P(30, 12), P(34, 12), dxfattribs={"layer": "ŞEBEKE"})
    msp.add_line(P(30, 13), P(34, 13), dxfattribs={"layer": "GİZLİ"})
    msp.add_line(P(30, 14), P(34, 14)).rgb = (255, 128, 0)

    # yazılar
    msp.add_text("ŞARTNAME ÇİZİMİ — ığüşöç İĞÜŞÖÇ" if version != "R2000" else "ŞARTNAME ÇİZİMİ ığüşöç İĞÜŞÖÇ",
                 height=0.8, dxfattribs={"layer": "YAZI"}).set_placement(P(0, 18))
    msp.add_text("%%c120  45%%d  %%p0.05", height=0.5, dxfattribs={"layer": "YAZI"}).set_placement(P(0, 17.2))
    msp.add_text("SAĞA DAYALI", height=0.4, dxfattribs={"layer": "YAZI", "rotation": 30}).set_placement(P(20, 17), align=TextEntityAlignment.RIGHT)
    msp.add_mtext("{\\C1;Kırmızı} başlık\\PSalon alanı: 45,30 m\\H0.7x;\\S2^ ;\\H1.4286x; ve uzun bir satır kendiliğinden kaydırılmalı\\P\\fArial|b1|i0;Kalın \\W1.5;geniş",
                  dxfattribs={"layer": "YAZI", "char_height": 0.35, "width": 5.0, "attachment_point": 1, "insert": P(6.5, 6)})
    msp.add_mtext("ORTA\\PORTALI", dxfattribs={"layer": "YAZI", "char_height": 0.4, "width": 0, "attachment_point": 5, "insert": P(15, 5.5), "rotation": 15})

    # ölçü, lider
    dim = msp.add_linear_dim(base=P(0, -1.5), p1=P(0, 0), p2=P(20, 0), dimstyle="EZ_M_100_H25_CM", dxfattribs={"layer": "ÖLÇÜ"})
    dim.render()
    msp.add_aligned_dim(p1=P(0, 0), p2=P(20, 12), distance=1, dimstyle="EZ_M_100_H25_CM", dxfattribs={"layer": "ÖLÇÜ"}).render()
    msp.add_leader([P(18, 2), P(21, -1), P(22, -1)], dxfattribs={"layer": "ÖLÇÜ"})
    if version != "R2000":
        ml = msp.add_multileader_mtext("Standard")
        ml.set_content("Çoklu lider\nnotu", char_height=0.4)
        ml.add_leader_line(mleader.ConnectionSide.left, [Vec2(P(24, -6))])
        ml.build(insert=Vec2(P(27, -4)))

    # kağıt uzayı: antet + 2 görünüm penceresi
    psp = doc.layout("Layout1")
    psp.page_setup(size=(420, 297), margins=(10, 10, 10, 10), units="mm")
    psp.add_lwpolyline([(0, 0), (400, 0), (400, 277), (0, 277)], close=True)
    psp.add_text("PAFTA 1 — ÖLÇEK 1/100" if version != "R2000" else "PAFTA 1 ÖLÇEK 1/100", height=6).set_placement((250, 10))
    psp.add_viewport(center=(130, 160), size=(240, 200), view_center_point=P(10, 6), view_height=20)
    vp = psp.add_viewport(center=(330, 160), size=(120, 200), view_center_point=Vec2(P(28, 8)).rotate_deg(30), view_height=20)  # merkez, dönmüş görünüm (DCS) koordinatındadır
    vp.dxf.view_twist_angle = 30
    if encoding:
        doc.encoding = encoding
    return doc


def big(n):
    """Performans testi: n çizgi + bloklar + yazılar."""
    doc = ezdxf.new("R2010")
    for i in range(40):
        doc.layers.add(f"KATMAN_{i:02d}", color=1 + i % 7)
    b = doc.blocks.new("DİREK")
    b.add_circle((0, 0), 0.5)
    b.add_line((-0.5, 0), (0.5, 0))
    b.add_line((0, -0.5), (0, 0.5))
    msp = doc.modelspace()
    rnd = random.Random(7)
    side = int(math.sqrt(n))
    for i in range(n):
        x, y = (i % side) * 2, (i // side) * 2
        msp.add_line((OX + x, OY + y), (OX + x + rnd.uniform(-2, 2), OY + y + rnd.uniform(-2, 2)), dxfattribs={"layer": f"KATMAN_{i % 40:02d}"})
        if i % 20 == 0:
            msp.add_blockref("DİREK", (OX + x, OY + y), dxfattribs={"layer": f"KATMAN_{i % 40:02d}"})
        if i % 25 == 0:
            msp.add_text(f"KABLO-{i}", height=0.4, dxfattribs={"layer": "KATMAN_01"}).set_placement((OX + x, OY + y))
    return doc


def rare():
    """Seyrek nesneler: iki okuyucunun (DXF ve LibreDWG) aynı sonucu verdiğini karşılaştırmak için."""
    doc = ezdxf.new("R2010", setup=True)
    doc.units = units.MM
    msp = doc.modelspace()
    doc.layers.add("DONUK", color=1).freeze()
    msp.add_mline([(0, 0), (50, 0), (50, 30), (80, 30)], close=False, dxfattribs={"scale_factor": 4})
    msp.add_mline([(0, 40), (30, 40), (30, 60), (0, 60)], close=True, dxfattribs={"scale_factor": 3})
    msp.add_trace([(100, 0), (110, 0), (100, 8), (110, 8)])
    mesh = msp.add_polymesh((4, 3))
    for i in range(4):
        for j in range(3):
            mesh.set_mesh_vertex((i, j), (120 + i * 8, j * 8, i * j))
    face = msp.add_polyface()
    face.append_face([(160, 0, 0), (180, 0, 0), (180, 15, 0), (160, 15, 0)])
    face.append_face([(160, 15, 0), (180, 15, 0), (170, 28, 0)])
    g = msp.add_hatch(color=5)
    g.set_gradient(color1=(10, 60, 200), color2=(240, 240, 80), rotation=0, name="LINEAR")
    g.paths.add_polyline_path([(100, 40), (130, 40), (130, 60), (100, 60)], is_closed=True)
    e = msp.add_hatch(color=3).paths.add_edge_path()
    e.add_ellipse((155, 50), major_axis=(15, 0), ratio=0.5, start_angle=0, end_angle=360)
    s = msp.add_hatch(color=1).paths.add_edge_path()
    s.add_spline(control_points=[(180, 40), (190, 65), (200, 35), (210, 60)], degree=3, knot_values=[0, 0, 0, 0, 1, 1, 1, 1])
    s.add_line((210, 60), (180, 40))
    msp.add_circle((30, 100), 15)
    msp.add_radius_dim(center=(30, 100), radius=15, angle=45, dimstyle="EZ_RADIUS").render()
    msp.add_diameter_dim(center=(80, 100), radius=12, angle=20, dimstyle="EZ_RADIUS").render()
    msp.add_angular_dim_2l(base=(150, 125), line1=((120, 90), (150, 90)), line2=((120, 90), (140, 115)), dimstyle="EZ_CURVED").render()
    msp.add_xline((0, 140), (1, 0.05), dxfattribs={"color": 8})
    msp.add_ray((200, 90), (1, 1), dxfattribs={"color": 8})
    img = doc.add_image_def("fotograf.png", size_in_pixel=(640, 480))
    msp.add_image(img, insert=(170, 85), size_in_units=(32, 24), rotation=10)
    msp.add_line((0, -20), (200, -20), dxfattribs={"layer": "DONUK"})
    b = doc.blocks.new("DONUK-BLOK")
    b.add_line((0, 0), (20, 10))
    msp.add_blockref("DONUK-BLOK", (0, -40), dxfattribs={"layer": "DONUK"})
    msp.add_blockref("DONUK-BLOK", (40, -40), dxfattribs={"xscale": 2, "yscale": 0.5, "rotation": 30})
    for name, y in (("Kapı", 0), ("Kapi", 12)):  # yalnızca ı/i farkı olan iki ayrı blok
        b = doc.blocks.new(name)
        b.add_line((0, 0), (10, 0) if y else (0, 10))
        msp.add_blockref(name, (-30, y))
    msp.add_arc_dim_cra(center=(-40, 60), radius=20, start_angle=30, end_angle=120, distance=4).render()
    msp.add_mtext("Sağ alt\nköşe", dxfattribs={"char_height": 5, "attachment_point": 9, "insert": (210, -10)})
    msp.add_text("Eğik geniş", height=5, dxfattribs={"oblique": 20, "width": 1.4, "insert": (100, -15)})
    msp.add_text("sığdır", height=5).set_placement((150, -15), (200, -15), align=TextEntityAlignment.FIT)
    return doc


plan().saveas(os.path.join(OUT, "plan_2010.dxf"))
plan("R2000", "cp1254").saveas(os.path.join(OUT, "plan_2000_cp1254.dxf"))
plan("R2018").saveas(os.path.join(OUT, "plan_2018_binary.dxf"), fmt="bin")
rare().saveas(os.path.join(OUT, "seyrek.dxf"))
if "--big" in sys.argv:
    big(400_000).saveas(os.path.join(OUT, "buyuk_400bin.dxf"))
print("tamam:", OUT)
