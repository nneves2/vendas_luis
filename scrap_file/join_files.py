# Concatenate vendas_1810_2110.csv, vendas_2111_2507.csv, vendas_2508_today.csv with unified headers
import csv
import os

# Unified header (all possible columns from the three files)
unified_header = [
	'Mes', 'VP', 'VU', 'VCL', 'VO', 'Cliente_Nome', 'Telemovel_1', 'Telemovel_2',
	'Email', 'Interlocutor', 'Aniversario', 'Chassi', 'Matricula', 'Retoma_Matricula', 'Pagamento', 'Financeira',
	'Valor_Venda', 'Valor_Financiado', 'Taxa', 'Periodo', 'Retoma', 'Retoma_Valor', 'Entrega', 'Data_Entrega',
	'Obs', 'Comissao', 'Marca_Modelo', 'Modelo', 'Tipo_Cliente', 'Atividade', 'Car', 'Nif', 'Sinal',
	'Comissao_Extra', 'Data_Venda', 'Data_Encomenda', 'Desconto_Perc', 'Kms', 'Mensalidade', 'Contrato_Servicos',
	'Retoma_Marca_Modelo', 'Data_de_Matricula', 'Retoma_Data_Avaliacao'
]

# Map file-specific headers to unified header
file_mappings = [
	{
		'filename': '../vendas_1810_2110.csv',
		'header_map': {
			'Mes': 'Mes', 'VP': 'VP', 'VU': 'VU', 'VO': 'VO', 'Cliente_Nome': 'Cliente_Nome',
			'Telefone_1': 'Telefone_1', 'Telefone_2': 'Telefone_2', 'Email': 'Email', 'Interlocutor': 'Interlocutor',
			'Aniversario': 'Aniversario', 'Chassi': 'Chassi', 'Matricula': 'Matricula',
			'Retoma_Matricula': 'Retoma_Matricula', 'Pagamento': 'Pagamento', 'Financeira': 'Financeira',
			'Valor_Venda': 'Valor_Venda', 'Valor_Financiado': 'Valor_Financiado', 'Taxa': 'Taxa',
			'Periodo': 'Periodo', 'Retoma': 'Retoma', 'Retoma_Valor': 'Retoma_Valor', 'Entrega': 'Entrega',
			'Obs': 'Obs', 'Comissao': 'Comissao', 'Marca_Modelo': 'Marca_Modelo', 'Tipo_Cliente': 'Tipo_Cliente',
			'Atividade': 'Atividade', 'Car': 'Car', 'Nif': 'Nif', 'Sinal': 'Sinal',
			'Comissao_Extra': 'Comissao_Extra', 'Data_Venda': 'Data_Venda', 'Desconto_Perc': 'Desconto_Perc'
		}
	},
	{
		'filename': '../vendas_2111_2507.csv',
		'header_map': {
			'Mes': 'Mes', 'VP': 'VP', 'VU': 'VU', 'VO': 'VO', 'Cliente_Nome': 'Cliente_Nome',
			'Telefone_1': 'Telefone_1', 'Telefone_2': 'Telefone_2', 'Email': 'Email', 'Nif': 'Nif',
			'Interlocutor': 'Interlocutor', 'Data_Venda': 'Data_Venda', 'Car': 'Car', 'Chassi': 'Chassi',
			'Matricula': 'Matricula', 'Retoma_Matricula': 'Retoma_Matricula', 'Pagamento': 'Pagamento',
			'Financeira': 'Financeira', 'Valor_Venda': 'Valor_Venda', 'Desconto_Perc': 'Desconto_Perc',
			'Sinal': 'Sinal', 'Valor_Financiado': 'Valor_Financiado', 'Taxa': 'Taxa', 'Periodo': 'Periodo',
			'Kms': 'Kms', 'Retoma': 'Retoma', 'Retoma_Valor': 'Retoma_Valor', 'Entrega': 'Entrega',
			'Obs': 'Obs', 'Comissao': 'Comissao', 'Comissao_Extra': 'Comissao_Extra',
			'Marca_Modelo': 'Marca_Modelo', 'Tipo_Cliente': 'Tipo_Cliente', 'Atividade': 'Atividade',
			'Aniversario': 'Aniversario'
		}
	},
	{
		'filename': '../vendas_2508_today.csv',
		'header_map': {
			'Mes': 'Mes', 'VP': 'VP', 'VCL': 'VCL', 'VO': 'VO', 'Cliente_Nome': 'Cliente_Nome',
			'Telemovel_1': 'Telemovel_1', 'Telemovel_2': 'Telemovel_2', 'Email': 'Email', 'Modelo': 'Modelo',
			'Valor_Venda': 'Valor_Venda', 'Nif': 'Nif', 'Data_Encomenda': 'Data_Encomenda', 'Car': 'Car',
			'Pagamento': 'Pagamento', 'Chassi': 'Chassi', 'Matricula': 'Matricula', 'Data_de_Matricula': 'Data_de_Matricula',
			'Data_Entrega': 'Data_Entrega', 'Comissao': 'Comissao', 'Retoma_Marca_Modelo': 'Retoma_Marca_Modelo',
			'Retoma_Matricula': 'Retoma_Matricula', 'Retoma_Valor': 'Retoma_Valor', 'Financeira': 'Financeira',
			'Valor_Financiado': 'Valor_Financiado', 'Periodo': 'Periodo', 'Mensalidade': 'Mensalidade',
			'Taxa': 'Taxa', 'Contrato_Servicos': 'Contrato_Servicos', 'Retoma_Data_Avaliacao': 'Retoma_Data_Avaliacao'
		}
	}
]

