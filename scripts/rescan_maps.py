#!/usr/bin/env python3
"""
Genera public/data/seed-maps.json combinando:
- Las cajas manuales limpias de datos.js (naciones-expulsadas, seccion-transversal, topografia-tierra-prometida)
- Re-escaneo RapidOCR limpio con fusión de líneas, corrección ortográfica bíblica y detección por color de los 12 jueces.
También renderiza imágenes de QA con polígonos + etiquetas en scratch/qa_<slug>.jpg.
"""
import json
import os
import re
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

UPLOAD_DATOS = "/home/antigravity/upload/datos.js"
MAPS_DIR = "/home/antigravity/atlas-biblico/public/maps"
OUT_JSON = "/home/antigravity/atlas-biblico/public/data/seed-maps.json"
SCRATCH_DIR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/f66a3fc1-40d7-457f-b12a-e412323131ef/scratch"
RAW_OCR_PATH = os.path.join(SCRATCH_DIR, "raw_ocr.json")

os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
os.makedirs(SCRATCH_DIR, exist_ok=True)


def bbox_poly(pts_list):
    xs = [p[0] for pts in pts_list for p in pts]
    ys = [p[1] for pts in pts_list for p in pts]
    x0, x1 = int(min(xs)), int(max(xs))
    y0, y1 = int(min(ys)), int(max(ys))
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


def rect(x0, y0, x1, y1):
    return [[int(x0), int(y0)], [int(x1), int(y0)], [int(x1), int(y1)], [int(x0), int(y1)]]


def poly(pts):
    return [[int(round(p[0])), int(round(p[1]))] for p in pts]


def is_border_grid(pts, w, h, text):
    t = text.strip()
    if len(t) == 1 and t.upper() in "ABCDEFGHI":
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        if min(ys) < 35 or max(ys) > h - 35:
            return True
    if re.fullmatch(r"\d{1,2}", t):
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        if min(xs) < 40 or max(xs) > w - 40:
            return True
    if t.lower() in {"0mi", "0km", "0 mi", "0 km", "20", "50", "200", "500", "n", "mi", "km"}:
        return True
    return False


def make_item(t, c, typ="rect", manual=False):
    return {"t": t.strip(), "c": poly(c), "type": typ, "manual": manual}


def build_naciones(old_naciones):
    drop_idx = {20, 43, 54, 62, 65, 72, 73}  # 'N', 'Becr-scba', '1', dup Meguidó, dup FILISTEA, dup Sidón, ']'
    # Also merge [37] Hebrón + [38] Quiryat-arbá)
    out = []
    for i, it in enumerate(old_naciones["data"]):
        if i in drop_idx:
            continue
        t = it["t"].strip()
        c = it["c"]
        if i == 3:
            t = "NACIONES QUE HABÍAN DE SER EXPULSADAS DE LA TIERRA PROMETIDA"
        elif i == 37:
            c = bbox_poly([old_naciones["data"][37]["c"], old_naciones["data"][38]["c"]])
            t = "Hebrón (Quiryat-arbá)"
        elif i == 38:
            continue
        elif i == 5:
            t = "Baal-gad"
        typ = it.get("type", "rect" if len(c) == 4 and c[0][1] == c[1][1] else "poly")
        out.append(make_item(t, c, typ=typ, manual=bool(it.get("manual", True))))
    # Also add missing V. t. abbreviations if needed (already has Valle torrencial de...)
    return out


