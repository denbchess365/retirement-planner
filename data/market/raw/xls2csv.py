# One-off converter: export the two sheets of Damodaran's histretSP.xls that
# scripts/build-market-data.mjs reads, as CSV with full float precision.
# Needs xlrd 2.0.1 (reads legacy .xls). Not part of the app build.
#   pip install --target /tmp/pylib xlrd==2.0.1
#   python3 -I data/market/raw/xls2csv.py /tmp/pylib /path/to/histretSP.xls data/market/raw
import sys, csv, os, datetime
sys.path.insert(0, sys.argv[1])
import xlrd
book = xlrd.open_workbook(sys.argv[2])
for sheet, out in [('Returns by year', 'histretSP_Returns_by_year.csv'),
                   ('Inflation Rate', 'histretSP_Inflation_Rate.csv')]:
    s = book.sheet_by_name(sheet)
    with open(os.path.join(sys.argv[3], out), 'w', newline='') as f:
        w = csv.writer(f, lineterminator='\n')
        for r in range(s.nrows):
            row = []
            for c in range(s.ncols):
                cell = s.cell(r, c)
                v = cell.value
                if cell.ctype == xlrd.XL_CELL_DATE or (c == 1 and str(s.cell_value(r, 0)).strip() == 'Date updated:' and isinstance(v, float)):
                    v = datetime.datetime(*xlrd.xldate_as_tuple(v, book.datemode)).date().isoformat()
                elif isinstance(v, float):
                    v = repr(v)
                row.append(v)
            while row and row[-1] == '':
                row.pop()
            w.writerow(row)