output_file = 'vendas_concatenadas.csv'

with open(output_file, 'w', newline='', encoding='utf-8') as fout:
	writer = csv.DictWriter(fout, fieldnames=unified_header)
	writer.writeheader()
	for mapping in file_mappings:
		file_path = os.path.join(os.path.dirname(__file__), mapping['filename'])
		with open(file_path, 'r', encoding='utf-8') as fin:
			reader = csv.DictReader(fin)
			last_mes = None
			debug_count = 0
			# Normalize header for BOM/whitespace
			norm_fieldnames = {fn.strip().lstrip('\ufeff'): fn for fn in reader.fieldnames}
			for row in reader:
				# Normalize row keys
				norm_row = {k.strip().lstrip('\ufeff'): v for k, v in row.items()}
				new_row = {col: '' for col in unified_header}
				# Fill mapped columns only (ignore all other columns)
				for src_col, tgt_col in mapping['header_map'].items():
					norm_src_col = src_col.strip().lstrip('\ufeff')
					if norm_src_col in norm_row:
						new_row[tgt_col] = norm_row[norm_src_col]
				# Move Telefone_1/2 to Telemovel_1/2 if needed
				if 'Telefone_1' in norm_row and norm_row['Telefone_1']:
					if not new_row.get('Telemovel_1'):
						new_row['Telemovel_1'] = norm_row['Telefone_1']
				if 'Telefone_2' in norm_row and norm_row['Telefone_2']:
					if not new_row.get('Telemovel_2'):
						new_row['Telemovel_2'] = norm_row['Telefone_2']
				# Always try to fill Mes from mapped value, fallback to last_mes
				mes_val = ''
				src_mes_col = None
				for k, v in mapping['header_map'].items():
					if v == 'Mes':
						src_mes_col = k.strip().lstrip('\ufeff')
						break
				if src_mes_col and src_mes_col in norm_row:
					mes_val = norm_row[src_mes_col].strip()
				if mes_val:
					new_row['Mes'] = mes_val
					last_mes = mes_val
				elif last_mes:
					new_row['Mes'] = last_mes
				# Skip rows that are likely to be headers or empty
				header_like_values = [
					'Mes', 'Nome', 'Telefone', 'Numero', 'Chassi', 'Matricula', 'VN/VO', 'VO', 'Valor', 'Entrega', 'Marca Modelo'
				]
				# If Mes is empty or looks like a header, skip this row
				if not new_row['Mes'] or new_row['Mes'].strip() in header_like_values:
					continue
				# If all values are empty, skip
				if all((v == '' or v is None) for v in new_row.values()):
					continue
				filtered_row = {k: v for k, v in new_row.items() if k in unified_header}
				writer.writerow(filtered_row)
				# Debug print for first 5 rows
				if debug_count < 5:
					print(f"DEBUG: src_mes_col={src_mes_col}, mes_val='{mes_val}', last_mes='{last_mes}', final Mes='{filtered_row['Mes']}'")
					debug_count += 1
