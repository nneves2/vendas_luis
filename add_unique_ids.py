import pandas as pd
import uuid

# Load the CSV file
df = pd.read_csv('vendas.csv', encoding='utf-8-sig')

# Add a new 'ID' column if it doesn't exist
def ensure_id_column(df):
    if 'ID' not in df.columns:
        df.insert(0, 'ID', '')
    return df

def assign_unique_ids(df):
    for i in range(len(df)):
        if not df.at[i, 'ID'] or pd.isna(df.at[i, 'ID']):
            df.at[i, 'ID'] = str(uuid.uuid4())
    return df

df = ensure_id_column(df)
df = assign_unique_ids(df)

df.to_csv('vendas_with_id.csv', index=False, encoding='utf-8-sig')
print('Unique IDs assigned and saved to vendas_with_id.csv')
