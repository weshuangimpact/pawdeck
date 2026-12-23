"""產生 Office 測試檔。用法：python scripts/make_fixtures.py"""
import zipfile
from docx import Document
from pptx import Presentation
from PIL import Image, ImageDraw
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
def xlsx(path, sheet, rows):
    strings, body = [], ''
    for r, row in enumerate(rows, 1):
        body += f'<row r="{r}">'
        for c, v in enumerate(row):
            ref = f'{chr(65+c)}{r}'
            if isinstance(v, str): strings.append(v); body += f'<c r="{ref}" t="s"><v>{len(strings)-1}</v></c>'
            elif isinstance(v, tuple): body += f'<c r="{ref}" s="1"><v>{v[0]}</v></c>'
            else: body += f'<c r="{ref}"><v>{v}</v></c>'
        body += '</row>'
    M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
    P = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', f'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="{P}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="{P}.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="{P}.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="{P}.styles+xml"/></Types>')
        z.writestr('_rels/.rels', f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{R}/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        z.writestr('xl/workbook.xml', f'<workbook xmlns="{M}" xmlns:r="{R}"><sheets><sheet name="{sheet}" sheetId="1" r:id="rId1"/></sheets></workbook>')
        z.writestr('xl/_rels/workbook.xml.rels', f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="{R}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId3" Type="{R}/styles" Target="styles.xml"/></Relationships>')
        z.writestr('xl/styles.xml', f'<styleSheet xmlns="{M}"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>')
        z.writestr('xl/sharedStrings.xml', f'<sst xmlns="{M}">' + ''.join(f'<si><t>{s}</t></si>' for s in strings) + '</sst>')
        z.writestr('xl/worksheets/sheet1.xml', f'<worksheet xmlns="{M}"><sheetData>{body}</sheetData></worksheet>')
if __name__ == '__main__':
    # 自訂造型測試用的「照片」：白底上的簡單圖形
    im = Image.new('RGB', (320, 320), 'white'); g = ImageDraw.Draw(im)
    g.ellipse((60, 120, 250, 260), fill='#c98a4b'); g.ellipse((170, 60, 280, 170), fill='#d99a5b'); g.ellipse((235, 95, 250, 110), fill='#222')
    for x in (80, 120, 180, 215): g.rectangle((x, 230, x + 20, 300), fill='#b87a3b')
    im.save('tests/fixtures/photo.png', optimize=True)
    d = Document(); d.add_heading('合約書'); d.add_paragraph('合約總價為新台幣 1,250,000 元整。')
    t = d.add_table(1, 2); t.cell(0, 0).text = '設備'; t.cell(0, 1).text = '300000'; d.save('tests/fixtures/a.docx')
    xlsx('tests/fixtures/a.xlsx', '報價', [['項目', '金額', '截止日'], ['影片製作', 120000, (46387,)]])
    p = Presentation(); p.core_properties.last_modified_by = ''; s = p.slides.add_slide(p.slide_layouts[0]); s.shapes.title.text = '專案 & 簡報'; p.save('tests/fixtures/a.pptx')
