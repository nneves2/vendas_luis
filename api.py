import shutil
from datetime import datetime
from flask import Flask, request, jsonify
from flask_cors import CORS
from werkzeug.exceptions import HTTPException
import pandas as pd
import numpy as np
import psutil
import os
import uuid

import webbrowser
import sys


def log_info(message):
    print(f"[INFO] {message}")


def log_error(message):
    print(f"[ERROR] {message}")

# Helper to get resource path for PyInstaller

# Helper to get resource path for PyInstaller
def resource_path(relative_path):
    try:
        base_path = sys._MEIPASS
    except Exception:
        base_path = os.path.abspath(".")
    return os.path.join(base_path, relative_path)

# Auto-backup vendas.csv to backup/Vendas_YEAR_MONTH.csv if not already backed up this month
def auto_backup_vendas():
    """Automatically backup vendas.csv to backup/Vendas_YEAR_MONTH.csv if not already backed up this month."""
    backup_dir = os.path.join(os.path.dirname(CSV_FILE), 'backup')
    if not os.path.exists(backup_dir):
        os.makedirs(backup_dir)
    now = datetime.now()
    backup_name = f"Vendas_{now.year}_{now.month:02d}.csv"
    backup_path = os.path.join(backup_dir, backup_name)
    if not os.path.exists(backup_path) and os.path.exists(CSV_FILE):
        shutil.copy2(CSV_FILE, backup_path)
        log_info(f"Backup created: {backup_path}")
    else:
        log_info(f"Backup already exists for this month: {backup_path}")


app = Flask(__name__, static_folder='.')
CORS(app)  # Enable CORS for all routes

# Global error handler to print all exceptions
@app.errorhandler(Exception)
def handle_exception(e):
    if isinstance(e, HTTPException):
        if e.code and e.code >= 500:
            log_error(f"HTTP {e.code}: {e.description}")
        return jsonify({'success': False, 'error': e.description}), e.code

    import traceback
    log_error(f"Unhandled exception: {e}")
    traceback.print_exc()
    return jsonify({'success': False, 'error': str(e)}), 500

# Debug endpoint to log frontend actions (must be after app is defined and all other routes)

@app.route('/api/debug', methods=['POST'])
def debug_log():
    try:
        import json
        data = request.get_json()
        log_info('Debug event received from frontend')
        # Write as plain UTF-8 (no BOM)
        with open('debug_output.txt', 'a', encoding='utf-8') as f:
            f.write(json.dumps(data, ensure_ascii=False) + '\n')
        return jsonify({'success': True})
    except Exception as e:
        log_error(f"Debug endpoint failed: {e}")
        return jsonify({'success': False, 'error': str(e)}), 500

CSV_FILE = 'vendas.csv'
LOCKFILE = 'vendas_api.lock'

def acquire_lock():
    if os.path.exists(LOCKFILE):
        try:
            with open(LOCKFILE, 'r') as f:
                pid = int(f.read().strip())
            # Check if process is running
            if pid != os.getpid() and psutil.pid_exists(pid):
                return False
            else:
                # Stale lock file (process not running), remove it
                os.remove(LOCKFILE)
        except Exception:
            # If lock file is corrupt, remove it
            os.remove(LOCKFILE)
    with open(LOCKFILE, 'w') as f:
        f.write(str(os.getpid()))
    return True

def release_lock():
    if os.path.exists(LOCKFILE):
        try:
            with open(LOCKFILE, 'r') as f:
                pid = int(f.read().strip())
            if pid == os.getpid():
                os.remove(LOCKFILE)
        except Exception:
            os.remove(LOCKFILE)