def build_tribus(raw):
    items = raw["items"]
    w, h = raw["w"], raw["h"]
    # Explicit clean mapping from RapidOCR indices on tribus-y-jueces.jpg
    by_i = {i: it["c"] for i, it in enumerate(items)}

    def merge(indices):
        return bbox_poly([by_i[idx] for idx in indices])

    out = [
        # Legend / title
        make_item("TRIBUS DE ISRAEL", by_i[7], "rect"),
        # Major cities & places from exact OCR
        make_item("Sidón", by_i[6]),
        make_item("Damasco", by_i[8]),
        make_item("DAN", by_i[11]),
        make_item("Tiro", by_i[13]),
        make_item("Dan (Lais)", merge([14, 17])),
        make_item("Bet-anat", by_i[16]),
        make_item("Quedes (Neftalí)", by_i[19]),
        make_item("ASER", by_i[20], "poly"),
        make_item("Hazor", by_i[21]),
        make_item("MANASÉS (Este)", by_i[22], "poly"),
        make_item("Mar de Galilea", merge([25, 26, 30]), "poly"),
        make_item("Golán", by_i[28]),
        make_item("Belén (Galilea)", by_i[31]),
        make_item("Haróset", by_i[32]),
        make_item("ZABULÓN", merge([33, 36]), "poly"),
        make_item("Dor", by_i[39]),
        make_item("En-dor", by_i[40]),
        make_item("Meguidó", by_i[41]),
        make_item("Quedes (Quisión)", by_i[43]),
        make_item("ISACAR", by_i[44], "poly"),
        make_item("Bet-sitá", by_i[45]),
        make_item("Mte. Guilboa", by_i[46]),
        make_item("Bet-seán (Bet-san)", merge([48, 52])),
        make_item("Ramot-galaad", by_i[49]),
        make_item("MANASÉS (Oeste)", by_i[50], "poly"),
        make_item("Ibleam (Gat-rimón)", merge([51, 54])),
        make_item("Abel-meholá", by_i[55]),
        make_item("Samir (Samaria)", merge([58, 59])),
        make_item("Mte. Ebal", by_i[61]),
        make_item("Mte. Guerizim", by_i[62]),
        make_item("Sucot", by_i[65]),
        make_item("Piratón", by_i[67]),
        make_item("Siquem", by_i[68]),
        make_item("Penuel", by_i[69]),
        make_item("V. t. de Jaboq", by_i[71], "poly"),
        make_item("Tapúah", by_i[73]),
        make_item("Mizpá (Mizpé)", merge([75, 81])),
        make_item("GAD", by_i[77]),
        make_item("Jope", by_i[78]),
        make_item("Siló", by_i[79]),
        make_item("Timnat-sérah", by_i[82]),
        make_item("EFRAÍN", by_i[83], "poly"),
        make_item("Jogbehá", by_i[84]),
        make_item("DAN (Oeste)", by_i[86]),
        make_item("Betel (Luz)", merge([87, 89])),
        make_item("Rabá", by_i[88]),
        make_item("Jabneel", by_i[90]),
        make_item("Guilgal", by_i[91]),
        make_item("Abel-keramim", by_i[92]),
        make_item("BENJAMÍN", by_i[93]),
        make_item("Zorá", by_i[94]),
        make_item("Hesbón", by_i[95]),
        make_item("Minit", by_i[96]),
        make_item("Jerusalén", by_i[97]),
        make_item("Bézer", by_i[98]),
        make_item("Lehí", by_i[100]),
        make_item("Belén", by_i[101]),
        make_item("Mar Salado", by_i[102], "poly"),
        make_item("Asquelón", by_i[103]),
        make_item("Éter (Token)", merge([104, 107])),
        make_item("RUBÉN", by_i[106]),
        make_item("Gaza", by_i[110]),
        make_item("Etam", by_i[111]),
        make_item("Hebrón", by_i[112]),
        make_item("Aroer", by_i[113]),
        make_item("JUDÁ", by_i[114]),
        make_item("Ziqlag", by_i[115]),
        make_item("Bet-marcabot", merge([116, 120])),
        make_item("V. t. de Arnón", by_i[117], "poly"),
        make_item("Ain", by_i[119]),
        make_item("Betuel(?) (Kesil[?])", by_i[121]),
        make_item("Hazar-susah(?)", by_i[122]),
        make_item("Asán", by_i[123]),
        make_item("Seba(?) (Jesúa)", merge([124, 126])),
        make_item("Saruhén (Saaraim) (Silhim)", merge([125, 127, 130])),
        make_item("Beer-seba", by_i[128]),
        make_item("Hazar-sual", by_i[129]),
        make_item("Baalat-beer (Baal)", merge([131, 132])),
        make_item("Via Maris", by_i[134], "poly"),
        make_item("Bet-lebaot (Bet-birí)", merge([136, 138])),
        make_item("Ézem", by_i[137]),
        make_item("V. t. de Zered", by_i[139], "poly"),
        make_item("V. t. de Egipto", by_i[140], "poly"),
        make_item("Azmón", by_i[146]),
        make_item("Qadés", by_i[150]),
        # Angled/vertical labels verified directly on the 1200x1573 image
        make_item("NEFTALÍ", poly([[692, 345], [732, 225], [764, 236], [724, 355]]), "poly", True),
        make_item("Mte. Tabor", rect(728, 466, 838, 492), "rect", True),
        make_item("Moré", rect(692, 500, 742, 524), "rect", True),
        make_item("Taanac", rect(655, 568, 725, 592), "rect", True),
        make_item("Río Jordán", poly([[775, 620], [805, 620], [790, 860], [760, 860]]), "poly", True),
        make_item("Mar Mediterráneo (Mar Grande)", poly([[270, 825], [405, 495], [510, 535], [375, 865]]), "poly", True),
        make_item("Camino del rey", poly([[845, 1295], [880, 1140], [912, 1148], [875, 1303]]), "poly", True),
        # 12 yellow judge circles detected programmatically via HSV masking
        make_item("1. Otniel", rect(965, 248, 995, 278), "rect", True),
        make_item("2. Ehúd", rect(759, 901, 790, 932), "rect", True),
        make_item("3. Samgar", rect(442, 951, 473, 982), "rect", True),
        make_item("4. Barac", rect(722, 443, 753, 473), "rect", True),
        make_item("5. Gedeón", rect(750, 574, 780, 605), "rect", True),
        make_item("6. Tolá", rect(663, 673, 694, 704), "rect", True),
        make_item("7. Jaír", rect(936, 472, 967, 502), "rect", True),
        make_item("8. Jefté", rect(921, 758, 952, 789), "rect", True),
        make_item("9. Ibzán", rect(639, 416, 670, 447), "rect", True),
        make_item("10. Elón", rect(679, 467, 709, 497), "rect", True),
        make_item("11. Abdón", rect(614, 753, 645, 783), "rect", True),
        make_item("12. Sansón", rect(404, 1019, 435, 1050), "rect", True),
    ]
    return out


