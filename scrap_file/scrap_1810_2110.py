import pandas as pd
import numpy as np
import unicodedata
import warnings

warnings.filterwarnings("ignore", category=UserWarning, module='openpyxl')


file_name = 'vendas.xlsm'
output_file = 'vendas_1810_2110.csv'

month_names = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho',
               'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']


def normalize_sheet_name(value):
    if pd.isna(value):
        return ''
    text = str(value).strip()
    text = unicodedata.normalize('NFKD', text).encode('ascii', 'ignore').decode('ascii')
    return text.lower()


def build_target_sheets(start_year=2018, start_month='Outubro', end_year=2021, end_month='Outubro'):
    result = []
    start_index = month_names.index(start_month)
    end_index = month_names.index(end_month) + 1
    
    for year in range(start_year, end_year + 1):
        first_month = start_index if year == start_year else 0
        last_month = end_index if year == end_year else 12
        for month_index in range(first_month, last_month):
            result.append(f"{month_names[month_index]} {year}")
    return result


def extract_from_sheet(sheet_name):
    print(f"➜ Scanning: {sheet_name}")
    try:
        df = pd.read_excel(file_name, sheet_name=sheet_name, header=None)
    except Exception as e:
        print(f"   Error: {e}")
        return []

    def normalize_text(value):
        if pd.isna(value):
            return ''
        text = str(value).strip()
        text = unicodedata.normalize('NFKD', text).encode('ascii', 'ignore').decode('ascii')
        return text.lower()

    def find_header_row():
        for i in range(min(20, len(df))):
            row = [normalize_text(x) for x in df.iloc[i].tolist()]
            if 'nome' in row and 'email' in row and 'valor venda' in row:
                return i
        return None

    header_row = find_header_row()
    if header_row is None:
        print(f"   Warning: could not find the current table header in {sheet_name}")
        return []

    header = []
    header_counts = {}
    for idx, cell in enumerate(df.iloc[header_row].tolist()):
        label = normalize_text(cell) or f'column_{idx}'
        count = header_counts.get(label, 0) + 1
        header_counts[label] = count
        header_name = f'{label}_{count}' if count > 1 else label
        header.append(header_name)

    table = pd.DataFrame(df.iloc[header_row + 1:].values, columns=header)

    footer_keywords = [
        'total', 'objectivo', 'matriculas', 'falta', 'encomendas',
        'financiamentos', 'santander', 'credibom', 'outros', 'actividade vn'
    ]

    def is_data_row(row):
        name = normalize_text(row.get('nome'))
        if not name or name == 'nan':
            return False
        if any(keyword in name for keyword in footer_keywords):
            return False

        # Exclude rows that are summaries/calculations with no real record fields.
        data_fields = [
            'car', 'chassi', 'matricula', 'valor venda', 'email',
            'telefone 1', 'telefone 2', 'interlocutor', 'tipo cliente'
        ]
        if not any(normalize_text(row.get(field)) for field in data_fields):
            return False

        return True

    def mapped_record(row):
        mapping = {
            'vp': 'VP',
            'vu': 'VU',
            'vo': 'VO',
            'nome': 'Cliente_Nome',
            'nif': 'Nif',
            'interlocutor': 'Interlocutor',
            'telefone 1': 'Telefone_1',
            'telefone 2': 'Telefone_2',
            'email': 'Email',
            'aniversario': 'Aniversario',
            'data venda': 'Data_Venda',
            'data': 'Data_Venda',
            'car': 'Car',
            'chassi': 'Chassi',
            'matricula': 'Matricula',
            'matricula_2': 'Retoma_Matricula',
            'pag.': 'Pagamento',
            'financeira': 'Financeira',
            'valor venda': 'Valor_Venda',
            'desconto %': 'Desconto_Perc',
            'sinal': 'Sinal',
            'valor fin.': 'Valor_Financiado',
            'taxa': 'Taxa',
            'periodo': 'Periodo',
            'kms': 'Kms',
            'mês': 'Meses',
            'retoma': 'Retoma',
            'valor': 'Retoma_Valor',
            'entrega': 'Entrega',
            'obs': 'Obs',
            'comissao': 'Comissao',
            'comissao extra': 'Comissao_Extra',
            'marca modelo': 'Marca_Modelo',
            'tipo cliente': 'Tipo_Cliente',
            'acitividade': 'Atividade'
        }

        rec = {'Mes': sheet_name}
        for src, dst in mapping.items():
            if src in row:
                rec[dst] = row[src]
        return rec

    sheet_records = []
    for _, row in table.iterrows():
        if not is_data_row(row):
            continue
        record = mapped_record(row)
        if len(record) > 1:
            sheet_records.append(record)

    return sheet_records

# --- Execution ---
xls = pd.ExcelFile(file_name)
available_sheets = {normalize_sheet_name(s): s for s in xls.sheet_names}
target_sheets = []
for candidate in build_target_sheets():
    normalized_candidate = normalize_sheet_name(candidate)
    if normalized_candidate in available_sheets:
        target_sheets.append(available_sheets[normalized_candidate])
    else:
        print(f"⚠️ Sheet not found: {candidate}")

print(f"Processing {len(target_sheets)} sheets from {file_name}")

all_results = []
for sheet in target_sheets:
    all_results.extend(extract_from_sheet(sheet))

if all_results:
    final_df = pd.DataFrame(all_results)
    
    # Reorder columns: VP, VU, VO, Nome, Telefone 1, Telefone 2, Email first, then rest
    base_order = ['Mes', 'VP', 'VU', 'VO', 'Cliente_Nome', 'Telefone_1', 'Telefone_2', 'Email']
    base_order = [col for col in base_order if col in final_df.columns]
    other_cols = [col for col in final_df.columns if col not in base_order]
    column_order = base_order + other_cols
    final_df = final_df[column_order]
    
    final_df.to_csv(output_file, index=False, encoding='utf-8-sig', sep=',')
    print(f"\n✅ Total records extracted: {len(final_df)}")
else:
    print("\n❌ No data found. Please check if the word 'Nome' is spelled exactly like that in the sheets.")