# Search endpoint for specific columns
@app.route('/api/vendas/search', methods=['GET'])
def search_vendas():
    """Search vendas by query in selected columns only"""
    query = request.args.get('q', '').strip().lower()
    if not query:
        # If query is empty, return all vendas (like /api/vendas)
        if not os.path.exists(CSV_FILE):
            log_error('Search read failed: CSV file not found')
            return jsonify({'success': False, 'error': 'CSV file not found'}), 404
        try:
            try:
                df = pd.read_csv(CSV_FILE, encoding='utf-8-sig')
            except UnicodeDecodeError:
                df = pd.read_csv(CSV_FILE, encoding='latin1')
            df = df.replace({np.nan: None, np.inf: None, -np.inf: None})
            data = df.to_dict('records')
            log_info(f"Search read success: loaded {len(data)} records")
            return jsonify({'success': True, 'data': data})
        except Exception as e:
            log_error(f"Search read failed: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
    if not os.path.exists(CSV_FILE):
        log_error('Search failed: CSV file not found')
        return jsonify({'success': False, 'error': 'CSV file not found'}), 404
    try:
        try:
            df = pd.read_csv(CSV_FILE, encoding='utf-8-sig')
        except UnicodeDecodeError:
            df = pd.read_csv(CSV_FILE, encoding='latin1')
        # Columns to search (exactly as user listed)
        search_columns = [
            'Mes', 'VP', 'VU', 'VCL', 'VO', 'Cliente_Nome', 'Telemovel_1', 'Telemovel_2',
            'Email', 'Modelo', 'Valor_Venda', 'Nif', 'Data_Encomenda', 'Car',
            'Pagamento', 'Chassi', 'Matricula', 'Financeira'
        ]
        # Only keep columns that exist in the DataFrame
        search_columns = [col for col in search_columns if col in df.columns]
        # Filter rows where any of the selected columns contains the query (case-insensitive)
        mask = df[search_columns].apply(lambda row: row.astype(str).str.lower().str.contains(query, na=False)).any(axis=1)
        results = df[mask].replace({np.nan: None, np.inf: None, -np.inf: None}).to_dict('records')
        log_info(f"Search success: query='{query}' matched {len(results)} records")
        return jsonify({'success': True, 'data': results})
    except Exception as e:
        log_error(f"Search failed: {e}")
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/vendas', methods=['GET'])
def get_vendas():
    """Get all vendas data"""
    try:
        if os.path.exists(CSV_FILE):
            try:
                df = pd.read_csv(CSV_FILE, encoding='utf-8-sig')
            except UnicodeDecodeError:
                df = pd.read_csv(CSV_FILE, encoding='latin1')
            # Replace NaN and infinite values with None for valid JSON
            df = df.replace({np.nan: None, np.inf: None, -np.inf: None})
            data = df.to_dict('records')
            log_info(f"Read success: loaded {len(data)} records from {CSV_FILE}")
            return jsonify({'success': True, 'data': data})
        else:
            log_error(f"Read failed: {CSV_FILE} not found")
            return jsonify({'success': False, 'error': 'CSV file not found'}), 404
    except Exception as e:
        log_error(f"Read failed: {e}")
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/vendas', methods=['POST'])
def add_venda():
    auto_backup_vendas()
    """Add a new venda entry"""
    try:
        data = request.get_json()
        if not data:
            return jsonify({'success': False, 'error': 'No data provided'}), 400

        # Ensure unique ID for new entry
        if not data.get('ID'):
            data['ID'] = str(uuid.uuid4())

        # Read existing CSV
        if os.path.exists(CSV_FILE):
            try:
                df = pd.read_csv(CSV_FILE, encoding='utf-8-sig')
            except UnicodeDecodeError:
                df = pd.read_csv(CSV_FILE, encoding='latin1')
        else:
            # Create new DataFrame if file doesn't exist
            df = pd.DataFrame()

        # Add new row
        new_row = pd.DataFrame([data])
        df = pd.concat([df, new_row], ignore_index=True)

        # Save back to CSV
        df.to_csv(CSV_FILE, index=False, encoding='utf-8-sig')
        auto_backup_vendas()
        log_info(f"Create success: added 1 record (total={len(df)})")

        return jsonify({'success': True, 'message': 'Entry added successfully'})

    except Exception as e:
        import traceback
        log_error(f"Create failed: {e}")
        traceback.print_exc()
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/vendas/<int:index>', methods=['PUT'])
def update_venda(index):
    auto_backup_vendas()
    """Update a venda entry by index"""
    try:
        data = request.get_json()
        if not data:
            return jsonify({'success': False, 'error': 'No data provided'}), 400


        if not os.path.exists(CSV_FILE):
            return jsonify({'success': False, 'error': 'CSV file not found'}), 404

        try:
            df = pd.read_csv(CSV_FILE, encoding='utf-8-sig')
        except UnicodeDecodeError:
            df = pd.read_csv(CSV_FILE, encoding='latin1')

        if index < 0 or index >= len(df):
            return jsonify({'success': False, 'error': 'Invalid index'}), 400

        # Update the row, converting to correct dtype for pandas compatibility
        for key, value in data.items():
            if key in df.columns:
                col_dtype = df[key].dtype
                safe_value = value if value is not None else ''
                # Convert to correct dtype if possible
                if safe_value == '':
                    df.at[index, key] = None if col_dtype in ['float64', 'int64'] else ''
                elif col_dtype == 'float64':
                    try:
                        df.at[index, key] = float(safe_value)
                    except Exception:
                        df.at[index, key] = None
                elif col_dtype == 'int64':
                    try:
                        df.at[index, key] = int(float(safe_value))
                    except Exception:
                        df.at[index, key] = None
                else:
                    df.at[index, key] = safe_value

        # Save back to CSV
        df.to_csv(CSV_FILE, index=False, encoding='utf-8-sig')
        auto_backup_vendas()
        log_info(f"Update success: updated record at index={index}")

        return jsonify({'success': True, 'message': 'Entry updated successfully'})

    except Exception as e:
        import traceback
        log_error(f"Update failed at index={index}: {e}")
        traceback.print_exc()
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/vendas/<int:index>', methods=['DELETE'])
def delete_venda(index):
    """Delete a venda entry by index"""
    try:
        if not os.path.exists(CSV_FILE):
            log_error(f"Delete failed at index={index}: CSV file not found")
            return jsonify({'success': False, 'error': 'CSV file not found'}), 404

        try:
            df = pd.read_csv(CSV_FILE, encoding='utf-8-sig')
        except UnicodeDecodeError:
            df = pd.read_csv(CSV_FILE, encoding='latin1')

        if index < 0 or index >= len(df):
            log_error(f"Delete failed: invalid index={index}")
            return jsonify({'success': False, 'error': 'Invalid index'}), 400

        # Remove the row
        df = df.drop(index)

        # Save back to CSV
        df.to_csv(CSV_FILE, index=False, encoding='utf-8-sig')
        log_info(f"Delete success: removed record at index={index}")

        return jsonify({'success': True, 'message': 'Entry deleted successfully'})

    except Exception as e:
        log_error(f"Delete failed at index={index}: {e}")
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/')
def index():
    return app.send_static_file('index_new.html')

@app.route('/<path:filename>')
def static_files(filename):
    return app.send_static_file(filename)

if __name__ == '__main__':
    lock_acquired = acquire_lock()
    if lock_acquired:
        try:
            log_info('Starting API on http://127.0.0.1:5000')
            webbrowser.open('http://127.0.0.1:5000')
            app.run(debug=False, host='127.0.0.1', port=5000)
        finally:
            release_lock()
    else:
        # Lock not acquired: API already running, just open browser
        webbrowser.open('http://127.0.0.1:5000')
        sys.exit(0)