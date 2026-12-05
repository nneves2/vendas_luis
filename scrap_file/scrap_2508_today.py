import pandas as pd
import numpy as np
import warnings

warnings.filterwarnings("ignore", category=UserWarning, module='openpyxl')

file_name = 'vendas.xlsm'
output_file = 'vendas_2508_today.csv'
target_sheets = ['Janeiro 2026', 'Fevereiro 2026', 'Março 2026', 'Abril 2026', 'Maio 2026',
                 'Agosto 2025', 'Setembro 2025', 'Outubro 2025', 'Novembro 2025', 'Dezembro 2025']

def extract_from_sheet(sheet_name):
    print(f"➜ Scanning: {sheet_name}")
    try:
        df = pd.read_excel(file_name, sheet_name=sheet_name, header=None)
    except Exception as e:
        print(f"   Error: {e}")
        return []

    known_labels = {
        'nome', 'nif', 'telemovel', 'email',
        'modelo', 'data encomenda', 'car', 'chassi', 'matrícula', 'matricula', 'data entrega', 'comissão', 'contrato serviços',
        'valor venda', 'pagamento', 'financeira', 'valor financiado', 'periodo', 'mensalidade', 'taxa',
        'marca /modelo', 'valor', 'data avaliação'
    }

    def is_label(value):
        if value is None:
            return False
        value_norm = str(value).strip().lower()
        return value_norm in known_labels

    def get_immediate_next(row_vals, col):
        """Get the immediate next cell only. If empty, return None."""
        next_col = col + 1
        if next_col < len(row_vals):
            val = row_vals[next_col]
            if pd.notna(val) and str(val).strip() != "":
                return val
        return None

    def assign_field(record, label, col, row_vals):
        label_norm = str(label).strip().lower()
        value = get_immediate_next(row_vals, col)
        if value is None:
            return

        if label_norm == 'nome':
            record['Cliente_Nome'] = value
        elif label_norm == 'nif':
            record['Nif'] = value
        elif label_norm == 'telemovel':
            if 'Telemovel_1' not in record:
                record['Telemovel_1'] = value
            elif 'Telemovel_2' not in record:
                record['Telemovel_2'] = value
        elif label_norm == 'email':
            record['Email'] = value
        elif label_norm == 'modelo':
            record['Modelo'] = value
        elif label_norm == 'data encomenda':
            record['Data_Encomenda'] = value
        elif label_norm == 'car':
            record['Car'] = value
        elif label_norm == 'chassi':
            record['Chassi'] = value
        elif label_norm in ('matrícula', 'matricula'):
            if col < 16:
                record['Matricula'] = value
                # Blue cell: data_de_matricula is at col+2
                if col + 2 < len(row_vals):
                    data_mat = row_vals[col + 2]
                    if pd.notna(data_mat) and not is_label(data_mat):
                        record['Data_de_Matricula'] = data_mat
            else:
                record['Retoma_Matricula'] = value
        elif label_norm == 'data entrega':
            record['Data_Entrega'] = value
        elif label_norm == 'comissão':
            record['Comissao'] = value
        elif label_norm == 'contrato serviços':
            record['Contrato_Servicos'] = value
        elif label_norm == 'valor venda':
            record['Valor_Venda'] = value
        elif label_norm == 'pagamento':
            record['Pagamento'] = value
        elif label_norm == 'financeira':
            record['Financeira'] = value
        elif label_norm == 'valor financiado':
            record['Valor_Financiado'] = value
        elif label_norm == 'periodo':
            record['Periodo'] = value
        elif label_norm == 'mensalidade':
            record['Mensalidade'] = value
        elif label_norm == 'taxa':
            record['Taxa'] = value
        elif label_norm == 'marca /modelo':
            record['Retoma_Marca_Modelo'] = value
        elif label_norm == 'valor' and col >= 18:
            record['Retoma_Valor'] = value
        elif label_norm == 'data avaliação':
            record['Retoma_Data_Avaliacao'] = value

    sheet_records = []
    vp_rows = df[df.iloc[:, 0].astype(str).str.strip() == 'VP'].index.tolist()

    for i in range(len(vp_rows)):
        start_row = vp_rows[i] + 1
        end_row = vp_rows[i+1] if i+1 < len(vp_rows) else len(df)
        record = {'Mes': sheet_name}

        # Extract VP, VCL, VO from columns A, B, C
        for r in range(start_row, end_row):
            row_vals = df.iloc[r].tolist()
            
            # Get VP (column A)
            vp_val = row_vals[0] if len(row_vals) > 0 else None
            if pd.notna(vp_val) and str(vp_val).strip() != '':
                record['VP'] = str(vp_val).strip()
            
            # Get VCL (column B)
            vcl_val = row_vals[1] if len(row_vals) > 1 else None
            if pd.notna(vcl_val) and str(vcl_val).strip() != '':
                record['VCL'] = str(vcl_val).strip()
            
            # Get VO (column C)
            vo_val = row_vals[2] if len(row_vals) > 2 else None
            if pd.notna(vo_val) and str(vo_val).strip() != '':
                record['VO'] = str(vo_val).strip()
            
            # Extract from columns D onwards
            for c, cell in enumerate(row_vals[3:], start=3):
                if pd.isna(cell):
                    continue
                cell_text = str(cell).strip()
                if cell_text in {
                    'Nome', 'Nif', 'Telemovel', 'Email',
                    'Modelo', 'Data encomenda', 'Car', 'Chassi', 'Matrícula', 'Data entrega', 'Comissão', 'Contrato serviços',
                    'Valor venda', 'Pagamento', 'Financeira', 'Valor financiado', 'Periodo', 'Mensalidade', 'Taxa',
                    'Marca /Modelo', 'Matricula', 'Valor', 'Data avaliação'
                }:
                    assign_field(record, cell_text, c, row_vals)

        if len(record) > 1:
            sheet_records.append(record)

    return sheet_records

# --- Execution ---
all_results = []
for sheet in target_sheets:
    all_results.extend(extract_from_sheet(sheet))

if all_results:
    final_df = pd.DataFrame(all_results)
    
    # Reorder columns: Mes, VP, VCL, VO, then Nome, Telemovel_1, Telemovel_2, Email, then rest
    base_order = ['Mes', 'VP', 'VCL', 'VO', 'Cliente_Nome', 'Telemovel_1', 'Telemovel_2', 'Email']
    other_cols = [col for col in final_df.columns if col not in base_order]
    column_order = base_order + other_cols
    final_df = final_df[column_order]
    
    final_df.to_csv(output_file, index=False, encoding='utf-8-sig', sep=',')
    print(f"\n✅ Total records extracted: {len(final_df)}")
else:
    print("\n❌ No data found. Please check if the word 'Nome' is spelled exactly like that in the sheets.")