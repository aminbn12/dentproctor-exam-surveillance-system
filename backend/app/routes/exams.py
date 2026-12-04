from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, selectinload
from typing import List, Optional
from app.database import get_db
from app.models.exam import Exam
from app.models.room import Room
from app.schemas.exam import ExamResponse, ExamCreate, ExamUpdate
from app.middleware.auth import get_admin_user
from app.models.user import User

router = APIRouter(prefix="/api/exams", tags=["exams"])

@router.get("", response_model=List[ExamResponse])
async def get_exams(
    db: Session = Depends(get_db),
    skip: int = 0,
    limit: int = 1000
):
    """Récupérer tous les examens (avec pagination et préchargement des salles)"""
    exams = db.query(Exam).options(
        selectinload(Exam.rooms)
    ).offset(skip).limit(limit).all()
    return exams

@router.post("", response_model=ExamResponse)
async def create_exam(
    exam: ExamCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user)
):
    """Créer un examen (avec association des salles)"""
    # 1. Valider que toutes les salles existent (si fournies)
    rooms_to_associate: List[Room] = []
    if exam.room_ids:
        for room_id in exam.room_ids:
            room = db.query(Room).filter(Room.id == room_id).first()
            if not room:
                raise HTTPException(
                    status_code=404,
                    detail=f"Salle avec ID '{room_id}' non trouvée"
                )
            rooms_to_associate.append(room)

    # 2. Créer l'examen
    new_exam = Exam(
        date=exam.date,
        time=exam.time,
        duration=exam.duration,
        promo=exam.promo,
        subject=exam.subject
    )
    db.add(new_exam)
    db.commit()
    db.refresh(new_exam)

    # 3. Associer les salles validées
    for room in rooms_to_associate:
        new_exam.rooms.append(room)
    db.commit()
    db.refresh(new_exam)

    return new_exam

@router.put("/{exam_id}", response_model=ExamResponse)
async def update_exam(
    exam_id: str,
    exam_data: ExamUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user)
):
    """Mettre à jour un examen"""
    exam = db.query(Exam).filter(Exam.id == exam_id).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Examen non trouvé")
    
    data_dict = exam_data.dict(exclude_unset=True)
    room_ids = data_dict.pop("room_ids", None)
    
    for key, value in data_dict.items():
        setattr(exam, key, value)
    
    if room_ids is not None:
        rooms = db.query(Room).filter(Room.id.in_(room_ids)).all()
        exam.rooms = rooms
    
    db.commit()
    db.refresh(exam)
    return exam

@router.delete("/{exam_id}")
async def delete_exam(
    exam_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user)
):
    """Supprimer un examen"""
    exam = db.query(Exam).filter(Exam.id == exam_id).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Examen non trouvé")
    
    db.delete(exam)
    db.commit()
    return {"message": "✅ Examen supprimé"}


from fastapi.responses import Response
from pydantic import BaseModel
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.drawing.image import Image as OpenpyxlImage
from openpyxl.worksheet.pagebreak import Break
from io import BytesIO
from datetime import datetime
import math
import os
import re

class MacroRowItem(BaseModel):
    date: str = ""
    time: str = ""
    endTime: str = ""
    promo: str = ""
    subject: str = ""
    room: str = ""
    profs: str = ""
    residents: str = ""
    adm: str = ""
    it: str = ""
    zone: str = ""

class MacroExportRequest(BaseModel):
    rows: List[MacroRowItem]
    title: Optional[str] = "Planning des surveillances pour les Examens Partiels du deuxième semestre 2025-2026"

FRENCH_DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]

def format_french_date(iso_date: str) -> str:
    try:
        dt = datetime.strptime(iso_date.strip(), "%Y-%m-%d")
        day_name = FRENCH_DAYS[dt.weekday()]
        return f"{day_name} {dt.strftime('%d/%m/%Y')}"
    except Exception:
        return iso_date.strip()