def build_david(raw):
    by_i = {i: it["c"] for i, it in enumerate(raw["items"])}

    def merge(indices):
        return bbox_poly([by_i[idx] for idx in indices])

    out = [
        make_item("SIRIA", by_i[6]),
        make_item("TERRITORIO Y CAMINOS DURANTE LA MONARQUÍA UNIDA", merge([7, 8])),
        make_item("Abel-bet-maacá", by_i[9]),
        make_item("Tiro", by_i[10]),
        make_item("Dan", by_i[11]),
        make_item("MAACÁ", by_i[13]),
        make_item("Hazor", by_i[15]),
        make_item("Cabul", by_i[16]),
        make_item("Mar de Galilea", merge([17, 18])),
        make_item("GUESUR", by_i[19], "poly"),
        make_item("Helam(?)", by_i[20]),
        make_item("Joqneam (Joqmeam[?])", merge([21, 22])),
        make_item("En-dor", by_i[23]),
        make_item("Dor", by_i[25]),
        make_item("Sunem", by_i[26]),
        make_item("Lo-debar (Debir)", merge([27, 29])),
        make_item("Meguidó", by_i[28]),
        make_item("Jezreel", by_i[30]),
        make_item("Mte. Guilboa", by_i[31]),
        make_item("Roguelim", by_i[32]),
        make_item("Taanac", by_i[33]),
        make_item("Bet-seán", by_i[34]),
        make_item("Ramot-galaad", by_i[35]),
        make_item("Arubot", by_i[37]),
        make_item("Abel-meholá", by_i[38]),
        make_item("Héfer", by_i[39]),
        make_item("Tirzá", by_i[40]),
        make_item("Piratón", by_i[42]),
        make_item("Siquem", by_i[43]),
        make_item("Sucot", by_i[44]),
        make_item("Mahanaim", by_i[45]),
        make_item("Afeq", by_i[46]),
        make_item("Zaretán", by_i[47]),
        make_item("Leboná", by_i[48]),
        make_item("Zeredá", by_i[49]),
        make_item("Jope", by_i[50]),
        make_item("Siló", by_i[51]),
        make_item("Ramá", by_i[53]),
        make_item("Ofrá(?)", by_i[54]),
        make_item("Bet-horón Baja", rect(478, 1038, 578, 1085), "rect", True),
        make_item("Bet-horón Alta", rect(578, 1058, 666, 1102), "rect", True),
        make_item("Betel", by_i[56]),
        make_item("Rabá", by_i[57]),
        make_item("Saalbim", by_i[59]),
        make_item("Jericó", by_i[60]),
        make_item("Gueba", by_i[62]),
        make_item("AMMÓN", by_i[63]),
        make_item("Guézer", by_i[64]),
        make_item("Gabaón", by_i[65]),
        make_item("Maqaz", by_i[66]),
        make_item("Quiryat-jearim", by_i[67]),
        make_item("Guibeah", by_i[68]),
        make_item("Eqrón", by_i[69]),
        make_item("Baal-perazim", by_i[70]),
        make_item("Nob", by_i[71]),
        make_item("Asdod", by_i[74]),
        make_item("Bet-semes", by_i[75]),
        make_item("Medebá", by_i[76]),
        make_item("Gat", by_i[77]),
        make_item("Azeqá", by_i[78]),
        make_item("Belén", by_i[79]),
        make_item("Asquelón", by_i[80]),
        make_item("Socó (Socoh)", by_i[81]),
        make_item("Adulam", by_i[82]),
        make_item("Queilá", by_i[83]),
        make_item("Via Maris", by_i[85], "poly"),
        make_item("Lakís", by_i[87]),
        make_item("Hebrón", by_i[88]),
        make_item("Mar Salado (Mar Muerto)", merge([89, 90, 94, 99])),
        make_item("Gaza", by_i[91]),
        make_item("Zif", by_i[92]),
        make_item("En-guedí", by_i[93]),
        make_item("Aroer", by_i[95]),
        make_item("Hores(?)", by_i[97]),
        make_item("Carmelo", by_i[98]),
        make_item("Ziqlag", by_i[100]),
        make_item("Estemoa", by_i[101]),
        make_item("Maón", by_i[102]),
        make_item("Jatir", by_i[105]),
        make_item("Beer-seba", by_i[110]),
        make_item("DESIERTO DE PARÁN", merge([111, 114])),
        make_item("MOAB", by_i[112]),
        # Key labels RapidOCR missed because of large curving or close crowding
        make_item("Jerusalén", rect(554, 1148, 636, 1173), "rect", True),
        make_item("En-roguel", rect(640, 1152, 722, 1176), "rect", True),
        make_item("Teqoa", rect(626, 1230, 684, 1255), "rect", True),
        make_item("Mar Mediterráneo (Mar Grande)", poly([[62, 1155], [268, 760], [326, 795], [135, 1190]]), "poly", True),
        make_item("Camino del rey", poly([[996, 825], [1052, 710], [1078, 722], [1022, 838]]), "poly", True),
    ]
    return out


