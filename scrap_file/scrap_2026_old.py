
import pandas as pd
import numpy as np
import warnings

# Suppress that openpyxl warning
warnings.filterwarnings("ignore", category=UserWarning, module='openpyxl')

file_name = 'vendas.xlsm'
output_file = 'vendas_2508_2604.csv'
target_sheets = ['Janeiro 2026', 'Fevereiro 2026', 'Março 2026', 'Abril 2026',
                 'Agosto 2025', 'Setembro 2025', 'Outubro 2025', 'Novembro 2025', 'Dezembro 2025']

def get_nearby_value(df, start_row, row_offset, label_text):
    """
    Searches a specific row for a label and returns the first 
    non-empty cell to its right.
    """
    try:
        target_row = start_row + row_offset
        if target_row >= len(df):
            return None
        
        row_data = df.iloc[target_row].astype(str).str.strip().str.lower()
        
        # Find where the label is in this row
        for col_idx, cell_content in enumerate(row_data):
            if label_text.lower() in cell_content:
                # Once label found, look at the next 3 cells for the value
                for search_offset in range(1, 4):
                    val = df.iloc[target_row, col_idx + search_offset]
                    if pd.notna(val) and str(val).strip() != "":
                        return val
    except:
        pass
    return None

def extract_from_sheet(sheet_name):
    print(f"➜ Processing: {sheet_name}")
    try:
        df = pd.read_excel(file_name, sheet_name=sheet_name, header=None)
    except Exception as e:
        print(f"   Error opening sheet {sheet_name}: {e}")
        return []
    
    sheet_records = []
    
    # Scan every row for the 'Nome' label
    for i in range(len(df)):
        # Check if 'Nome' exists in the first few columns of this row
        row_start = df.iloc[i, 0:10].astype(str).str.strip().str.lower()
        
        if "nome" in row_start.values:
            # Found the start of a block!
            record = {
                'Mes': sheet_name,
                
                # CLIENTE
                'Cliente_Nome': get_nearby_value(df, i, 0, "Nome"),
                'Nif': get_nearby_value(df, i, 1, "Nif"),
                'Telemovel': get_nearby_value(df, i, 2, "Telemovel"),
                'Email': get_nearby_value(df, i, 4, "Email"),
                
                # VIATURA
                'Viatura_Modelo': get_nearby_value(df, i, 0, "Modelo"),
                'Data_Encomenda': get_nearby_value(df, i, 1, "Data encomenda"),
                'Chassi': get_nearby_value(df, i, 2, "Chassi"),
                'Matricula': get_nearby_value(df, i, 3, "Matrícul") or get_nearby_value(df, i, 3, "Matricula"),
                
                # PAGAMENTO
                'Valor_Venda': get_nearby_value(df, i, 0, "Valor venda"),
                'Pagamento_Tipo': get_nearby_value(df, i, 1, "Pagamento"),
                'Financeira': get_nearby_value(df, i, 2, "Financeira"),
                
                # FINANCIAMENTO (Row i+4 usually contains these labels)
                'Mensalidade': get_nearby_value(df, i, 4, "Mensalidade"),
                'Taxa': get_nearby_value(df, i, 4, "Taxa"),
                
                # RETOMA (Row i, i+1, i+2)
                'Retoma_Marca': get_nearby_value(df, i, 0, "Marca /Modelo") or get_nearby_value(df, i, 1, "Marca /Modelo"),
                'Retoma_Matricula': get_nearby_value(df, i, 1, "Matricula") if get_nearby_value(df, i, 1, "Matricula") != get_nearby_value(df, i, 3, "Matricula") else None,
                'Retoma_Valor': get_nearby_value(df, i, 2, "Valor"),
                
                # OBS (Hardcoded as it doesn't usually have a label next to it)
                'Obs': df.iloc[i+6, 14] if i+6 < len(df) else ""
            }
            
            # Final check: skip if it's just a header or empty
            name_str = str(record['Cliente_Nome']).lower()
            if pd.notna(record['Cliente_Nome']) and name_str != "nome" and name_str != "nan":
                sheet_records.append(record)
                
    return sheet_records

# --- Execution ---
all_results = []
for s in target_sheets:
    all_results.extend(extract_from_sheet(s))

if all_results:
    final_df = pd.DataFrame(all_results)
    final_df.to_csv(output_file, index=False, encoding='utf-8-sig', sep=',')
    print(f"\n✅ Finished! {len(final_df)} records saved to {output_file}")
else:
    print("\n❌ No data was found. Please check that the labels match exactly.")