def get_iso_week_key(iso_date: str) -> Optional[str]:
    try:
        dt = datetime.strptime(iso_date.strip(), "%Y-%m-%d")
        iso_cal = dt.isocalendar()
        return f"{iso_cal[0]}-W{iso_cal[1]:02d}"
    except Exception:
        return None

def estimate_row_height_60pt(row: MacroRowItem) -> float:
    """Calcule la hauteur de ligne optimale pour une police de 60pt selon le retour à la ligne des colonnes."""
    col_texts_and_caps = [
        (row.subject or "", 27),
        (row.profs or "", 28),
        (row.residents or "", 28),
        (row.adm or "", 23),
        (row.it or "", 20),
        (row.zone or "", 22),
    ]
    max_lines = 1
    for text, cap in col_texts_and_caps:
        t = text.strip()
        if t:
            lines = math.ceil(len(t) / cap)
            if lines > max_lines:
                max_lines = lines
    height = max_lines * 82 + 16
    return float(min(409, max(95, height)))

PROMO_COLORS = {
    "FM6MD1": "FEF9C3", # yellow-100
    "FM6MD2": "DBEAFE", # blue-100
    "FM6MD3": "DCFCE7", # green-100
    "FM6MD4": "FFE4E6", # rose-100
    "FM6MD5": "F3E8FF", # purple-100
}

def resolve_logo_paths(base_dir: str):
    """Retourne les chemins absolus vers logo_um6ss.png et logo_faculte.png"""
    candidates_left = [
        os.path.join(base_dir, "public", "assets", "logo_um6ss.png"),
        os.path.join(base_dir, "dist", "assets", "logo_um6ss.png"),
    ]
    candidates_right = [
        os.path.join(base_dir, "public", "assets", "logo_faculte.png"),
        os.path.join(base_dir, "dist", "assets", "logo_faculte.png"),
    ]
    left_path = next((p for p in candidates_left if os.path.exists(p)), None)
    right_path = next((p for p in candidates_right if os.path.exists(p)), None)
    return left_path, right_path

def configure_sheet_page_setup(ws, fit_tall: int = 0, print_titles: Optional[str] = None):
    """Configure la feuille en Paysage A4, centrée, cadrée sur 1 page de large et fit_tall pages de haut (0 = automatique selon sauts de page de chaque semaine), avec zoom écran à 22%."""
    ws.views.sheetView[0].showGridLines = True
    ws.views.sheetView[0].zoomScale = 22

    ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = fit_tall

    ws.print_options.horizontalCentered = True
    ws.page_margins.left = 0.2
    ws.page_margins.right = 0.2
    ws.page_margins.top = 0.25
    ws.page_margins.bottom = 0.25
    ws.page_margins.header = 0.1
    ws.page_margins.footer = 0.1

    if print_titles:
        ws.print_title_rows = print_titles