def build_exodo(raw):
    by_i = {i: it["c"] for i, it in enumerate(raw["items"])}

    def merge(indices):
        return bbox_poly([by_i[idx] for idx in indices])

    out = [
        make_item("Jericó", by_i[8]),
        make_item("Asdod", by_i[9]),
        make_item("Jerusalén", by_i[10]),
        make_item("Mte. Nebo", by_i[11]),
        make_item("Almón-diblataim", merge([13, 15])),
        make_item("Gaza", by_i[17]),
        make_item("Hebrón (Quiryat-arbá)", merge([18, 21])),
        make_item("Dibón", by_i[19]),
        make_item("FILISTEA", by_i[20], "poly"),
        make_item("Arnón", by_i[22]),
        make_item("Beer-seba", by_i[23]),
        make_item("Arad (cananea)", merge([24, 26])),
        make_item("MOAB", by_i[27]),
        make_item("V. t. de Egipto", by_i[29], "poly"),
        make_item("NÉGUEB", by_i[30]),
        make_item("Zered", by_i[31]),
        make_item("Zoan", by_i[32]),
        make_item("Iyé-abarim", by_i[33]),
        make_item("Camino a la tierra de los filisteos", by_i[34], "poly"),
        make_item("Mte. Hor", by_i[35]),
        make_item("Tahpanhés", by_i[36]),
        make_item("DESIERTO DE ZIN", merge([37, 38, 43])),
        make_item("Bene-jaaqán", by_i[39]),
        make_item("Zalmoná", by_i[40]),
        make_item("GOSÉN", by_i[42], "poly"),
        make_item("Azmón", by_i[44]),
        make_item("SEÍR", by_i[45]),
        make_item("Punón", by_i[46]),
        make_item("Qadés", by_i[47]),
        make_item("SUR", by_i[49], "poly"),
        make_item("EDOM", by_i[50]),
        make_item("DESIERTO DE EZAM", merge([51, 61]), "poly"),
        make_item("DESIERTO DE PARÁN", merge([52, 56])),
        make_item("On", by_i[53]),
        make_item("Sucot(?)", by_i[54]),
        make_item("Hor-haguidgad", by_i[57]),
        make_item("Camino del rey", by_i[58], "poly"),
        make_item("Migdol", by_i[59]),
        make_item("Ezam(?)", by_i[60]),
        make_item("Risá", by_i[62]),
        make_item("Ramesés(?)", by_i[63]),
        make_item("Pihahirot", by_i[64]),
        make_item("Jotbatá", by_i[65]),
        make_item("Menfis (Nof)", by_i[67]),
        make_item("Abroná", by_i[68]),
        make_item("Rimón-pérez", by_i[69]),
        make_item("Ezión-guéber", by_i[70]),
        make_item("Marah", by_i[71]),
        make_item("Elim", by_i[72]),
        make_item("DESIERTO DE SIN", merge([73, 74])),
        make_item("EGIPTO", by_i[75]),
        make_item("Mar Rojo (Oeste)", merge([76, 82]), "poly"),
        make_item("Dofqá", by_i[77]),
        make_item("MADIÁN", by_i[78]),
        make_item("Hazerot", by_i[79]),
        make_item("Quibrot-hataavá", merge([80, 81])),
        make_item("Refidim", by_i[83]),
        make_item("Mte. Sinaí (Horeb)", merge([84, 86])),
        make_item("Mar Rojo (Este)", by_i[88], "poly"),
        make_item("DESIERTO DE SINAÍ", merge([87, 89])),
        make_item("Río Nilo", by_i[96], "poly"),
        # Curved/angled labels added cleanly with verified image coords
        make_item("Mar Mediterráneo (Mar Grande)", poly([[448, 162], [752, 24], [786, 88], [486, 224]]), "poly", True),
        make_item("Mar Salado", poly([[1025, 130], [1038, 65], [1062, 70], [1050, 135]]), "poly", True),
        make_item("Camino a Sur", poly([[566, 354], [662, 330], [668, 354], [572, 378]]), "poly", True),
        make_item("Ruta el Haj", poly([[636, 562], [744, 596], [735, 622], [628, 588]]), "poly", True),
    ]
    return out


