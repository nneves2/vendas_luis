# Flask API for Vendas Dashboard

This project provides a Flask API to serve and manage vendas data from a CSV file, with a web dashboard for viewing and editing records.

## Setup

1. Install dependencies:
   ```bash
   pip install flask flask-cors pandas
   ```

2. Start the Flask API:
   ```bash
   python api.py
   ```
   The API will run on http://localhost:5000

3. Open `index_new.html` in a web browser to access the dashboard.

## API Endpoints

- `GET /api/vendas` - Retrieve all vendas records
- `POST /api/vendas` - Add a new venda record
- `PUT /api/vendas/<index>` - Update a venda record by index
- `DELETE /api/vendas/<index>` - Delete a venda record by index

## Features

- View vendas data in a table and chart format
- Search and filter records
- Edit existing records
- Add new records
- All changes are automatically saved to the CSV file

## Files

- `api.py` - Flask API server
- `index_new.html` - Web dashboard
- `vendas.csv` - Data file
- `scrap_2026_new.py` - Data extraction script