def populate_main_planning_sheet(ws, payload: MacroExportRequest, base_dir: str):
    """Remplit la feuille principale du planning en police 60pt avec bannière officielle (2 logos + titre) et cadrage 1 semaine = 1 page."""
    if hasattr(ws, "_images"):
        ws._images.clear()
    for rng in list(ws.merged_cells.ranges):
        ws.unmerge_cells(str(rng))
    if ws.max_row > 1:
        ws.delete_rows(1, amount=ws.max_row)
    if hasattr(ws, "row_breaks") and hasattr(ws.row_breaks, "brk"):
        ws.row_breaks.brk.clear()

    title_text = (payload.title or "").strip() or "Planning des surveillances pour les Examens Partiels du deuxième semestre 2025-2026"
    left_logo_path, right_logo_path = resolve_logo_paths(base_dir)

    thin_side = Side(style='thin', color='D1D5DB')
    day_sep_top = Side(style='medium', color='94A3B8')

    thin_border = Border(
        left=thin_side,
        right=thin_side,
        top=thin_side,
        bottom=thin_side,
    )
    day_change_border = Border(
        left=thin_side,
        right=thin_side,
        top=day_sep_top,
        bottom=thin_side,
    )
    banner_border = Border(
        bottom=Side(style='medium', color='4F46E5')
    )
    white_fill = PatternFill(start_color="FFFFFF", end_color="FFFFFF", fill_type="solid")
    gray_fill = PatternFill(start_color="F1F5F9", end_color="F1F5F9", fill_type="solid")
    header_fill = PatternFill(start_color="4F46E5", end_color="4F46E5", fill_type="solid")
    header_font = Font(name="Calibri", size=60, bold=True, color="FFFFFF")
    header_align = Alignment(horizontal="center", vertical="center", wrap_text=True)

    # 1. Ligne 1 : Bannière officielle à l'échelle 60pt (Logo UM6SS à gauche, Titre 60pt au centre, Logo Faculté à droite)
    ws.row_dimensions[1].height = 240
    for col_idx in range(1, 12):
        c_banner = ws.cell(row=1, column=col_idx)
        c_banner.fill = white_fill
        c_banner.border = banner_border

    ws.merge_cells("A1:B1")
    ws.merge_cells("C1:I1")
    ws.merge_cells("J1:K1")

    title_cell = ws.cell(row=1, column=3, value=title_text)
    title_cell.font = Font(name="Calibri", size=60, bold=True, color="1E1B4B")
    title_cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    if left_logo_path:
        img_left = OpenpyxlImage(left_logo_path)
        img_left.width = 920
        img_left.height = 268
        ws.add_image(img_left, "A1")

    if right_logo_path:
        img_right = OpenpyxlImage(right_logo_path)
        img_right.width = 920
        img_right.height = 268
        ws.add_image(img_right, "J1")

    # 2. Ligne 2 : Espacement sous la bannière
    ws.row_dimensions[2].height = 24
    for col_idx in range(1, 12):
        ws.cell(row=2, column=col_idx).fill = white_fill

    # 3. Ligne 3 : En-têtes des colonnes du tableau en Police 60pt
    headers = [
        "Date", "Heure Début", "Heure Fin", "Promo", "Épreuve", "Salle",
        "Enseignants", "Résidents", "Administration", "EVALBOX / IT", "Resp. Zones"
    ]
    ws.row_dimensions[3].height = 115
    for col_idx, h_text in enumerate(headers, start=1):
        cell = ws.cell(row=3, column=col_idx, value=h_text)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = header_align
        cell.border = thin_border

    # 4. Lignes 4+ : Données du planning en Police 60pt avec saut de page automatique à chaque nouvelle semaine
    unique_dates_raw = []
    for r in payload.rows:
        if r.date and r.date not in unique_dates_raw:
            unique_dates_raw.append(r.date)

    prev_date = None
    prev_week_key = None
    nb_weeks = 1

    for r_idx, r in enumerate(payload.rows, start=4):
        curr_week_key = get_iso_week_key(r.date)
        if prev_week_key is not None and curr_week_key is not None and curr_week_key != prev_week_key:
            # Saut de page horizontal manuel avant la première ligne de la nouvelle semaine
            ws.row_breaks.append(Break(id=r_idx - 1, man=True))
            nb_weeks += 1
        if curr_week_key is not None:
            prev_week_key = curr_week_key

        is_new_day = (prev_date is not None and r.date != prev_date)
        prev_date = r.date
        row_border = day_change_border if is_new_day else thin_border

        # Nettoyer les mentions (Resp...) uniquement pour l'affichage de la colonne G sur Feuil1
        clean_profs = re.sub(r'\(Resp(?:\s*\d*)?\)', '', r.profs or '', flags=re.IGNORECASE)
        clean_profs = re.sub(r'\s*,\s*', ', ', clean_profs).strip(' ,')

        row_values = [
            r.date, r.time, r.endTime, r.promo, r.subject, r.room,
            clean_profs, r.residents, r.adm, r.it, r.zone
        ]
        for col_idx, val in enumerate(row_values, start=1):
            ws.cell(row=r_idx, column=col_idx, value=val)
        ws.row_dimensions[r_idx].height = estimate_row_height_60pt(r)

        date_idx = unique_dates_raw.index(r.date) if r.date in unique_dates_raw else 0
        is_alt_day = (date_idx % 2 == 1)
        day_fill = gray_fill if is_alt_day else white_fill

        bg_promo = PROMO_COLORS.get(r.promo, "FFFFFF")
        promo_fill = PatternFill(start_color=bg_promo, end_color=bg_promo, fill_type="solid")

        for col_idx in range(1, 12):
            cell = ws.cell(row=r_idx, column=col_idx)
            cell.border = row_border
            cell.font = Font(name="Calibri", size=60)

            if col_idx in [1, 2, 3]:  # Date, Heures
                cell.fill = day_fill
                cell.alignment = Alignment(horizontal="center", vertical="center")
            elif col_idx == 4:  # Promo
                cell.fill = promo_fill
                cell.font = Font(name="Calibri", size=60, bold=True)
                cell.alignment = Alignment(horizontal="center", vertical="center")
            elif col_idx == 5:  # Épreuve
                cell.fill = promo_fill
                cell.font = Font(name="Calibri", size=60, bold=True)
                cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
            elif col_idx == 6:  # Salle
                cell.fill = day_fill
                cell.font = Font(name="Calibri", size=60, bold=True, color="DC2626")
                cell.alignment = Alignment(horizontal="center", vertical="center")
            else:  # Surveillants
                cell.fill = day_fill
                cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)

    col_widths = {
        "A": 68, "B": 68, "C": 60, "D": 52, "E": 165, "F": 80,
        "G": 175, "H": 175, "I": 145, "J": 125, "K": 135
    }
    for col, w in col_widths.items():
        ws.column_dimensions[col].width = w

    last_data_row = max(3, 3 + len(payload.rows))
    ws.print_area = f"A1:K{last_data_row}"

    # Cadrage : 1 page de large ; si 1 seule semaine -> 1 page de haut, si plusieurs semaines -> 1 page par semaine via sauts de page manuels
    configure_sheet_page_setup(ws, fit_tall=(1 if nb_weeks <= 1 else 0), print_titles="1:3")