def build_patriarcas_tierra(raw):
    by_i = {i: it["c"] for i, it in enumerate(raw["items"])}

    def merge(indices):
        return bbox_poly([by_i[idx] for idx in indices])

    return [
        make_item("LA TIERRA PROMETIDA", merge([0, 1])),
        make_item("Meguidó", by_i[2]),
        make_item("GALAAD", by_i[3]),
        make_item("Dotán", by_i[4]),
        make_item("Siquem", by_i[5]),
        make_item("Sucot", by_i[6]),
        make_item("Mahanaim", by_i[7]),
        make_item("Penuel", rect(552, 376, 624, 400), "rect", True),
        make_item("Jaboq", rect(626, 372, 699, 403), "rect", True),
        make_item("Betel (Luz)", merge([9, 11])),
        make_item("Hai", by_i[12]),
        make_item("CANAÁN", by_i[13], "poly"),
        make_item("Jerusalén (Salem)", merge([14, 16])),
        make_item("Camino del rey", by_i[15], "poly"),
        make_item("Moria", by_i[17]),
        make_item("Belén (Efrat)", merge([18, 19])),
        make_item("Mamré", by_i[20]),
        make_item("Via Maris", by_i[21], "poly"),
        make_item("Hebrón (Macpelá)", merge([22, 23])),
        make_item("Guerar", by_i[24]),
        make_item("Beer-seba", by_i[25]),
        make_item("Sodoma(?)", by_i[26]),
        make_item("NÉGUEB", by_i[27]),
        make_item("Rehobot(?)", by_i[28]),
        make_item("Beer-lahai-roí", by_i[29]),
        make_item("Qadés", by_i[32]),
        make_item("Jordán", poly([[528, 428], [562, 428], [562, 520], [528, 520]]), "poly", True),
        make_item("Mar Salado", poly([[515, 730], [545, 570], [578, 578], [548, 738]]), "poly", True),
    ]


