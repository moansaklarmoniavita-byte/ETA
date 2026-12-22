@echo off
echo Building ETA Portal Assist (Sahl-Style Fast Studio .exe)...
python -m pip install -r requirements.txt playwright
python -m PyInstaller --noconfirm --onefile --windowed --add-data "workflows.json;." --name "ETA-Portal-Assist" portal_helper.py
echo Done! Output: dist\ETA-Portal-Assist.exe
pause