@router.post("/export-xlsx")
async def export_xlsx(
    payload: MacroExportRequest
):
    """Générer le fichier Excel standard (.xlsx natif) en police 60pt avec les 2 logos officiels et cadrage 1 semaine = 1 page."""
    base_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Feuil1"

    populate_main_planning_sheet(ws, payload, base_dir)

    buf = BytesIO()
    wb.save(buf)
    content = buf.getvalue()

    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": "attachment; filename=Planning_Surveillances.xlsx"
        }
    )


@router.post("/export-macro-xlsm")
async def export_macro_xlsm(
    payload: MacroExportRequest
):
    """Générer le classeur .xlsm officiel pré-rempli en police 60pt, avec bannière sur Feuil1 et les 5 feuilles de catégories."""
    base_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
    template_path = os.path.join(base_dir, "public", "Modele_Planning_Surveillance.xlsm")
    if not os.path.exists(template_path):
        template_path = os.path.join(base_dir, "dist", "Modele_Planning_Surveillance.xlsm")
    if not os.path.exists(template_path):
        template_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "public", "Modele_Planning_Surveillance.xlsm"))
    
    if not os.path.exists(template_path):
        raise HTTPException(status_code=404, detail="Modèle .xlsm introuvable")
    
    wb = openpyxl.load_workbook(template_path, keep_vba=True)
    ws = wb["Feuil1"]
    
    # 1. Remplir Feuil1 en police 60pt avec 1 semaine par page
    populate_main_planning_sheet(ws, payload, base_dir)

    # 2. Pré-génération et mise en forme des 5 feuilles d'analyse en police 60pt
    SHEETS_CONFIG = [
        ("Enseignants", lambda row: row.profs),
        ("Residents", lambda row: row.residents),
        ("Administration", lambda row: row.adm),
        ("IT", lambda row: row.it),
        ("RespZones", lambda row: row.zone)
    ]

    unique_dates = []
    for r in payload.rows:
        d = format_french_date(r.date)
        if d not in unique_dates:
            unique_dates.append(d)

    thin_border = Border(
        left=Side(style='thin', color='D1D5DB'),
        right=Side(style='thin', color='D1D5DB'),
        top=Side(style='thin', color='D1D5DB'),
        bottom=Side(style='thin', color='D1D5DB'),
    )
    banner_border = Border(
        bottom=Side(style='medium', color='4F46E5')
    )
    white_fill = PatternFill(start_color="FFFFFF", end_color="FFFFFF", fill_type="solid")
    indigo_fill = PatternFill(start_color="4F46E5", end_color="4F46E5", fill_type="solid")
    indigo_font = Font(name="Calibri", size=60, bold=True, color="FFFFFF")
    sub_fill = PatternFill(start_color="E0E7FF", end_color="E0E7FF", fill_type="solid")
    sub_font = Font(name="Calibri", size=54, bold=True, color="1E1B4B")
    amber_fill = PatternFill(start_color="FEF3C7", end_color="FEF3C7", fill_type="solid")
    amber_font = Font(name="Calibri", size=60, bold=True, color="78350F")

    title_text = (payload.title or "").strip() or "Planning des surveillances pour les Examens Partiels du deuxième semestre 2025-2026"
    left_logo_path, right_logo_path = resolve_logo_paths(base_dir)
    teachers_resp_meta = {}  # clean_nom -> {"digit": str, "promo": str}

    for sheet_name, get_staff_fn in SHEETS_CONFIG:
        if sheet_name in wb.sheetnames:
            del wb[sheet_name]
        calc_ws = wb.create_sheet(title=sheet_name)

        total_cols = 2 + len(unique_dates) * 2
        banner_cols = max(total_cols, 8)

        # Ligne 1 : Bannière officielle en 60pt avec les 2 logos proportionnels
        calc_ws.row_dimensions[1].height = 240
        for col_idx in range(1, banner_cols + 1):
            c_b = calc_ws.cell(row=1, column=col_idx)
            c_b.fill = white_fill
            c_b.border = banner_border

        title_end_col_letter = get_column_letter(banner_cols - 2)
        right_logo_start_letter = get_column_letter(banner_cols - 1)
        right_logo_end_letter = get_column_letter(banner_cols)

        calc_ws.merge_cells(f"B1:{title_end_col_letter}1")
        calc_ws.merge_cells(f"{right_logo_start_letter}1:{right_logo_end_letter}1")

        t_cell = calc_ws.cell(row=1, column=2, value=title_text)
        t_cell.font = Font(name="Calibri", size=60, bold=True, color="1E1B4B")
        t_cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

        if left_logo_path:
            img_l = OpenpyxlImage(left_logo_path)
            img_l.width = 920
            img_l.height = 268
            calc_ws.add_image(img_l, "A1")

        if right_logo_path:
            img_r = OpenpyxlImage(right_logo_path)
            img_r.width = 920
            img_r.height = 268
            calc_ws.add_image(img_r, f"{right_logo_start_letter}1")

        # Ligne 2 : Sous-bannière catégorie en 60pt
        calc_ws.row_dimensions[2].height = 110
        sub_title_cell = calc_ws.cell(row=2, column=1, value=f"PLANNING - {sheet_name.upper()}")
        sub_title_cell.font = Font(name="Calibri", size=60, bold=True, color="1E1B4B")
        sub_title_cell.alignment = Alignment(horizontal="left", vertical="center")
        
        # Lignes 3 & 4 : En-têtes de tableau
        h_row1 = 3
        h_row2 = 4
        data_start_row = 5

        calc_ws.row_dimensions[h_row1].height = 105
        calc_ws.row_dimensions[h_row2].height = 95
        
        calc_ws.cell(row=h_row1, column=1, value="CATEGORIE")
        calc_ws.cell(row=h_row2, column=1, value=f"Surveillant ({sheet_name})")
        
        c = 2
        for d in unique_dates:
            calc_ws.cell(row=h_row1, column=c, value=d)
            calc_ws.merge_cells(start_row=h_row1, start_column=c, end_row=h_row1, end_column=c+1)
            calc_ws.cell(row=h_row2, column=c, value="Matin")
            calc_ws.cell(row=h_row2, column=c+1, value="Aprem")
            c += 2
            
        calc_ws.cell(row=h_row1, column=c, value="TOTAL")
        calc_ws.cell(row=h_row2, column=c, value="General")
        total_cols = c
        
        # Agréger le personnel
        person_counts = {}
        person_resp_info = {}  # clean_nom -> {"digit": str, "color": str}

        for r in payload.rows:
            d = format_french_date(r.date)
            try:
                h_val = int(r.time.split(":")[0])
            except:
                h_val = 9
            period = "Matin" if h_val < 13 else "Aprem"
            names_str = get_staff_fn(r) or ""
            for n in names_str.replace("\n", ",").split(","):
                raw_nom = n.strip()
                resp_match = re.search(r'\(Resp(?:\s*(\d+))?\)', raw_nom, re.IGNORECASE)
                is_resp = bool(resp_match)
                clean_nom = re.sub(r'\(Resp(?:\s*\d*)?\)', '', raw_nom, flags=re.IGNORECASE).strip()
                if not clean_nom:
                    continue
                if clean_nom not in person_counts:
                    person_counts[clean_nom] = {}
                k_slot = (d, period)
                person_counts[clean_nom][k_slot] = person_counts[clean_nom].get(k_slot, 0) + 1

                if sheet_name == "Enseignants" and is_resp and clean_nom not in person_resp_info:
                    digit = resp_match.group(1) if (resp_match and resp_match.group(1)) else None
                    if not digit:
                        m_p = re.search(r'\d+$', r.promo or '')
                        digit = m_p.group(0) if m_p else (r.promo[-1:] if r.promo else "")
                    if not digit:
                        digit = "1"
                    
                    p_color = PROMO_COLORS.get(r.promo, "")
                    if not p_color:
                        p_color = PROMO_COLORS.get(f"FM6MD{digit}", "FEF9C3")
                    
                    person_resp_info[clean_nom] = {
                        "digit": digit,
                        "color": p_color
                    }
                    teachers_resp_meta[clean_nom] = {
                        "digit": digit,
                        "promo": r.promo or f"FM6MD{digit}"
                    }

        r_idx = data_start_row
        for p_name in sorted(person_counts.keys()):
            resp_info = person_resp_info.get(p_name) if sheet_name == "Enseignants" else None
            if resp_info:
                display_name = f"{p_name} (Resp {resp_info['digit']})"
                c1 = calc_ws.cell(row=r_idx, column=1, value=display_name)
                c_color = resp_info["color"]
                c1.fill = PatternFill(start_color=c_color, end_color=c_color, fill_type="solid")
                c1.font = Font(name="Calibri", size=60, bold=True, color="1E1B4B")
            else:
                c1 = calc_ws.cell(row=r_idx, column=1, value=p_name)
                c1.font = Font(name="Calibri", size=60, bold=True, color="1E293B")
            
            total_p = 0
            c = 2
            for d in unique_dates:
                v_m = person_counts[p_name].get((d, "Matin"), 0)
                v_a = person_counts[p_name].get((d, "Aprem"), 0)
                
                cell_m = calc_ws.cell(row=r_idx, column=c, value="-" if v_m == 0 else v_m)
                cell_m.font = Font(name="Calibri", size=60, bold=(v_m > 0))
                
                cell_a = calc_ws.cell(row=r_idx, column=c+1, value="-" if v_a == 0 else v_a)
                cell_a.font = Font(name="Calibri", size=60, bold=(v_a > 0))
                
                total_p += v_m + v_a
                c += 2
            total_cell = calc_ws.cell(row=r_idx, column=c, value=total_p)
            total_cell.font = Font(name="Calibri", size=60, bold=True)
            r_idx += 1
            
        if r_idx == data_start_row:
            c_empty = calc_ws.cell(row=data_start_row, column=1, value=f"(Aucune affectation détectée pour {sheet_name})")
            c_empty.font = Font(name="Calibri", size=60, italic=True)
            r_idx = data_start_row + 1
            
        # Mise en forme Lignes 3 et 4 (en-têtes)
        for c_i in range(1, total_cols + 1):
            cell_h1 = calc_ws.cell(row=h_row1, column=c_i)
            cell_h1.fill = indigo_fill
            cell_h1.font = indigo_font
            cell_h1.alignment = Alignment(horizontal="center", vertical="center", wrap_text=False)
            cell_h1.border = thin_border
            
            cell_h2 = calc_ws.cell(row=h_row2, column=c_i)
            cell_h2.fill = sub_fill
            cell_h2.font = sub_font
            cell_h2.alignment = Alignment(horizontal="center", vertical="center", wrap_text=False)
            cell_h2.border = thin_border

        for row_i in range(data_start_row, r_idx):
            calc_ws.row_dimensions[row_i].height = 90
            for c_i in range(1, total_cols + 1):
                cell = calc_ws.cell(row=row_i, column=c_i)
                cell.border = thin_border
                if c_i == 1:
                    cell.alignment = Alignment(horizontal="left", vertical="center")
                elif c_i == total_cols:
                    cell.fill = amber_fill
                    cell.font = amber_font
                    cell.alignment = Alignment(horizontal="center", vertical="center")
                else:
                    cell.alignment = Alignment(horizontal="center", vertical="center")

        # Largeurs de colonnes calibrées pour police 60pt
        calc_ws.column_dimensions["A"].width = 175
        for col_i in range(2, banner_cols + 1):
            col_letter = get_column_letter(col_i)
            calc_ws.column_dimensions[col_letter].width = 65

        configure_sheet_page_setup(calc_ws, fit_tall=1, print_titles="1:4")

    # Feuille technique très masquée (_Meta) contenant la liste des enseignants responsables pour la macro VBA
    # (aucune colonne supplémentaire sur Feuil1)
    if "_Meta" in wb.sheetnames:
        del wb["_Meta"]
    meta_ws = wb.create_sheet(title="_Meta")
    meta_ws.cell(row=1, column=1, value="Nom")
    meta_ws.cell(row=1, column=2, value="Digit")
    meta_ws.cell(row=1, column=3, value="Promo")
    for m_idx, (t_name, info) in enumerate(sorted(teachers_resp_meta.items()), start=2):
        meta_ws.cell(row=m_idx, column=1, value=t_name)
        meta_ws.cell(row=m_idx, column=2, value=info["digit"])
        meta_ws.cell(row=m_idx, column=3, value=info["promo"])
    meta_ws.sheet_state = "veryHidden"

    buf = BytesIO()
    wb.save(buf)
    content = buf.getvalue()
    
    return Response(
        content=content,
        media_type="application/vnd.ms-excel.sheet.macroEnabled.12",
        headers={
            "Content-Disposition": "attachment; filename=Planning_Surveillances_Macro.xlsm"
        }
    )