def build_patriarcas_general(raw):
    by_i = {i: it["c"] for i, it in enumerate(raw["items"])}

    def merge(indices):
        return bbox_poly([by_i[idx] for idx in indices])

    return [
        make_item("Harán", by_i[4]),
        make_item("Carquemis", by_i[5]),
        make_item("Nínive", by_i[7]),
        make_item("Éufrates", by_i[10], "poly"),
        make_item("MESOPOTAMIA", by_i[11], "poly"),
        make_item("Tigris", by_i[13], "poly"),
        make_item("Tadmor", by_i[15]),
        make_item("Hobá", by_i[16]),
        make_item("Dan (Lais)", merge([17, 18])),
        make_item("Damasco", by_i[19]),
        make_item("Babilonia", by_i[23]),
        make_item("Siquem", by_i[25]),
        make_item("CALDEA", by_i[26], "poly"),
        make_item("Betel", by_i[27]),
        make_item("Moria", by_i[29]),
        make_item("Guerar", by_i[32]),
        make_item("Beer-seba", by_i[33]),
        make_item("SUR", by_i[36]),
        make_item("Ur", by_i[37]),
        make_item("GOSÉN", by_i[38], "poly"),
        make_item("EDOM", by_i[39]),
        make_item("EGIPTO", by_i[40]),
        make_item("PARÁN", by_i[41]),
        # Key labels curved/missed by RapidOCR
        make_item("PADÁN-ARAM", rect(642, 95, 864, 142), "rect", True),
        make_item("MEDIA LUNA FÉRTIL", poly([[860, 18], [1038, 128], [1285, 420], [1240, 448], [1010, 170], [835, 62]]), "poly", True),
        make_item("Mar Mediterráneo (Mar Grande)", poly([[38, 468], [326, 250], [362, 305], [75, 520]]), "poly", True),
        make_item("Hebrón (Quiryat-arbá)", rect(388, 570, 620, 602), "rect", True),
        make_item("Qadés", rect(345, 642, 412, 668), "rect", True),
        make_item("SEÍR", poly([[410, 650], [490, 616], [506, 652], [426, 686]]), "poly", True),
    ]


def build_tierras_biblia(raw):
    by_i = {i: it["c"] for i, it in enumerate(raw["items"])}

    def merge(indices):
        return bbox_poly([by_i[idx] for idx in indices])

    return [
        make_item("ITALIA", by_i[4], "poly"),
        make_item("Mar Negro", by_i[5], "poly"),
        make_item("Mar Caspio", merge([6, 7])),
        make_item("ROMA", by_i[8]),
        make_item("MONTAÑAS DE ARARAT", by_i[9], "poly"),
        make_item("Filipos", by_i[10]),
        make_item("GRECIA", by_i[11]),
        make_item("ASIA MENOR", by_i[12]),
        make_item("Jardín de Edén(?)", merge([13, 16])),
        make_item("Éfeso", by_i[14]),
        make_item("ASIRIA", by_i[15], "poly"),
        make_item("ATENAS", rect(446, 354, 526, 378), "rect", True),
        make_item("Antioquía (de Pisidia)", merge([18, 21])),
        make_item("SICILIA", by_i[19]),
        make_item("Corinto", by_i[20]),
        make_item("PATMOS", by_i[22]),
        make_item("Tarso", by_i[23]),
        make_item("Harán", by_i[24]),
        make_item("MALTA", by_i[25]),
        make_item("NÍNIVE", by_i[26]),
        make_item("MEDIA", by_i[27]),
        make_item("Mar Mediterráneo (Mar Grande)", merge([28, 35]), "poly"),
        make_item("RODAS", by_i[29]),
        make_item("CRETA", by_i[30]),
        make_item("Antioquía (de Siria)", rect(846, 444, 932, 489), "rect", True),
        make_item("CHIPRE", by_i[32]),
        make_item("SIRIA", by_i[33]),
        make_item("Río Éufrates", by_i[34], "poly"),
        make_item("Río Tigris", poly([[1104, 525], [1142, 522], [1178, 595], [1140, 605]]), "poly", True),
        make_item("Sidón", by_i[37]),
        make_item("Damasco", by_i[38]),
        make_item("Tiro", rect(782, 554, 822, 574), "rect", True),
        make_item("Cesarea", by_i[39]),
        make_item("LIBIA", by_i[40], "poly"),
        make_item("TIERRA PROMETIDA", rect(674, 597, 816, 648), "rect", True),
        make_item("JERUSALÉN", rect(822, 594, 934, 620), "rect", True),
        make_item("BABILONIA", by_i[42]),
        make_item("Susa", by_i[43]),
        make_item("MOAB", by_i[45]),
        make_item("CALDEA", by_i[46], "poly"),
        make_item("Qadés", by_i[47]),
        make_item("Ur", rect(1172, 648, 1206, 672), "rect", True),
        make_item("MENFIS", by_i[49]),
        make_item("EDOM", by_i[50]),
        make_item("Golfo Pérsico", by_i[51], "poly"),
        make_item("EGIPTO", by_i[52]),
        make_item("Mte. Sinaí", by_i[53]),
        make_item("Río Nilo", by_i[54], "poly"),
        make_item("ARABIA", by_i[55]),
        make_item("Mar Rojo", merge([57, 60]), "poly"),
        make_item("MACEDONIA", poly([[306, 224], [488, 168], [504, 214], [322, 272]]), "poly", True),
    ]


def build_fronteras(raw):
    by_i = {i: it["c"] for i, it in enumerate(raw["items"])}

    def merge(indices):
        return bbox_poly([by_i[idx] for idx in indices])

    return [
        make_item("Éufrates", by_i[0], "poly"),
        make_item("Tifsah", by_i[1]),
        make_item("Hamat", by_i[2]),
        make_item("Tadmor", by_i[3]),
        make_item("Berotai (Cun[?])", by_i[4]),
        make_item("Sidón", by_i[5]),
        make_item("Damasco", by_i[6]),
        make_item("Tiro", by_i[7]),
        make_item("Dan", by_i[8]),
        make_item("Jerusalén", by_i[9]),
        make_item("Gaza", by_i[10]),
        make_item("Beer-seba", by_i[11]),
        make_item("Aroer", by_i[12]),
        make_item("V. t. de Egipto", poly([[25, 405], [75, 405], [108, 470], [56, 488]]), "poly", True),
        make_item("Tamar", by_i[14]),
        make_item("Ezión-guéber", by_i[15]),
        make_item("Elat (Elot)", merge([17, 18])),
    ]


def render_qa(slug, items):
    src = os.path.join(MAPS_DIR, f"{slug}.jpg")
    img = Image.open(src).convert("RGBA")
    overlay = Image.new("RGBA", img.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", max(11, img.width // 95))
    except Exception:
        font = ImageFont.load_default()

    for it in items:
        pts = [tuple(p) for p in it["c"]]
        color = (220, 40, 80, 230) if it.get("manual") else (0, 140, 200, 230)
        fill = (255, 220, 80, 55) if it.get("manual") else (80, 220, 255, 50)
        if len(pts) >= 3:
            draw.polygon(pts, fill=fill, outline=color)
            draw.line(pts + [pts[0]], fill=color, width=2)
        cx = sum(p[0] for p in pts) / len(pts)
        y0 = min(p[1] for p in pts)
        txt = it["t"]
        if len(txt) > 26:
            txt = txt[:24] + "…"
        draw.text((max(2, cx - len(txt) * 3), max(2, y0 - 13)), txt, fill=(20, 20, 20, 240), font=font)

    out = Image.alpha_composite(img, overlay).convert("RGB")
    out.save(os.path.join(SCRATCH_DIR, f"qa_{slug}.jpg"), quality=82)


def main():
    raw_txt = open(UPLOAD_DATOS, encoding="utf-8").read()
    old_data = json.loads(raw_txt[raw_txt.find("["): raw_txt.rfind("]") + 1])
    raw_ocr = json.load(open(RAW_OCR_PATH, encoding="utf-8"))

    specs = [
        ("naciones-expulsadas", "Naciones que habían de ser expulsadas", "Conquista", lambda: build_naciones(old_data[0])),
        ("ruta-del-exodo", "Ruta del éxodo", "Éxodo", lambda: build_exodo(raw_ocr["ruta-del-exodo.jpg"])),
        ("patriarcas-tierra-prometida", "El mundo de los patriarcas (Tierra Prometida)", "Patriarcas", lambda: build_patriarcas_tierra(raw_ocr["patriarcas-tierra-prometida.jpg"])),
        ("patriarcas-vista-general", "El mundo de los patriarcas (Vista general)", "Patriarcas", lambda: build_patriarcas_general(raw_ocr["patriarcas-vista-general.jpg"])),
        ("tierras-de-la-biblia", "Las tierras de la Biblia y ciudades principales", "General", lambda: build_tierras_biblia(raw_ocr["tierras-de-la-biblia.jpg"])),
        ("seccion-transversal", "Sección transversal de la Tierra Prometida", "Geografía", lambda: [make_item(it["t"], it["c"], "rect", True) for it in old_data[5]["data"]]),
        ("topografia-tierra-prometida", "Topografía de la Tierra Prometida", "Geografía", lambda: [make_item(it["t"], it["c"], "rect", True) for it in old_data[6]["data"]]),
        ("tribus-y-jueces", "Tribus de Israel y jueces", "Jueces", lambda: build_tribus(raw_ocr["tribus-y-jueces.jpg"])),
        ("fronteras-salomon", "Fronteras en el tiempo de Salomón", "Monarquía", lambda: build_fronteras(raw_ocr["fronteras-salomon.jpg"])),
        ("david-y-salomon-caminos", "Territorio y caminos (David y Salomón)", "Monarquía", lambda: build_david(raw_ocr["david-y-salomon-caminos.jpg"])),
    ]

    seed_maps = []
    for slug, title, category, builder in specs:
        img_path = os.path.join(MAPS_DIR, f"{slug}.jpg")
        w, h = Image.open(img_path).size
        data = builder()
        # Clamp all coordinates to image bounds
        for it in data:
            it["c"] = [[max(0, min(w, int(p[0]))), max(0, min(h, int(p[1])))] for p in it["c"]]
        entry = {
            "id": slug,
            "slug": slug,
            "title": title,
            "category": category,
            "imageUrl": f"/maps/{slug}.jpg",
            "refW": w,
            "refH": h,
            "data": data,
            "missingLabels": [],
        }
        seed_maps.append(entry)
        render_qa(slug, data)
        print(f"OK {slug:32s} {w}x{h} -> {len(data):3d} etiquetas")

    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(seed_maps, f, ensure_ascii=False, separators=(",", ":"))
    sz = os.path.getsize(OUT_JSON)
    print(f"\nGuardado {OUT_JSON} ({len(seed_maps)} mapas, {sz} bytes)")


if __name__ == "__main__":
    main()
